import { Cluster } from '../engine/cluster'
import { run } from '../engine/kubectl'
import type { Pod } from '../engine/types'
import { t } from '../i18n'

export const TOUR_APPS: Record<string, number> = { boutique: 3, paiement: 2, catalogue: 2 }
export const PLACE = 1000 // une place sur le pont = 1 CPU
const BIG = 'rapport'

export type Tone = 'ok' | 'wait' | 'bad' | 'end'
/** Ce que la scène 3D doit montrer. Elle ne connaît ni le moteur ni les règles. */
export interface PortState {
  nodes: { name: string; up: boolean; places: number }[]
  pods: { name: string; app: string; version: string; image: string; node: string | null; tone: Tone; status: string; places: number }[]
  services: { name: string; targets: string[] }[]
  boards: { name: string; lines: [string, string]; sets: { version: string; text: string }[] }[]
}

const BAD = new Set(['Error', 'CrashLoopBackOff', 'ErrImagePull', 'ImagePullBackOff'])
export const version = (image: string) => image.split(':')[1] ?? ''
/** « 2 pods » : le pluriel commence à 2 en français, et 0 est pluriel en anglais. */
export const many = (n: number, word: string) => `${n} ${word}${t(n > 1 ? 's' : '', n === 1 ? '' : 's')}`

/** Visite 3D : un cluster simulé et des gestes. Chaque geste possible avec kubectl passe par une vraie commande. */
export class Visit {
  readonly cluster: Cluster
  message = ''
  /** Les commandes du dernier geste, ou rien si ce geste n'en a pas. */
  ran: string[] = []
  private rolling = new Set<string>()

  constructor(seed = 7) {
    const names = Object.keys(TOUR_APPS)
    this.cluster = new Cluster({
      seed, nodes: ['node-1', 'node-2', 'node-3'].map(name => ({ name })),
      images: Object.fromEntries([...names.flatMap(a => [`${a}:1.0`, `${a}:1.1`]), `${BIG}:3.1`].map(i => [i, {}])),
      deployments: names.map(name => ({ name, image: `${name}:1.0`, replicas: TOUR_APPS[name]!, cpu: PLACE })),
      services: names.map(name => ({ name, selector: { app: name } })),
    })
  }

  // --- Lectures ---
  pod(name: string) { return this.cluster.pods.find(p => p.name === name) }
  node(name: string) { return this.cluster.nodes.find(n => n.name === name) }
  service(name: string) { return this.cluster.services.find(s => s.name === name)! }
  deployment(name: string) { return this.cluster.deployments.find(d => d.name === name) }
  set(name: string) { return this.cluster.replicaSets.find(r => r.name === name) }
  on(node: string) { return this.cluster.pods.filter(p => p.node === node) }
  free(node: string) { return Math.floor((this.node(node)!.cpu - this.on(node).reduce((s, p) => s + p.template.cpu, 0)) / PLACE) }
  get up() { return this.cluster.nodes.filter(n => n.ready) }
  get waiting() { return this.cluster.pods.filter(p => !p.node && p.deletingAt === null) }
  get room() { return this.up.reduce((s, n) => s + this.free(n.name), 0) }
  get hasBig() { return !!this.deployment(BIG) }
  misses(service: string) { return this.service(service).selector.app !== service }

  // --- Gestes ---
  private kubectl(message: string, ...lines: string[]) {
    this.ran = lines
    this.message = message
    for (const l of lines) { const r = run(this.cluster, l); if (!r.ok) { this.message = r.out; return } }
  }
  private act(message: string) { this.ran = []; this.message = message }

