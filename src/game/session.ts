import { Cluster } from '../engine/cluster'
import { run, tokenize } from '../engine/kubectl'
import type { KEvent, View } from '../engine/types'
import type { Cond, Level, Step } from './level'

export type Action = ['cmd', string] | ['choose', number] | ['hint'] | ['why', string]
/** Une partie = la suite des actions datées. Le moteur étant déterministe, la rejouer redonne le même état. */
export interface Journal { level: string; time: number; actions: { t: number; a: Action }[] }
export interface Frame { view: View; events: KEvent[] }
export interface LogEntry { id: number; cmd: string; out: string; ok: boolean }

export const SCORE = { solve: 60, diagnose: 40, hint: 10 }

/** Règles du jeu, sans aucune dépendance à l'écran. */
export class Session {
  readonly cluster: Cluster
  index = 0
  ticks = 0
  hints = 0
  message: string
  log: LogEntry[] = []
  known: Set<string>
  prediction: { text: string; after: string } | null = null
  predictions: string[] = []
  misses: number[] = []
  wrong = new Set<number>()
  why = ''
  frames: Frame[] = []
  readonly actions: Journal['actions'] = []
  private stepHints = 0
  private ran: string[] = []
  private saw: string[] = []
  private lastEvent = 0

  constructor(readonly level: Level) {
    this.cluster = new Cluster(level.cluster)
    this.known = new Set(level.hideChain ? [] : ['deployment', 'replicaset'])
    this.message = level.intro
    this.enter()
  }

  get step(): Step | null { return this.level.steps[this.index] ?? null }
  get won() { return this.index >= this.level.steps.length }
  get finished() { return this.won && this.why !== '' }
  /** Le nombre d'indices que l'étape peut encore donner. */
  get hintsLeft() { return this.step?.kind === 'do' ? this.step.hints.length - this.stepHints : 0 }

  get diagnosis() {
    const asks = this.level.steps.filter(s => s.kind === 'ask').length
    if (!asks) return SCORE.diagnose
    const share = SCORE.diagnose / asks
    return Math.round(this.misses.reduce((n, m) => n + share * Math.max(0, 1 - m / 2), 0))
  }
  get score() { return Math.max(0, (this.won ? SCORE.solve : 0) + this.diagnosis - this.hints * SCORE.hint) }

  submit(line: string) {
    const cmd = line.trim().replace(/\s+/g, ' ')
    if (!cmd || this.step?.kind === 'predict') return
    this.record(['cmd', cmd])
    const s = this.step
    const guard = this.guard(cmd)
    const r = guard ? { out: `[jeu] ${guard}`, ok: false } : run(this.cluster, cmd)
    this.log.push({ id: this.actions.length, cmd, out: r.out, ok: r.ok })
    if (this.log.length > 40) this.log.shift()
    if (r.ok) this.ran.push(cmd.replace(/^k(ubectl)? /, ''))
    this.saw.push(r.out)
    if (s) this.advance()
  }

  /** Refuse ce qui rendrait le niveau impossible à terminer, ou ce que l'étape interdit. */
  private guard(line: string): string | null {
    // Même commande, sans guillemets ni espace de noms, où qu'ils soient placés.
    const cmd = tokenize(line).join(' ').replace(/ (-n|--namespace)[ =]\S+/g, '')
    const s = this.step
    if (s?.kind === 'do' && s.lock && new RegExp(s.lock.match).test(cmd)) return s.lock.says
    const early = this.level.locks?.find(l => this.index + 1 < l.before && new RegExp(l.match).test(cmd))
    if (early) return early.says
    const names = this.level.cluster.deployments?.map(d => d.name) ?? []
    if (/ delete (deploy\w*(\.apps)?)[ /]/.test(cmd) && names.some(n => cmd.split(/[ /]/).includes(n))) return 'Cette mission a besoin de ce Deployment : garde-le.'
    return null
  }

  choose(i: number) {
    const s = this.step
    if (!s || s.kind === 'do' || !s.options[i] || this.wrong.has(i)) return
    this.record(['choose', i])
    if (s.kind === 'predict') {
      this.prediction = s.options[i]
      this.predictions.push(s.options[i].text)
      this.next('C’est noté. Vérifie maintenant dans le terminal.')
    } else if (i === s.answer) {
      this.misses.push(this.wrong.size)
      this.next(s.says)
    } else {
      this.wrong.add(i)
      this.message = s.wrong
    }
  }

