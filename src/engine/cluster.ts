import type { ClusterSpec, Deployment, ImageSpec, KEvent, Node, Pod, PodStatus, ReplicaSet, Service, Template, Traffic, View } from './types'

const ALPHABET = 'bcdfghjklmnpqrstvwxz2456789'
/** Durées simulées, en ticks. Elles sont raccourcies par rapport à un vrai cluster. */
export const DELAY = { create: 2, ready: 2, pull: 2, crash: 2, grace: 3, evict: 6, maxBackoff: 12 }

export class Cluster {
  time = 0
  nodes: Node[]
  deployments: Deployment[] = []
  replicaSets: ReplicaSet[] = []
  pods: Pod[] = []
  services: Service[] = []
  events: KEvent[] = []
  images: Record<string, ImageSpec>
  traffic: Traffic | null
  satisfaction = 100
  private rng: number
  private eventId = 0

  constructor(spec: ClusterSpec) {
    this.rng = spec.seed ?? 1
    this.images = spec.images
    this.nodes = spec.nodes.map(n => ({ name: n.name, ready: true, unschedulable: n.unschedulable ?? false, cpu: n.cpu ?? 4000, downSince: null, createdAt: 0 }))
    for (const d of spec.deployments ?? []) this.createDeployment(d.name, d.image, d.replicas ?? 1, d.cpu, d.env)
    for (const s of spec.services ?? []) this.createService(s.name, s.selector, s.port ?? 80)
    this.traffic = spec.traffic ? { ...spec.traffic } : null
    for (let i = 0; i < (spec.warmup ?? 30); i++) this.tick()
  }

  // --- API : ce que kubectl modifie -------------------------------------------------

  createDeployment(name: string, image: string, replicas = 1, cpu = 100, env: Record<string, string> = {}) {
    const container = image.split('/').pop()!.split(':')[0]!
    this.deployments.push({ name, replicas, template: { container, image, env: { ...env }, cpu }, createdAt: this.time })
  }
  createService(name: string, selector: Record<string, string>, port: number) {
    this.services.push({ name, selector: { ...selector }, port, ip: `10.96.${this.random(200)}.${1 + this.random(250)}`, createdAt: this.time })
  }
  patchTemplate(d: Deployment, patch: Partial<Template>) { d.template = { ...d.template, ...patch } }
  deletePod(p: Pod, from = 'kubelet') {
    if (p.deletingAt !== null) return
    p.deletingAt = this.time
    p.ready = false
    this.event('Normal', 'Killing', `pod/${p.name}`, from, `Stopping container ${p.template.container}`)
  }
  deleteDeployment(name: string) {
    this.deployments = this.deployments.filter(d => d.name !== name)
    for (const r of this.replicaSets.filter(r => r.owner === name)) this.deleteReplicaSet(r.name)
  }
  deleteReplicaSet(name: string) {
    this.replicaSets = this.replicaSets.filter(r => r.name !== name)
    for (const p of this.pods.filter(p => p.owner === name)) this.deletePod(p)
  }
  failNode(name: string) {
    const n = this.nodes.find(n => n.name === name)
    if (!n || !n.ready) return
    n.ready = false
    n.downSince = this.time
    this.event('Warning', 'NodeNotReady', `node/${name}`, 'node-controller', `Node ${name} status is now: NodeNotReady`)
  }

  /** Le nœud répond de nouveau : ses pods encore voulus repartent, les autres finissent de s'arrêter. */
  restoreNode(name: string) {
    const n = this.nodes.find(n => n.name === name)
    if (!n || n.ready) return
    n.ready = true
    n.downSince = null
    this.event('Normal', 'NodeReady', `node/${name}`, 'kubelet', `Node ${name} status is now: NodeReady`)
  }
  addNode(name: string, cpu = 4000) {
    if (this.nodes.some(n => n.name === name)) return
    this.nodes.push({ name, ready: true, unschedulable: false, cpu, downSince: null, createdAt: this.time })
    this.event('Normal', 'RegisteredNode', `node/${name}`, 'node-controller', `Node ${name} event: Registered Node ${name} in Controller`)
  }
  /** Fait échouer, ou réussir, la readiness probe d'un pod. */
  setProbe(p: Pod, passes: boolean) {
    p.unready = !passes
    if (passes) return
    p.ready = false
    this.event('Warning', 'Unhealthy', `pod/${p.name}`, 'kubelet', 'Readiness probe failed: HTTP probe failed with statuscode: 503')
  }

