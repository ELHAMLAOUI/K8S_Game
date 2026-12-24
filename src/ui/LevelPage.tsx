import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { levels, type Level } from '../game/level'
import type { Session } from '../game/session'
import { TICK_MS, useGame } from '../game/store'
import { Replay } from './Replay'
import { Scene } from './Scene'
import { insertPod, Terminal } from './Terminal'

/** Partie jouée sur un vrai cluster : c'est le pont qui exécute, prépare et fait avancer. */
export interface Real { error: string; next?: Level; start(l: Level): void; leave(): void; submit(line: string): Promise<void> }

export function LevelPage({ session, real }: { session: Session; real?: Real }) {
  const act = useGame(g => g.act), openSim = useGame(g => g.open), toMenu = useGame(g => g.menu)
  const open = real?.start ?? openSim, menu = real?.leave ?? toMenu
  const [busy, setBusy] = useState(false)
  useGame(g => g.version)
  const [line, setLine] = useState('')
  useEffect(() => {
    if (session.finished || real) return
    const timer = setInterval(() => act(s => s.tick()), TICK_MS)
    return () => clearInterval(timer)
  }, [session, session.finished, act, !real])

  // Le bouton choisi disparaît avec son étape : sans ce relais, le focus clavier se perd et Firefox n'atteint plus les pods.
  const title = useRef<HTMLHeadingElement>(null)
  const stage = `${session.index} ${session.finished}`
  const shown = useRef({ session, stage })
  useEffect(() => {
    const before = shown.current
    shown.current = { session, stage }
    if (before.session === session && before.stage !== stage && document.activeElement === document.body) title.current?.focus({ preventScroll: true })
  }, [session, stage])

  const view = session.cluster.view()
  const { step, level } = session
  const doing = step?.kind === 'do'
  const submit = (c: string) => {
    if (!real) return act(s => s.submit(c))
    setBusy(true)
    void real.submit(c).finally(() => setBusy(false))
  }
  return (
    <>
      <header>
        <button onClick={menu}>{t('Niveaux', 'Levels')}</button>
        <h1>{level.title}</h1>
        <button onClick={() => { open(level); setLine('') }}>{t('Recommencer', 'Restart')}</button>
      </header>
      <main className="level">
        <section className="mission" aria-live="polite">
          <p className="count">{session.won ? t('Niveau terminé', 'Level complete') : t(`Étape ${session.index + 1} sur ${level.steps.length}`, `Step ${session.index + 1} of ${level.steps.length}`)}</p>
          <h2 ref={title} tabIndex={-1}>{step ? step.title : t('Mission réussie', 'Mission accomplished')}</h2>
          <p>{step ? step.text : session.finished ? t('Voici ton bilan.', 'Here is your report.') : t('Il reste une question, puis ton bilan.', 'One question left, then your report.')}</p>
        </section>
        <section className="world" aria-label={t('État du cluster', 'Cluster state')}><Scene view={view} known={session.known} onPod={n => setLine(insertPod(line, n, view.pods.map(p => p.name)))} /></section>
        <div className="panel">
          {!session.finished && <div className="mini" aria-hidden="true">
            {view.deployments.map(d => <span key={d.name}>{d.name} {d.ready}/{d.desired}</span>)}
            {view.pods.map(p => <i key={p.name} className={p.status === 'Terminating' ? 'end' : p.ready ? 'ok' : 'wait'} />)}
          </div>}
          {real?.error && <p className="card err" role="alert">{real.error}</p>}
          <p className="card msg" aria-live="polite" aria-atomic="true">{session.message}</p>
          {step && !doing && (
            <section className="card" aria-label="Question">
              {step.kind === 'ask' && <p className="note">{t('Chaque erreur coûte des points de diagnostic.', 'Each mistake costs diagnosis points.')}</p>}
              <div className="opts">
                {step.options.map((o, i) => <button key={session.index + '-' + i} disabled={session.wrong.has(i)} onClick={() => act(s => s.choose(i))}>{typeof o === 'string' ? o : o.text}</button>)}
              </div>
            </section>
          )}
          {session.won && <Debrief session={session} open={open} menu={menu} next={real ? real.next : levels()[levels().findIndex(l => l.id === level.id) + 1]} />}
          {!session.finished && <Terminal log={session.log} chips={level.chips} blocked={step?.kind === 'predict' ? t('Choisis d’abord une prédiction.', 'Pick a prediction first.') : busy ? t('Le cluster répond à ta commande précédente…', 'The cluster is still answering your previous command…') : ''}
            view={view} line={line} setLine={setLine} submit={submit} hint={session.hintsLeft > 0 ? () => act(s => s.hint()) : undefined} />}
        </div>
      </main>
      {session.finished && session.frames.length > 1 && <Replay key={level.id} frames={session.frames} />}
    </>
  )
}

function Debrief({ session, open, menu, next }: { session: Session; open(l: Level): void; menu(): void; next?: Level }) {
  const act = useGame(g => g.act)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('')
  const { level } = session
  if (!session.finished) return (
    <section className="card">
      <h2 id="why-title">{level.explain.question}</h2>
      <p className="note">{t('Réponds avec tes propres mots, comme si tu l’expliquais à un camarade.', 'Answer in your own words, as you would to a classmate.')}</p>
      <textarea id="why" aria-labelledby="why-title" aria-describedby="why-error" maxLength={1000} value={text} onChange={e => { setText(e.target.value); setError('') }} />
      <p className="err" id="why-error" aria-live="polite">{error}</p>
      <button className="main" onClick={() => text.trim() ? act(s => s.explain(text)) : setError(t('Écris d’abord ta réponse.', 'Write your answer first.'))}>{t('Comparer avec l’explication', 'Compare with the explanation')}</button>
    </section>
  )
  const copy = async () => { try { await navigator.clipboard.writeText(session.report()); setCopied('yes') } catch { setCopied('no') } }
  return (
    <section className="card debrief">
      <p className="big">{session.score} / 100</p>
      <p className="note">{t(`Résolution : 60 points. Diagnostic : ${session.diagnosis} sur 40.`, `Resolution: 60 points. Diagnosis: ${session.diagnosis} out of 40.`)}{session.hints ? t(` Indices : −${session.hints * 10}.`, ` Hints: −${session.hints * 10}.`) : ''}</p>
      <h3>{t('Ta réponse', 'Your answer')}</h3><p className="mine">{session.why}</p>
      <h3>{t('L’explication', 'The explanation')}</h3><p>{level.explain.model}</p>
      <p className="note">{t('Pour aller plus loin :', 'To go further:')} {level.lab}, {t('dans', 'in')} <a href="https://github.com/ELHAMLAOUI/kubernetes-educational-software">kubernetes-educational-software</a>.</p>
      <div className="row">
        {next ? <button className="main" onClick={() => open(next)}>{t('Niveau suivant :', 'Next level:')} {next.title}</button> : <button className="main" onClick={menu}>{t('Retour aux niveaux', 'Back to levels')}</button>}
        <button onClick={copy}>{t('Copier mon bilan', 'Copy my report')}</button>
      </div>
      <p className="note" aria-live="polite">{copied === 'yes' ? t('Bilan copié.', 'Report copied.') : copied === 'no' ? t('Copie impossible ici. Sélectionne le texte ci-dessous.', 'Copying is not possible here. Select the text below.') : ''}</p>
      {copied === 'no' && <pre className="report">{session.report()}</pre>}
    </section>
  )
}
