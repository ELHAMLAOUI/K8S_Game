import { useEffect, useRef, useState } from 'react'
import type { View } from '../engine/types'
import type { Session } from '../game/session'

/** Remplace {pod} et {node} par l'objet le plus utile à inspecter : d'abord un objet en panne. */
export function fillChip(chip: string, view: View) {
  const pod = view.pods.find(p => !p.ready && p.status !== 'Terminating') ?? view.pods.find(p => p.status !== 'Terminating')
  const node = view.nodes.find(n => !n.ready) ?? view.nodes[0]
  return 'kubectl ' + chip.replace('{pod}', pod?.name ?? '').replace('{node}', node?.name ?? '')
}
/** Insère un nom de pod dans la ligne en cours, en remplaçant un nom déjà inséré. */
export function insertPod(line: string, name: string, pods: string[]) {
  const words = line.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return `kubectl describe pod ${name}`
  if (pods.includes(words.at(-1)!)) words.pop()
  return [...words, name].join(' ')
}

interface Props { session: Session; view: View; line: string; setLine(s: string): void; submit(s: string): void; hint(): void }
export function Terminal({ session, view, line, setLine, submit, hint }: Props) {
  const [error, setError] = useState('')
  const [cursor, setCursor] = useState<number | null>(null)
  const out = useRef<HTMLDivElement>(null)
  const last = session.log.at(-1)?.id
  useEffect(() => { if (out.current) out.current.scrollTop = out.current.scrollHeight }, [last])
  const cmds = session.log.map(l => l.cmd)
  const blocked = session.step?.kind === 'predict'

  const go = (e: React.FormEvent) => {
    e.preventDefault()
    if (blocked) return setError('Choisis d’abord une prédiction.')
    if (!line.trim()) return setError('Tape une commande.')
    submit(line)
    setLine('')
    setCursor(null)
  }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    if (!cmds.length) return
    e.preventDefault()
    const at = (cursor ?? cmds.length) + (e.key === 'ArrowUp' ? -1 : 1)
    if (at >= cmds.length) { setCursor(null); setLine(''); return }
    setCursor(Math.max(0, at))
    setLine(cmds[Math.max(0, at)]!)
  }
  return (
    <section className="card term" aria-label="Terminal">
      <div className="out" ref={out} tabIndex={0} role="log" aria-label="Sortie des commandes" aria-live="off">
        {session.log.length === 0 && <p className="note">Tape une commande, ou touche une des suggestions ci-dessous.</p>}
        {session.log.map(l => <div key={l.id}><div className="cmd">$ {l.cmd}</div><pre className={l.ok ? '' : 'ko'}>{l.out}</pre></div>)}
      </div>
      <form onSubmit={go}>
        <input id="cmd" aria-label="Commande kubectl" aria-describedby="cmd-error" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="kubectl …"
          value={line} onChange={e => { setLine(e.target.value); setError(''); setCursor(null) }} onKeyDown={keys} />
        <button className="main">Entrée</button>
      </form>
      <p className="err" id="cmd-error" aria-live="polite">{error}</p>
      <div className="row" role="group" aria-label="Suggestions">
        {session.level.chips.map(c => <button key={c} onClick={() => { setLine(fillChip(c, view)); setError('') }}>{c.replace(/ \{\w+\}/, '')}</button>)}
        {session.hintsLeft > 0 && <button className="hint" onClick={hint}>Indice, −10 points</button>}
      </div>
    </section>
  )
}