  hint() {
    const s = this.step
    if (s?.kind !== 'do' || !this.hintsLeft) return
    this.record(['hint'])
    this.message = `Indice : ${s.hints[this.stepHints]}`
    this.stepHints++
    this.hints++
  }

  explain(text: string) {
    if (!this.won || this.why || !text.trim()) return
    this.record(['why', text])
    this.why = text.trim()
  }

  tick() {
    this.ticks++
    this.cluster.tick()
    const s = this.step
    if (s?.kind === 'do' && s.replay && this.frames.length < 90) this.capture()
    this.advance()
  }

  private capture() {
    const events = this.cluster.events.filter(e => e.id > this.lastEvent)
    this.lastEvent = this.cluster.events.at(-1)?.id ?? 0
    this.frames.push({ view: this.cluster.view(), events })
  }

  private advance() {
    for (let s = this.step; s?.kind === 'do' && this.holds(s.done); s = this.step) {
      for (const k of s.reveal ?? []) this.known.add(k)
      if (s.replay) this.capture()
      const comment = this.prediction?.after
      this.prediction = null
      this.next(comment ? `${comment} ${s.says}` : s.says)
    }
  }

  private next(message: string) {
    this.message = message
    this.index++
    this.stepHints = 0
    this.wrong = new Set()
    this.ran = []
    if (this.won) for (const k of ['deployment', 'replicaset']) this.known.add(k)
    this.enter()
  }

  private enter() {
    const s = this.step
    if (s?.enter?.failNode) this.cluster.failNode(s.enter.failNode)
    if (s?.enter?.rps && this.cluster.traffic) this.cluster.traffic.rps = s.enter.rps
    if (s?.kind === 'do' && s.replay) { this.lastEvent = this.cluster.events.at(-1)?.id ?? 0; this.frames = [{ view: this.cluster.view(), events: [] }] }
  }

  holds(c: Cond): boolean {
    const k = this.cluster
    const dep = (n: string) => k.deployments.find(d => d.name === n)
    const every = <T>(o: Record<string, T> | undefined, f: (name: string, v: T) => boolean) => !o || Object.entries(o).every(([n, v]) => f(n, v))
    return (c.ran === undefined || this.ran.some(x => new RegExp(c.ran!).test(x)))
      && (c.saw === undefined || this.saw.some(x => new RegExp(c.saw!, 'm').test(x)))
      && (c.settled === undefined || k.settled(c.settled))
      && every(c.replicas, (n, v) => dep(n)?.replicas === v)
      && every(c.image, (n, v) => dep(n)?.template.image === v)
      && every(c.endpoints, (n, v) => { const s = k.services.find(s => s.name === n); return !!s && k.endpoints(s).length >= v })
      && (c.satisfaction === undefined || k.satisfaction >= c.satisfaction)
      && (c.schedulable === undefined || k.nodes.some(n => n.name === c.schedulable && !n.unschedulable))
      && (!c.all || c.all.every(x => this.holds(x)))
      && (!c.any || c.any.some(x => this.holds(x)))
  }

  report() {
    return [
      `Astreinte, ${this.level.title} : ${this.score}/100`,
      ...(this.predictions.length ? [`Prédiction : ${this.predictions.join(' / ')}`] : []),
      `Indices utilisés : ${this.hints}`,
      `Erreurs de diagnostic : ${this.misses.reduce((a, b) => a + b, 0)}`,
      `${this.level.explain.question} ${this.why}`,
    ].join('\n')
  }

  private record(a: Action) { this.actions.push({ t: this.ticks, a }) }
  journal(): Journal { return { level: this.level.id, time: this.ticks, actions: [...this.actions] } }

  static restore(level: Level, j: Journal): Session {
    const s = new Session(level)
    for (const { t, a } of j.actions) {
      while (s.ticks < t) s.tick()
      if (a[0] === 'cmd') s.submit(a[1])
      else if (a[0] === 'choose') s.choose(a[1])
      else if (a[0] === 'hint') s.hint()
      else s.explain(a[1])
    }
    while (s.ticks < j.time) s.tick()
    return s
  }
}
