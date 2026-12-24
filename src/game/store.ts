import { create } from 'zustand'
import { LEVELS, type Level } from './level'
import { Session, type Journal } from './session'

const KEY = 'astreinte.scores.v1'
export const TICK_MS = (globalThis as { __ASTREINTE_TICK__?: number }).__ASTREINTE_TICK__ ?? 700

/** Les meilleurs scores restent dans le navigateur du joueur. Rien n'est envoyé. */
export function loadScores(): Record<string, number> {
  try {
    const o: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number' && v >= 0 && v <= 100)) : {}
  } catch { return {} }
}
function saveScores(s: Record<string, number>) { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* stockage refusé : on joue sans */ } }

interface Game {
  session: Session | null
  scores: Record<string, number>
  /** Augmente à chaque changement : la partie est un objet mutable. */
  version: number
  open(level: Level): void
  restore(j: Journal): void
  menu(): void
  act(f: (s: Session) => void): void
}

export const useGame = create<Game>((set, get) => ({
  session: null,
  scores: loadScores(),
  version: 0,
  open: level => set({ session: new Session(level), version: 0 }),
  restore: j => {
    const level = LEVELS.find(l => l.id === j.level)
    if (level) try { set({ session: Session.restore(level, j), version: 0 }) } catch { /* partie illisible : on revient au menu */ }
  },
  menu: () => set({ session: null }),
  act: f => {
    const { session, scores, version } = get()
    if (!session) return
    const before = session.finished
    f(session)
    if (session.finished && !before && session.score > (scores[session.level.id] ?? -1)) {
      const next = { ...scores, [session.level.id]: session.score }
      saveScores(next)
      set({ scores: next })
    }
    set({ version: version + 1 })
  },
}))