  // --- Lectures ---------------------------------------------------------------------

  setsOf(d: string) { return this.replicaSets.filter(r => r.owner === d).sort((a, b) => a.revision - b.revision) }
  currentSet(d: Deployment) { return this.replicaSets.find(r => r.owner === d.name && r.hash === hash(d.template)) }
  /** Pods comptés par un ReplicaSet : ceux qui ne sont pas en cours d'arrêt. */
  active(rs: string) { return this.pods.filter(p => p.owner === rs && p.deletingAt === null) }
  labels(p: Pod): Record<string, string> { return { app: p.app, 'pod-template-hash': p.hash } }
  endpoints(s: Service) {
    return this.pods.filter(p => p.ready && Object.entries(s.selector).every(([k, v]) => this.labels(p)[k] === v))
  }
  deploymentPods(name: string) { return this.pods.filter(p => p.app === name) }
  /** Vrai quand tout ce qui est voulu est prêt et que rien ne traîne sur un nœud vivant. */
  settled(name: string) {
    const d = this.deployments.find(d => d.name === name)
    if (!d) return false
    const cur = this.currentSet(d)
    const pods = this.deploymentPods(name).filter(p => !(p.deletingAt !== null && !this.nodeUp(p.node)))
    return !!cur && pods.length === d.replicas && pods.every(p => p.ready && p.owner === cur.name)
  }
  statusOf(p: Pod): string { return p.deletingAt !== null ? 'Terminating' : p.status }
  view(): View {
    return {
      time: this.time,
      nodes: this.nodes.map(n => ({ name: n.name, ready: n.ready, unschedulable: n.unschedulable })),
      pods: this.pods.map(p => ({ name: p.name, app: p.app, node: p.node, status: this.statusOf(p), ready: p.ready, rev: this.replicaSets.find(r => r.name === p.owner)?.revision ?? 0 })),
      deployments: this.deployments.map(d => ({
        name: d.name, desired: d.replicas, ready: this.deploymentPods(d.name).filter(p => p.ready).length,
        sets: this.setsOf(d.name).filter(r => r.replicas > 0 || r === this.currentSet(d)).map(r => ({ rev: r.revision, image: r.template.image, desired: r.replicas })),
      })),
      services: this.services.map(s => ({ name: s.name, endpoints: this.endpoints(s).length })),
      satisfaction: this.traffic ? this.satisfaction : null,
    }
  }

  // --- Boucles de contrôle ----------------------------------------------------------

  tick() {
    this.time++
    this.nodeController()
    this.deploymentController()
    this.replicaSetController()
    this.scheduler()
    this.kubelets()
    this.measureTraffic()
  }

  private nodeController() {
    for (const n of this.nodes) {
      if (n.ready) continue
      for (const p of this.pods.filter(p => p.node === n.name)) {
        p.ready = false
        if (p.deletingAt === null && this.time - n.downSince! >= DELAY.evict) {
          p.deletingAt = this.time
          this.event('Normal', 'TaintManagerEviction', `pod/${p.name}`, 'node-controller', `Marking for deletion Pod default/${p.name}`)
        }
      }
    }
  }

