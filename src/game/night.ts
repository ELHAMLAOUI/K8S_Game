import { Cluster } from '../engine/cluster'
import { run } from '../engine/kubectl'
import { t } from '../i18n'
import { advise } from './conseil'
import { clean, type LogEntry } from './session'

/** Une garde dure 480 minutes simulées, de 22 h à 6 h. Une minute = un tick. */
export const NIGHT = { length: 480, first: 12, slow: 60, fast: 30, drain: 0.4, heal: 0.6 }
export const APPS: Record<string, number> = { boutique: 3, paiement: 2, catalogue: 2 }
const PEAK = 5

export type Fault = 'image' | 'crash' | 'selector' | 'zero' | 'peak' | 'cpu'
/** title : nom de la panne. cause et fix ne sont montrés qu'une fois la panne réglée. */
export const FAULTS: Record<Fault, { title(): string; cause(): string; fix(app: string): string }> = {
  image: { title: () => t('Image introuvable', 'Image not found'), cause: () => t('une mise à jour visait une image qui n’existe pas', 'an update pointed to an image that does not exist'), fix: a => `kubectl rollout undo deployment/${a}` },
  crash: { title: () => t('Version qui plante', 'Crashing version'), cause: () => t('la nouvelle version s’arrête au démarrage', 'the new version stops at startup'), fix: a => `kubectl rollout undo deployment/${a}` },
  selector: { title: () => t('Service sans pod', 'Service without pods'), cause: () => t('le selector du Service ne correspondait plus aux labels des pods', "the Service's selector no longer matched the pod labels"), fix: a => `kubectl set selector service ${a} app=${a}` },
  zero: { title: () => t('Zéro réplica', 'Zero replicas'), cause: () => t('le Deployment avait été réduit à 0 réplica', 'the Deployment had been scaled down to 0 replicas'), fix: a => `kubectl scale deployment/${a} --replicas=${APPS[a]}` },
  peak: { title: () => t('Pic de charge', 'Traffic peak'), cause: () => t(`l’affluence demandait ${PEAK} pods prêts`, `the traffic required ${PEAK} ready pods`), fix: a => `kubectl scale deployment/${a} --replicas=${PEAK}` },
  cpu: { title: () => t('Pod trop gourmand', 'Greedy pod'), cause: () => t('le pod demandait plus de CPU qu’un nœud n’en possède', 'the pod requested more CPU than any node has'), fix: a => `kubectl rollout undo deployment/${a}` },
}
const KINDS = Object.keys(FAULTS) as Fault[]
export interface Incident { id: number; app: string; fault: Fault; at: number; solved: number | null }

/** Garde de nuit : des pannes de plus en plus rapprochées. free : bac à sable, sans panne imposée ni fin. */
export class Night {
  readonly cluster: Cluster
  time = 0
  health = 100
  paused = false
  incidents: Incident[] = []
  log: LogEntry[] = []
  message: string
  private need: Record<string, number> = { ...APPS }
  private nextAt = NIGHT.first
  private rng: number

  constructor(readonly free: boolean, seed: number) {
    this.rng = seed >>> 0
    const names = Object.entries(APPS), start = t('Démarrage de', 'Starting')
    const images: Record<string, { logs?: string[]; crash?: boolean; crashLogs?: string[] }> = {}
    for (const a of Object.keys(APPS)) {
      images[`${a}:1.0`] = { logs: [`${start} ${a} 1.0`, 'GET / 200'] }
      images[`${a}:1.1`] = { logs: [`${start} ${a} 1.1`, 'GET / 200'] }
      images[`${a}:2.0`] = { crash: true, crashLogs: [`${start} ${a} 2.0`, t('FATAL : configuration illisible', 'FATAL: cannot read configuration'), t('Arrêt, code 1', 'Exiting, code 1')] }
    }
    this.cluster = new Cluster({
      seed: this.rng || 1, images, nodes: ['node-1', 'node-2', 'node-3'].map(name => ({ name })),
      deployments: names.map(([name, replicas]) => ({ name, image: `${name}:1.0`, replicas })),
      services: names.map(([name]) => ({ name, selector: { app: name } })),
    })
    this.message = free ? t('Ce cluster est à toi. Essaie ce que tu veux, ou provoque une panne.', 'This cluster is yours. Try anything you like, or trigger a failure.') : t('Tout est calme. Garde un œil sur les alertes.', 'All is quiet. Keep an eye on the alerts.')
  }

