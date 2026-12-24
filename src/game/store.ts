import { create } from 'zustand'
import { lang, setLang, type Lang } from '../i18n'
import { levels, type Level } from './level'
import { Night } from './night'
import { Session, type Journal } from './session'

const KEY = 'astreinte.scores.v1', BEST = 'astreinte.nuit.v1'
export const TICK_MS = (globalThis as { __ASTREINTE_TICK__?: number }).__ASTREINTE_TICK__ ?? 700

/** Les meilleurs scores restent dans le navigateur du joueur. Rien n'est envoyé. */
export function loadScores(): Record<string, number> {
  try {
    const o: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number' && v >= 0 && v <= 100)) : {}
  } catch { return {} }
}
const save = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* stockage refusé : on joue sans */ } }
export function loadBest(): number {
  try { const n = Number(localStorage.getItem(BEST)); return Number.isInteger(n) && n > 0 ? n : 0 } catch { return 0 }
}

export type Page = '' | 'nuit' | 'libre' | 'reel' | 'visite'

interface Game {
  lang: Lang
  speak(l: Lang): void
  session: Session | null
  /** Écran ouvert en dehors des niveaux. */
  page: Page
  night: Night | null
  /** Record de la garde de nuit. */
  best: number
  scores: Record<string, number>
  /** Augmente à chaque changement : la partie est un objet mutable. */
  version: number
  open(level: Level): void
  restore(j: Journal): void
  menu(): void
  /** Commence une garde, ou un bac à sable. */
  watch(free: boolean): void
  turn(f: (n: Night) => void): void
  /** Ouvre l'écran du cluster réel, puis y place ou en retire une partie. */
  real(): void
  play(s: Session | null): void
  /** Ouvre la visite 3D du port. */
  tour(): void
  act(f: (s: Session) => void): void
}

export const useGame = create<Game>((set, get) => ({
  lang: lang(),
  speak: l => { setLang(l, true); set({ lang: l }) },
  session: null,
  page: '',
  night: null,
  best: loadBest(),
  scores: loadScores(),
  version: 0,
  open: level => set({ session: new Session(level), page: '', night: null, version: 0 }),
  restore: j => {
    const level = levels().find(l => l.id === j.level)
    if (level) try { set({ session: Session.restore(level, j), version: 0 }) } catch { /* partie illisible : on revient au menu */ }
  },
  menu: () => set({ session: null, page: '', night: null }),
  watch: free => set({ session: null, page: free ? 'libre' : 'nuit', night: new Night(free, Math.floor(Math.random() * 2 ** 32)), version: 0 }),
  turn: f => {
    const { night, best, version } = get()
    if (!night) return
    f(night)
    if (night.over && night.points > best) { save(BEST, night.points); set({ best: night.points }) }
    set({ version: version + 1 })
  },
  real: () => set({ session: null, page: 'reel', night: null }),
  tour: () => set({ session: null, page: 'visite', night: null }),
  play: session => set({ session, version: 0 }),
  act: f => {
    const { session, scores, version } = get()
    if (!session) return
    const before = session.finished
    f(session)
    if (session.finished && !before && session.score > (scores[session.level.id] ?? -1)) {
      const next = { ...scores, [session.level.id]: session.score }
      save(KEY, next)
      set({ scores: next })
    }
    set({ version: version + 1 })
  },
}))
