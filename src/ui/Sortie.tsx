import { Fragment } from 'react'

type Part = string | string[][]
const cells = (line: string) => line.match(/\S.*?(?: {2,}|$)/g) ?? []

/** Sépare les tableaux de kubectl du reste. Chaque cellule garde ses espaces : le texte mis bout à bout reste celui de kubectl. */
export function split(out: string): Part[] {
  const parts: Part[] = []
  let table: string[][] | null = null
  const lines = out.split('\n')
  lines.forEach((l, i) => {
    const line = i < lines.length - 1 ? l + '\n' : l, row = cells(l)
    if (row.length) row[row.length - 1] += line.slice(l.length)
    const head = row.length > 1 && /^[A-Z][A-Z ()/-]*\s*$/.test(line)
    if (head) parts.push(table = [row])
    else if (table && row.length === table[0]!.length && row.join('') === line) table.push(row)
    else { table = null; parts.push(line) }
  })
  return parts
}

/** Phrase du jeu. Une option comme « --replicas=2 » ne se coupe jamais après ses deux tirets. */
export function Phrase({ text }: { text: string }) {
  return <>{text.split(/(--[a-z][\w-]*(?:=[^\s»",]+)?)/).map((p, i) => i % 2 ? <span key={i} className="flag">{p}</span> : p)}</>
}

/** Sortie d'une commande. Sur grand écran, c'est le texte brut ; sur écran étroit, les colonnes s'ajustent à la largeur (voir .tab). */
export function Output({ text }: { text: string }) {
  return <>{split(text).map((p, i) => typeof p === 'string' ? <Fragment key={i}>{p}</Fragment> : (
    <span key={i} className="tab">{p.map((r, j) => <span key={j}>{r.map((c, k) => <span key={k} className={c.trim().length > 20 ? 'long' : c.trim().length < 7 ? 'short' : undefined}>
      {/* Sur écran étroit, « CrashLoopBackOff », « deployment.apps/boutique » ou une adresse IP peuvent se couper entre deux parties. */}
      {c.split(/(?<=[a-z])(?=[A-Z])|(?<=[a-z]\/|\d\.|=)/).map((w, n) => <Fragment key={n}>{n > 0 && <wbr />}{w}</Fragment>)}
    </span>)}</span>)}</span>
  ))}</>
}
