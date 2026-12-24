/** Langue du jeu. Module sans dépendance à l'écran : le simulateur et le pont l'utilisent aussi. */
export type Lang = 'fr' | 'en'
const KEY = 'astreinte.langue'

function detect(): Lang {
  try { const saved = globalThis.localStorage?.getItem(KEY); if (saved === 'fr' || saved === 'en') return saved } catch { /* stockage refusé */ }
  return /^fr\b/i.test(globalThis.navigator?.language ?? 'fr') ? 'fr' : 'en'
}
let current: Lang = detect()

export const lang = () => current
export function setLang(l: Lang, save = false) {
  current = l
  if (save) try { localStorage.setItem(KEY, l) } catch { /* stockage refusé : le choix vaut pour cette visite */ }
}
/** Le texte dans la langue courante. À appeler au moment de l'affichage, jamais dans une constante de module. */
export const t = (fr: string, en: string) => current === 'fr' ? fr : en

/** Pose les textes traduits sur le niveau français. La structure (étapes, conditions, solutions) n'existe qu'une fois. */
export function overlay(base: unknown, over: unknown): unknown {
  if (over === undefined) return base
  if (Array.isArray(base) && Array.isArray(over)) return base.map((b, i) => overlay(b, over[i]))
  if (base && over && typeof base === 'object' && typeof over === 'object') return { ...base, ...Object.fromEntries(Object.entries(over).map(([k, v]) => [k, overlay((base as Record<string, unknown>)[k], v)])) }
  return over
}
