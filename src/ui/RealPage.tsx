import { useCallback, useEffect, useState } from 'react'
import { t } from '../i18n'
import { missions, stars, type Level } from '../game/level'
import { useGame } from '../game/store'
import { Link, takeToken, type ClusterInfo } from '../reel/lien'
import { Stars } from './Stars'
import { LevelPage } from './LevelPage'

export function RealPage() {
  const { session, scores, menu, play, act } = useGame()
  const [link] = useState(() => { const token = takeToken(); return token ? new Link(token) : null })
  const [info, setInfo] = useState<ClusterInfo | null>(null)
  const [busy, setBusy] = useState(link ? t('Connexion au pont…', 'Connecting to the bridge…') : '')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const attempt = useCallback(async (label: string, f: () => Promise<void>) => {
    setBusy(label); setError(''); setNotice('')
    try { await f() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy('') }
  }, [])
  const connect = useCallback(() => link && attempt(t('Connexion au pont…', 'Connecting to the bridge…'), async () => setInfo(await link.cluster())), [link, attempt])
  useEffect(() => { void connect() }, [connect])

  // Relit le cluster après la réponse précédente, jamais deux fois en même temps.
  const finished = session?.finished
  useEffect(() => {
    if (!link || !session || finished) return
    let stop = false, timer: ReturnType<typeof setTimeout>
    const loop = async () => {
      try { await link.refresh(session, f => { if (!stop) act(f) }); if (!stop) setError('') } catch (e) { if (!stop) setError((e as Error).message) }
      if (!stop) timer = setTimeout(loop, 1500)
    }
    timer = setTimeout(loop, 1500)
    return () => { stop = true; clearTimeout(timer) }
  }, [link, session, finished, act])

  const start = (l: Level) => { if (link) { play(null); void attempt(t(`Préparation de la mission « ${l.title} » sur le cluster…`, `Preparing the mission "${l.title}" on the cluster…`), async () => play(await link.start(l))) } }
  if (link && session) {
    const next = missions()[missions().findIndex(l => l.id === session.level.id) + 1]
    return <LevelPage key={session.level.id} session={session} real={{
      error, next, start, leave: () => play(null),
      submit: line => link.submit(session, line, f => { if (useGame.getState().session === session) act(f) }).catch((e: Error) => setError(e.message)),
    }} />
  }
  return (
    <>
      <header><button onClick={menu}>{t('Niveaux', 'Levels')}</button><h1>{t('Cluster réel', 'Real cluster')}</h1><span /></header>
      <main className="real">
        {!info && !busy && <Guide error={error} retry={link ? connect : null} />}
        <p className="status" aria-live="polite">{busy}</p>
        {info && !busy && <>
          <section className="card">
            <h2>{t(`Tu vas travailler sur « ${info.context} »`, `You are about to work on "${info.context}"`)}</h2>
            <p>{info.ssh ? t(`Par SSH, sur ${info.ssh}. `, `Over SSH, on ${info.ssh}. `) : t('Avec le kubectl de cette machine. ', 'With the kubectl of this machine. ')}{t('Nœuds :', 'Nodes:')} {info.nodes}.</p>
            <p className="note">{t('Le jeu n’utilise qu’un seul espace de noms, « astreinte », qu’il crée puis vide à chaque mission. Si ce n’est pas le bon cluster, arrête le pont et relance-le avec --context.', 'The game only uses one namespace, "astreinte", which it creates and then empties for each mission. If this is not the right cluster, stop the bridge and start it again with --context.')}</p>
          </section>
          {error && <p className="card err" role="alert">{error}</p>}
          {notice && <p className="card">{notice}</p>}
          <ol className="levels">{missions().map((l, i) => (
            <li key={l.id}><button onClick={() => start(l)}><b>{i + 1}</b><span><strong>{l.title}</strong><small>{l.concept}</small></span><em>{scores[l.id] === undefined ? `${l.minutes} min` : <>{scores[l.id]} / 100<Stars n={stars(scores[l.id]!)} /></>}</em></button></li>
          ))}</ol>
          <div className="row"><button onClick={() => link && attempt(t('Nettoyage du cluster…', 'Cleaning up the cluster…'), async () => { await link.clean(); setNotice(t('L’espace de noms « astreinte » est supprimé. Ton cluster est revenu à son état d’avant.', 'The "astreinte" namespace is deleted. Your cluster is as it was before.')) })}>{t('J’ai fini : nettoyer mon cluster', 'I am done: clean up my cluster')}</button></div>
        </>}
      </main>
    </>
  )
}

function Guide({ error, retry }: { error: string; retry: (() => void) | null }) {
  return (
    <section className="card guide">
      {error && <p className="err" role="alert">{error}</p>}
      <h2>{t('Joue sur ton propre cluster', 'Play on your own cluster')}</h2>
      <p>{t('Un navigateur ne peut pas lancer kubectl ni ouvrir une connexion SSH. Un petit programme, le pont, le fait pour lui sur ta machine.', 'A browser can neither run kubectl nor open an SSH connection. A small program, the bridge, does it on your machine.')}</p>
      <ol>
        <li>{t('Prépare un cluster d’exercice : Minikube, kind, Docker Desktop, ou une machine à laquelle tu accèdes par SSH.', 'Prepare a practice cluster: Minikube, kind, Docker Desktop, or a machine you can reach over SSH.')}</li>
        <li>{t('Installe Node.js 22.18 ou plus récent, puis télécharge le jeu :', 'Install Node.js 22.18 or later, then download the game:')}<pre>git clone https://github.com/ELHAMLAOUI/K8S_Game{'\n'}cd K8S_Game{'\n'}npm install</pre></li>
        <li>{t('Lance le pont, en local ou par SSH :', 'Start the bridge, locally or over SSH:')}<pre>npm run reel{'\n'}npm run reel -- --ssh {t('etudiant', 'student')}@machine</pre></li>
        <li>{t('Ouvre l’adresse affichée dans ton terminal.', 'Open the address shown in your terminal.')}</li>
      </ol>
      <p className="note">{t('N’utilise jamais un cluster de production.', 'Never use a production cluster.')}</p>
      {retry && <button className="main" onClick={retry}>{t('Réessayer', 'Try again')}</button>}
    </section>
  )
}
