import { useEffect, useRef, useState } from 'react'
import type { View } from '../engine/types'
import { t } from '../i18n'
import { complete } from '../game/completer'
import type { LogEntry } from '../game/session'
import { Output, Phrase } from './Sortie'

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

/** blocked : raison pour laquelle aucune commande n'est acceptée, ou texte vide. hint : absent s'il n'y a plus d'indice. */
interface Props { log: LogEntry[]; chips: string[]; blocked: string; view: View; line: string; setLine(s: string): void; submit(s: string): void; hint?: () => void }
export function Terminal({ log, chips, blocked, view, line, setLine, submit, hint }: Props) {
  const [error, setError] = useState('')
  const [cursor, setCursor] = useState<number | null>(null)
  const [choices, setChoices] = useState<string[]>([])
  const out = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const last = log.at(-1)?.id
  useEffect(() => { if (out.current) out.current.scrollTop = out.current.scrollHeight }, [last])
  // « / » mène au terminal, sauf pendant une saisie.
  useEffect(() => {
    const jump = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.closest?.('input, textarea')) return
      e.preventDefault()
      input.current?.focus()
    }
    addEventListener('keydown', jump)
    return () => removeEventListener('keydown', jump)
  }, [])
  const cmds = log.map(l => l.cmd)

  const go = (e: React.FormEvent) => {
    e.preventDefault()
    if (blocked) return setError(blocked)
    if (!line.trim()) return setError(t('Tape une commande.', 'Type a command.'))
    submit(line)
    setLine('')
    setCursor(null)
  }
  // Tab complète s'il y a de quoi, puis montre les choix une fois. Sinon il passe à l'élément suivant : le clavier n'est jamais retenu ici.
  const tab = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const at = e.currentTarget.selectionStart, more = !choices.length && at === line.length ? complete(line, view) : null
    setChoices(more && 'choices' in more ? more.choices : [])
    if (!more) return
    e.preventDefault()
    setError('')
    if ('line' in more) { setLine(more.line); setCursor(null) }
  }
  const keys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) return tab(e)
    setChoices([])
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
      <div className="out" ref={out} tabIndex={0} role="log" aria-label={t('Sortie des commandes', 'Command output')} aria-live="off">
        {log.length === 0 && <p className="note">{t('Tape une commande, ou touche une des suggestions ci-dessous.', 'Type a command, or tap one of the suggestions below.')}<span className="key"> {t('Au clavier, « / » ramène ici et Tab complète un mot commencé.', 'On a keyboard, "/" brings you back here and Tab completes a word.')}</span></p>}
        {log.map(l => <div key={l.id}><div className="cmd">$ {l.cmd}</div><pre className={l.ok ? '' : 'ko'}><Output text={l.out} /></pre>{l.tip && <p className="tip"><Phrase text={l.tip} /></p>}</div>)}
      </div>
      <form onSubmit={go}>
        <input id="cmd" ref={input} aria-keyshortcuts="/" aria-label={t('Commande kubectl', 'kubectl command')} aria-describedby="cmd-error" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="kubectl …"
          value={line} onChange={e => { setLine(e.target.value); setError(''); setCursor(null) }} onKeyDown={keys} />
        <button className="main">{t('Entrée', 'Enter')}</button>
      </form>
      <p className="err" id="cmd-error" aria-live="polite">{error}</p>
      <p className="note choices" aria-live="polite">{choices.length > 0 && `${t('Suites possibles :', 'Possible endings:')} ${choices.join(', ')}`}</p>
      <div className="row" role="group" aria-label="Suggestions">
        {chips.map(c => <button key={c} onClick={() => { setLine(fillChip(c, view)); setError('') }}>{c.replace(/ \{\w+\}/, '')}</button>)}
        {hint && <button className="hint" onClick={hint}>{t('Indice, −10 points', 'Hint, −10 points')}</button>}
      </div>
    </section>
  )
}