  roll(app: string, to: string) {
    this.rolling.add(app)
    this.kubectl(to === '9.9' ? t('La version 9.9 n’existe pas. Regarde si les anciens pods s’arrêtent.', 'Version 9.9 does not exist. See whether the old pods stop.') : t(`Le Deployment remplace ses pods un par un par des pods ${to}.`, `The Deployment replaces its pods one by one with ${to} pods.`), `kubectl set image deployment/${app} ${app}=${app}:${to}`)
  }
  undo(app: string) { this.rolling.add(app); this.kubectl(t(`${app} revient à sa version précédente.`, `${app} goes back to its previous version.`), `kubectl rollout undo deployment/${app}`) }
  scale(app: string, by: number) {
    const n = this.deployment(app)!.replicas + by
    this.kubectl(t(`Tu demandes maintenant ${many(n, 'pod')} ${app}.`, `You now ask for ${many(n, `${app} pod`)}.`), `kubectl scale deployment/${app} --replicas=${n}`)
  }
  kill(p: Pod) { this.kubectl(t(`${p.name} s’arrête. Le ReplicaSet demande aussitôt un remplaçant.`, `${p.name} is stopping. The ReplicaSet asks for a replacement right away.`), `kubectl delete pod ${p.name}`) }
  relabel(app: string) {
    const fix = this.misses(app)
    this.kubectl(fix ? t('L’étiquette est corrigée : les rayons reviennent.', 'The label is fixed: the beams come back.') : t('Une lettre manque dans le selector : plus aucun pod ne correspond. Les pods, eux, vont très bien.', 'A letter is missing in the selector: no pod matches any more. The pods themselves are fine.'), `kubectl set selector service ${app} app=${fix ? app : app.slice(0, -1)}`)
  }
  big() {
    const fits = this.up.some(n => this.free(n.name) >= 3)
    this.kubectl(fits ? t('Un navire a trois places libres : le pod y sera chargé.', 'One ship has three free slots: the pod will be loaded there.') : t(`Ce pod demande 3 places. Il en reste ${this.room} au total, mais aucun navire n’en a 3 à lui seul.`, `This pod asks for 3 slots. There are ${this.room} left in total, but no single ship has 3.`),
      `kubectl create deployment ${BIG} --image=${BIG}:3.1`, `kubectl set resources deployment/${BIG} --requests=cpu=3`)
  }
  noBig() { this.kubectl(t('La demande est annulée : Deployment, ReplicaSet et pod disparaissent.', 'The request is cancelled: Deployment, ReplicaSet and pod go away.'), `kubectl delete deployment ${BIG}`) }
  probe(p: Pod) {
    this.cluster.setProbe(p, !!p.unready)
    this.act(p.unready ? t(`${p.name} tourne, mais n’est plus prêt. Le Service lui coupe son rayon.`, `${p.name} is running but no longer ready. The Service cuts its beam.`) : t(`${p.name} répond de nouveau : son rayon revient.`, `${p.name} answers again: its beam comes back.`))
  }
  sink(node: string) { this.cluster.failNode(node); this.act(t(`${node} ne répond plus. Le port attend un peu avant d’abandonner ses pods.`, `${node} is not responding. The port waits a little before giving up on its pods.`)) }
  refloat(node: string) {
    const kept = this.on(node).some(p => p.deletingAt === null)
    this.cluster.restoreNode(node)
    this.act(kept ? t(`${node} revient à temps, avec ses pods.`, `${node} is back in time, with its pods.`) : t(`${node} revient vide : les pods qui tournent déjà ailleurs n’y retournent pas.`, `${node} comes back empty: pods already running elsewhere do not return.`))
  }
  grow() { this.cluster.addNode('node-4'); this.act(t('node-4 arrive au port, avec 4 places libres.', 'node-4 enters the port, with 4 free slots.')) }

  /** Avance d'une seconde simulée et raconte ce qui vient de changer. */
  tick() {
    const before = new Map(this.cluster.pods.map(p => [p.name, { ready: p.ready, status: p.status, leaving: p.deletingAt !== null }]))
    this.cluster.tick()
    for (const p of this.cluster.pods) {
      const was = before.get(p.name)
      if (p.deletingAt !== null && was && !was.leaving && p.node && !this.node(p.node)!.ready) this.message = t(`Le port abandonne les pods de ${p.node} et en demande d’autres. Un vrai cluster attend environ cinq minutes.`, `The port gives up on the pods of ${p.node} and asks for new ones. A real cluster waits about five minutes.`)
      else if (p.ready && !was?.ready) this.message = t(`${p.name} est prêt sur ${p.node}.`, `${p.name} is ready on ${p.node}.`)
      else if (p.status === 'ErrImagePull' && was?.status !== p.status) this.message = t(`${p.name} est à bord, mais son image est introuvable.`, `${p.name} is on board, but its image cannot be found.`)
    }
    for (const app of this.rolling) if (this.cluster.settled(app)) {
      this.rolling.delete(app)
      this.message = t(`${app} est entièrement en ${version(this.deployment(app)!.template.image)}. L’ancien ReplicaSet reste, sans pod, pour permettre un retour en arrière.`, `${app} is fully on ${version(this.deployment(app)!.template.image)}. The old ReplicaSet stays, with no pods, so you can roll back.`)
    }
  }

  state(): PortState {
    const c = this.cluster
    return {
      nodes: c.nodes.map(n => ({ name: n.name, up: n.ready, places: Math.floor(n.cpu / PLACE) })),
      pods: c.pods.map(p => {
        const status = c.statusOf(p)
        const tone: Tone = p.deletingAt !== null ? 'end' : BAD.has(status) || p.unready ? 'bad' : p.ready ? 'ok' : p.node && !this.node(p.node)!.ready ? 'end' : 'wait'
        return { name: p.name, app: p.app, version: version(p.template.image), image: p.template.image, node: p.node, tone, places: Math.max(1, Math.round(p.template.cpu / PLACE)), status: p.unready && tone === 'bad' ? t('Pas prêt', 'Not ready') : status === 'ContainerCreating' ? 'Creating' : status }
      }),
      services: c.services.map(s => ({ name: s.name, targets: c.endpoints(s).map(p => p.name) })),
      boards: c.deployments.map(d => ({
        name: d.name, lines: [`${t('voulus', 'desired')} ${d.replicas}`, `${t('prêts', 'ready')} ${c.deploymentPods(d.name).filter(p => p.ready).length}`],
        sets: c.setsOf(d.name).map(r => ({ version: version(r.template.image), text: `${version(r.template.image)}${t(' : ', ': ')}${many(c.active(r.name).length, 'pod')}` })),
      })),
    }
  }
}
