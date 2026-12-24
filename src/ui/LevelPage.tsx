import { useEffect, useState } from 'react'
import { LEVELS } from '../game/level'
import type { Session } from '../game/session'
import { TICK_MS, useGame } from '../game/store'
import { Replay } from './Replay'
import { Scene } from './Scene'
import { insertPod, Terminal } from './Terminal'

export function LevelPage({ session }: { session: Session }) {
  const act = useGame(g => g.act), open = useGame(g => g.open), menu = useGame(g => g.menu)
  useGame(g => g.version)
  const [line, setLine] = useState('')
  useEffect(() => {
    if (session.finished) return
    const t = setInterval(() => act(s => s.tick()), TICK_MS)
    return () => clearInterval(t)
  }, [session, session.finished, act])

  const view = session.cluster.view()
  const { step, level } = session
  const doing = step?.kind === 'do'
  return (
    <>
      <header>
        <button onClick={menu}>Niveaux</button>
        <h1>{level.title}</h1>
        <button onClick={() => { open(level); setLine('') }}>Recommencer</button>
      </header>
      <main className="level">
        <section className="mission" aria-live="polite">
          <p className="count">{session.won ? 'Niveau terminé' : `Étape ${session.index + 1} sur ${level.steps.length}`}</p>
          <h2>{step ? step.title : 'Mission réussie'}</h2>
          <p>{step ? step.text : session.finished ? 'Voici ton bilan.' : 'Il reste une question, puis ton bilan.'}</p>
        </section>
        <section className="world" aria-label="État du cluster"><Scene view={view} known={session.known} onPod={n => setLine(insertPod(line, n, view.pods.map(p => p.name)))} /></section>
        <div className="panel">
          {!session.finished && <div className="mini" aria-hidden="true">
            {view.deployments.map(d => <span key={d.name}>{d.name} {d.ready}/{d.desired}</span>)}
            {view.pods.map(p => <i key={p.name} className={p.status === 'Terminating' ? 'end' : p.ready ? 'ok' : 'wait'} />)}
          </div>}
          <p className="card msg" aria-live="polite" aria-atomic="true">{session.message}</p>
          {step && !doing && (
            <section className="card" aria-label="Question">
              {step.kind === 'ask' && <p className="note">Chaque erreur coûte des points de diagnostic.</p>}
              <div className="opts">
                {step.options.map((o, i) => <button key={session.index + '-' + i} disabled={session.wrong.has(i)} onClick={() => act(s => s.choose(i))}>{typeof o === 'string' ? o : o.text}</button>)}
              </div>
            </section>
          )}
          {session.won && <Debrief session={session} />}
          {!session.finished && <Terminal session={session} view={view} line={line} setLine={setLine} submit={c => act(s => s.submit(c))} hint={() => act(s => s.hint())} />}
        </div>
      </main>
      {session.finished && session.frames.length > 1 && <Replay key={level.id} frames={session.frames} />}
    </>
  )
}

function Debrief({ session }: { session: Session }) {
  const act = useGame(g => g.act), open = useGame(g => g.open), menu = useGame(g => g.menu)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('')
  const { level } = session
  if (!session.finished) return (
    <section className="card">
      <h2 id="why-title">{level.explain.question}</h2>
      <p className="note">Réponds avec tes mots, comme à un camarade.</p>
      <textarea id="why" aria-labelledby="why-title" aria-describedby="why-error" maxLength={1000} value={text} onChange={e => { setText(e.target.value); setError('') }} />
      <p className="err" id="why-error" aria-live="polite">{error}</p>
      <button className="main" onClick={() => text.trim() ? act(s => s.explain(text)) : setError('Écris d’abord ta réponse.')}>Comparer avec l’explication</button>
    </section>
  )
  const next = LEVELS[LEVELS.findIndex(l => l.id === level.id) + 1]
  const copy = async () => { try { await navigator.clipboard.writeText(session.report()); setCopied('yes') } catch { setCopied('no') } }
  return (
    <section className="card debrief">
      <p className="big">{session.score} / 100</p>
      <p className="note">Résolution 60, diagnostic {session.diagnosis} sur 40{session.hints ? `, indices −${session.hints * 10}` : ''}</p>
      <h3>Ta réponse</h3><p className="mine">{session.why}</p>
      <h3>L’explication</h3><p>{level.explain.model}</p>
      <p className="note">Pour pratiquer sur un vrai cluster : {level.lab}, dans <a href="https://github.com/ELHAMLAOUI/kubernetes-educational-software">kubernetes-educational-software</a>.</p>
      <div className="row">
        {next ? <button className="main" onClick={() => open(next)}>Niveau suivant : {next.title}</button> : <button className="main" onClick={menu}>Retour aux niveaux</button>}
        <button onClick={copy}>Copier mon bilan</button>
      </div>
      <p className="note" aria-live="polite">{copied === 'yes' ? 'Bilan copié.' : copied === 'no' ? 'Copie impossible ici. Sélectionne le texte ci-dessous.' : ''}</p>
      {copied === 'no' && <pre className="report">{session.report()}</pre>}
    </section>
  )
}
