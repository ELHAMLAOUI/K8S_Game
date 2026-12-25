import { Cluster } from '../engine/cluster'
import { run, tokenize, type Result } from '../engine/kubectl'
import type { KEvent, View } from '../engine/types'
import { t } from '../i18n'
import { advise } from './conseil'
import type { Cond, Level, Step } from './level'

export type Action = ['cmd', string] | ['choose', number] | ['hint'] | ['why', string]
/** Une partie = la suite des actions datées. Le moteur étant déterministe, la rejouer redonne le même état. */
export interface Journal { level: string; time: number; actions: { t: number; a: Action }[] }
export interface Frame { view: View; events: KEvent[] }
export interface LogEntry { id: number; cmd: string; out: string; ok: boolean; tip?: string }

export const SCORE = { solve: 60, diagnose: 40, hint: 10 }

/** Range les espaces et annule les retouches d'un clavier de téléphone : majuscule au début, « -- » changé en tiret long, guillemets courbes. */
export const clean = (line: string) => line.trim().replace(/\s+/g, ' ')
  .replace(/^k(ubectl)?(?= |$)/i, w => w.toLowerCase())
  .replace(/ [—–](\w+)/g, (_, w: string) => ` ${w.length > 1 ? '--' : '-'}${w}`)
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")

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

  constructor(readonly level: Level, cluster = new Cluster(level.cluster)) {
    this.cluster = cluster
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
    const cmd = clean(line)
    if (!cmd || this.step?.kind === 'predict') return
    this.complete(cmd, this.refuse(cmd) ?? run(this.cluster, cmd))
  }

  /** Refus du jeu, avant toute exécution. */
  refuse(cmd: string): Result | null {
    const why = this.guard(cmd)
    return why ? { out: `[${t('jeu', 'game')}] ${why}`, ok: false, game: true } : null
  }

  /** Enregistre une commande exécutée et sa sortie, puis vérifie l'étape. */
  complete(cmd: string, r: Result) {
    this.record(['cmd', cmd])
    const s = this.step
    this.log.push({ id: this.actions.length, cmd, out: r.out, ok: r.ok, tip: advise(cmd, r, this.cluster.view()) })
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
    if (/ delete (deploy\w*(\.apps)?)[ /]/.test(cmd) && names.some(n => cmd.split(/[ /]/).includes(n))) return t('Cette mission a besoin de ce Deployment : garde-le.', 'This mission needs that Deployment: keep it.')
    return null
  }

  choose(i: number) {
    const s = this.step
    if (!s || s.kind === 'do' || !s.options[i] || this.wrong.has(i)) return
    this.record(['choose', i])
    if (s.kind === 'predict') {
      this.prediction = s.options[i]
      this.predictions.push(s.options[i].text)
      this.next(t('C’est noté. Vérifie-le maintenant dans le terminal.', 'Noted. Now check it in the terminal.'))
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
    this.message = `${t('Indice :', 'Hint:')} ${s.hints[this.stepHints]}`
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
      `Astreinte, ${this.level.title}${t(' :', ':')} ${this.score}/100`,
      ...(this.predictions.length ? [`${t('Prédiction :', 'Prediction:')} ${this.predictions.join(' / ')}`] : []),
      `${t('Indices utilisés :', 'Hints used:')} ${this.hints}`,
      `${t('Erreurs de diagnostic :', 'Diagnosis mistakes:')} ${this.misses.reduce((a, b) => a + b, 0)}`,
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
