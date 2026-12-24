import { t } from '../i18n.ts'

/** Explique pourquoi une ligne prévue pour un vrai shell est refusée, ou rend null. Le texte entre guillemets ne compte pas. */
export function shellOnly(line: string): string | null {
  const bare = line.replace(/"[^"]*"|'[^']*'/g, '')
  const blank = /<[\p{L}\w -]+>/u.exec(bare)?.[0]
  if (blank) return t(`Remplace « ${blank} » par un vrai nom.`, `Replace "${blank}" with a real name.`)
  const sign = /\|\|?|&&?|;|>>?|</.exec(bare)?.[0]
  if (!sign) return null
  if (sign === '|') return t('« | » n’est pas pris en charge dans le jeu. Pour filtrer, utilise un label, par exemple « kubectl get pods -l app=boutique ».', '"|" is not supported in the game. To filter, use a label, for example "kubectl get pods -l app=boutique".')
  return t(`« ${sign} » n’est pas pris en charge dans le jeu. Tape une seule commande à la fois.`, `"${sign}" is not supported in the game. Type one command at a time.`)
}