  private deploymentController() {
    for (const d of this.deployments) {
      const sets = this.setsOf(d.name)
      const last = Math.max(0, ...sets.map(r => r.revision))
      let cur = this.currentSet(d)
      if (!cur) {
        const h = hash(d.template)
        cur = { name: `${d.name}-${h}`, owner: d.name, hash: h, template: d.template, replicas: 0, revision: last + 1, createdAt: this.time }
        this.replicaSets.push(cur)
      } else if (cur.revision < last) cur.revision = last + 1

      const olds = sets.filter(r => r !== cur && r.replicas > 0)
      if (!olds.length) { this.scaleSet(d, cur, d.replicas); continue }

      // Rolling update avec les valeurs par défaut : maxSurge 25 % (arrondi haut), maxUnavailable 25 % (arrondi bas).
      const surge = Math.ceil(d.replicas * 0.25)
      const minAvailable = d.replicas - Math.floor(d.replicas * 0.25)
      const total = () => cur.replicas + olds.reduce((n, r) => n + r.replicas, 0)
      const readyIn = (r: ReplicaSet) => this.active(r.name).filter(p => p.ready).length
      this.scaleSet(d, cur, Math.min(d.replicas, cur.replicas + Math.max(0, d.replicas + surge - total())))

      let removable = total() - minAvailable - (cur.replicas - readyIn(cur))
      for (const r of olds) { // d'abord les anciens pods déjà en panne
        const n = Math.min(Math.max(0, removable), Math.max(0, r.replicas - readyIn(r)))
        this.scaleSet(d, r, r.replicas - n)
        removable -= n
      }
      let spare = readyIn(cur) + olds.reduce((n, r) => n + readyIn(r), 0) - minAvailable
      for (const r of olds) {
        const n = Math.min(Math.max(0, spare), Math.max(0, removable), r.replicas)
        this.scaleSet(d, r, r.replicas - n)
        spare -= n
        removable -= n
      }
    }
  }

  private scaleSet(d: Deployment, r: ReplicaSet, n: number) {
    if (r.replicas === n) return
    this.event('Normal', 'ScalingReplicaSet', `deployment/${d.name}`, 'deployment-controller', `Scaled ${n > r.replicas ? 'up' : 'down'} replica set ${r.name} from ${r.replicas} to ${n}`)
    r.replicas = n
  }

  private replicaSetController() {
    for (const r of this.replicaSets) {
      const mine = this.active(r.name)
      for (let i = mine.length; i < r.replicas; i++) {
        const p: Pod = {
          name: `${r.name}-${this.suffix()}`, owner: r.name, app: r.owner, hash: r.hash, template: r.template,
          node: null, status: 'Pending', ready: false, restarts: 0, createdAt: this.time, since: this.time, deletingAt: null,
        }
        this.pods.push(p)
        this.event('Normal', 'SuccessfulCreate', `replicaset/${r.name}`, 'replicaset-controller', `Created pod: ${p.name}`)
      }
      if (mine.length > r.replicas) {
        // Comme Kubernetes : on retire d'abord les pods non prêts, puis les plus récents.
        const order = [...mine].sort((a, b) => Number(a.ready) - Number(b.ready) || b.createdAt - a.createdAt)
        for (const p of order.slice(0, mine.length - r.replicas)) {
          this.event('Normal', 'SuccessfulDelete', `replicaset/${r.name}`, 'replicaset-controller', `Deleted pod: ${p.name}`)
          this.deletePod(p)
        }
      }
    }
  }

  private scheduler() {
    for (const p of this.pods) {
      if (p.node || p.deletingAt !== null || this.time === p.createdAt) continue
      const onNode = (n: Node) => this.pods.filter(x => x.node === n.name)
      const free = (n: Node) => n.cpu - onNode(n).reduce((s, x) => s + x.template.cpu, 0)
      const fits = this.nodes.filter(n => n.ready && !n.unschedulable && free(n) >= p.template.cpu)
      const best = fits.sort((a, b) => onNode(a).length - onNode(b).length)[0]
      if (best) {
        p.node = best.name
        this.set(p, 'ContainerCreating')
        this.event('Normal', 'Scheduled', `pod/${p.name}`, 'default-scheduler', `Successfully assigned default/${p.name} to ${best.name}`)
      } else if (!this.events.some(e => e.object === `pod/${p.name}` && e.reason === 'FailedScheduling' && this.time - e.t < 10)) {
        const why: string[] = []
        const count = (f: (n: Node) => boolean, s: string) => { const k = this.nodes.filter(f).length; if (k) why.push(`${k} ${s}`) }
        count(n => n.ready && !n.unschedulable, 'Insufficient cpu')
        count(n => n.ready && n.unschedulable, 'node(s) were unschedulable')
        count(n => !n.ready, 'node(s) had untolerated taint {node.kubernetes.io/unreachable: }')
        this.event('Warning', 'FailedScheduling', `pod/${p.name}`, 'default-scheduler', `0/${this.nodes.length} nodes are available: ${why.join(', ')}.`)
      }
    }
  }