  get won() { return !this.free && this.health > 0 && this.time >= NIGHT.length }
  get over() { return !this.free && (this.health <= 0 || this.time >= NIGHT.length) }
  get solved() { return this.incidents.filter(i => i.solved !== null).length }
  get open() { return this.incidents.filter(i => i.solved === null) }
  get points() { return this.solved * 10 + (this.won ? Math.round(this.health) : 0) }
  /** Heure affichée, à partir de 22:00. */
  clock(at = this.time) { const m = (22 * 60 + at) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }

  healthy(app: string) {
    const c = this.cluster, d = c.deployments.find(d => d.name === app), s = c.services.find(s => s.name === app)
    return !!d && !!s && d.replicas >= this.need[app]! && c.settled(app) && c.endpoints(s).filter(p => p.app === app).length >= this.need[app]!
  }
  get down() { return Object.keys(APPS).filter(a => !this.healthy(a)) }

  submit(line: string) {
    const cmd = clean(line)
    if (!cmd || this.over || this.paused) return
    const r = run(this.cluster, cmd)
    this.log.push({ id: (this.log.at(-1)?.id ?? 0) + 1, cmd, out: r.out, ok: r.ok, tip: advise(cmd, r, this.cluster.view()) })
    if (this.log.length > 40) this.log.shift()
  }

  /** Provoque une panne sur un service sain. Sans service sain, il ne se passe rien. */
  inject(fault: Fault): Incident | null {
    const apps = Object.keys(APPS).filter(a => this.healthy(a))
    if (!apps.length || this.over) return null
    const app = apps[this.random(apps.length)]!, c = this.cluster
    const d = c.deployments.find(d => d.name === app)!, s = c.services.find(s => s.name === app)!
    if (fault === 'image') c.patchTemplate(d, { image: `${app}:9.9` })
    if (fault === 'crash') c.patchTemplate(d, { image: `${app}:2.0` })
    if (fault === 'cpu') c.patchTemplate(d, { cpu: 9000 })
    if (fault === 'selector') s.selector = { app: `${app}-v2` }
    if (fault === 'zero') d.replicas = 0
    if (fault === 'peak') { this.need[app] = PEAK; d.replicas = Math.min(d.replicas, PEAK - 1) }
    const i: Incident = { id: this.incidents.length + 1, app, fault, at: this.time, solved: null }
    this.incidents.push(i)
    this.message = fault === 'peak' ? t(`Alerte : l’affluence monte sur ${app}. Il lui faut ${PEAK} pods prêts.`, `Alert: traffic is rising on ${app}. It needs ${PEAK} ready pods.`) : t(`Alerte : ${app} est dégradé. À toi de trouver pourquoi.`, `Alert: ${app} is degraded. Find out why.`)
    return i
  }

  tick() {
    if (this.over || this.paused) return
    this.time++
    this.cluster.tick()
    for (const i of this.open) if (this.healthy(i.app)) {
      i.solved = this.time
      this.need[i.app] = APPS[i.app]!
      this.message = t(`${i.app} est rétabli. La cause : ${FAULTS[i.fault].cause()}.`, `${i.app} is back. The cause: ${FAULTS[i.fault].cause()}.`)
    }
    if (this.free) return
    const down = this.down.length
    this.health = Math.max(0, Math.min(100, this.health + (down ? -NIGHT.drain * down : NIGHT.heal)))
    if (this.time >= this.nextAt && !this.over) {
      const last = this.incidents.at(-1)?.fault, kinds = KINDS.filter(k => k !== last)
      this.inject(kinds[this.random(kinds.length)]!)
      this.nextAt = this.time + Math.round(NIGHT.slow - (NIGHT.slow - NIGHT.fast) * this.time / NIGHT.length)
    }
  }

  private random(n: number) {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0
    return (this.rng >>> 8) % n
  }
}
