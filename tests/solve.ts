import type { Session } from '../src/game/session'

/** Joue la solution de référence de l'étape courante. */
export function solveStep(s: Session, answer?: number) {
  const step = s.step!
  const at = s.index
  if (step.kind === 'predict') return s.choose(answer ?? 0)
  if (step.kind === 'ask') return s.choose(answer ?? step.answer)
  for (const line of step.solution) {
    if (s.index !== at) return
    const wait = /^@wait (\d+)/.exec(line)
    if (wait) { for (let i = 0; i < Number(wait[1]); i++) s.tick(); continue }
    s.submit(fill(s, line))
  }
  for (let i = 0; i < 80 && s.index === at; i++) s.tick()
}
export function fill(s: Session, line: string) {
  const live = s.cluster.pods.filter(p => p.deletingAt === null)
  return line.replace('@pending', live.find(p => p.status === 'Pending')?.name ?? '?').replace('@pod', live[0]?.name ?? '?')
}
export function solve(s: Session) { while (!s.won) { const at = s.index; solveStep(s); if (s.index === at) throw new Error(`bloqué à l'étape ${at + 1} : ${s.step!.title}\n${s.log.at(-1)?.out}`) } }