  private kubelets() {
    const gone = new Set<Pod>()
    for (const p of this.pods) {
      if (p.deletingAt !== null) {
        // Sur un nœud injoignable, personne ne confirme l'arrêt : le pod reste « Terminating ».
        if (!p.node || (this.nodeUp(p.node) && this.time - p.deletingAt >= DELAY.grace)) gone.add(p)
        continue
      }
      if (!p.node || !this.nodeUp(p.node)) continue
      this.runPod(p, this.time - p.since)
    }
    if (gone.size) this.pods = this.pods.filter(p => !gone.has(p))
  }

  private runPod(p: Pod, age: number) {
    const image = this.images[p.template.image]
    const obj = `pod/${p.name}`
    switch (p.status) {
      case 'ContainerCreating':
        if (age < DELAY.create) return
        if (!image) {
          this.set(p, 'ErrImagePull')
          this.event('Warning', 'Failed', obj, 'kubelet', `Failed to pull image "${p.template.image}": not found`)
        } else this.start(p)
        return
      case 'ErrImagePull':
        if (age < DELAY.pull) return
        this.set(p, 'ImagePullBackOff')
        this.event('Warning', 'BackOff', obj, 'kubelet', `Back-off pulling image "${p.template.image}"`)
        return
      case 'Running':
        if (this.crashes(p)) { if (age >= DELAY.crash) { p.ready = false; this.set(p, 'Error') } }
        else if (age >= DELAY.ready) p.ready = !p.unready
        return
      case 'Error':
        if (age < DELAY.crash) return
        this.set(p, 'CrashLoopBackOff')
        this.event('Warning', 'BackOff', obj, 'kubelet', `Back-off restarting failed container ${p.template.container}`)
        return
      case 'CrashLoopBackOff':
        if (age >= Math.min(DELAY.maxBackoff, 4 * (p.restarts + 1))) { p.restarts++; this.start(p) }
    }
  }

  private start(p: Pod) {
    this.set(p, 'Running')
    this.event('Normal', 'Started', `pod/${p.name}`, 'kubelet', `Started container ${p.template.container}`)
  }
  crashes(p: Pod) {
    const i = this.images[p.template.image]
    return !!i && (!!i.crash || (!!i.needsEnv && !p.template.env[i.needsEnv]))
  }

  private measureTraffic() {
    if (!this.traffic) return
    const s = this.services.find(s => s.name === this.traffic!.service)
    const served = s ? this.endpoints(s).length * this.traffic.perPod : 0
    const target = Math.round(Math.min(1, served / this.traffic.rps) * 100)
    const gap = target - this.satisfaction
    this.satisfaction += Math.sign(gap) * Math.min(Math.abs(gap), 8)
  }

  // --- Outils -----------------------------------------------------------------------

  private nodeUp(name: string | null) { return !!this.nodes.find(n => n.name === name)?.ready }
  private set(p: Pod, s: PodStatus) { p.status = s; p.since = this.time }
  event(type: KEvent['type'], reason: string, object: string, from: string, message: string) {
    this.events.push({ id: ++this.eventId, t: this.time, type, reason, object, from, message })
    if (this.events.length > 400) this.events.splice(0, 100)
  }
  /** Hasard à graine fixe (mulberry32) : une même partie se rejoue à l'identique. */
  private random(n: number) {
    this.rng = (this.rng + 0x6d2b79f5) | 0
    let t = Math.imul(this.rng ^ (this.rng >>> 15), 1 | this.rng)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
  private suffix() {
    for (;;) {
      const s = Array.from({ length: 5 }, () => ALPHABET[this.random(ALPHABET.length)]).join('')
      if (!this.pods.some(p => p.name.endsWith(s))) return s
    }
  }
}

/** Empreinte du modèle de pod : elle change dès que l'image, l'environnement ou les ressources changent. */
export function hash(t: Template): string {
  const env = Object.keys(t.env).sort().map(k => `${k}=${t.env[k]}`)
  let h = 2166136261
  for (const c of JSON.stringify([t.container, t.image, env, t.cpu])) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  let s = ''
  for (let i = 0; i < 5; i++) { s += ALPHABET[h % ALPHABET.length]; h = Math.floor(h / ALPHABET.length) }
  return s
}
