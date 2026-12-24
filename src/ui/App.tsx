import { useEffect } from 'react'
import { t } from '../i18n'
import { levels, stars } from '../game/level'
import { useGame } from '../game/store'
import type { View } from '../engine/types'
import { LevelPage } from './LevelPage'
import { NightPage } from './NightPage'
import { RealPage } from './RealPage'
import { Scene } from './Scene'
import { Stars } from './Stars'
import { VisitPage } from './VisitPage'

const pod = (name: string, node: string | null, status = 'Running') => ({ name, app: 'boutique', node, status, ready: status === 'Running', rev: 1 })
const HERO: View = {
  time: 0, satisfaction: null, services: [],
  nodes: ['node-1', 'node-2', 'node-3'].map(name => ({ name, ready: true, unschedulable: false })),
  pods: [pod('b-x7k2p', 'node-1'), pod('b-m4t9d', 'node-1'), pod('b-h2c6r', 'node-2', 'Terminating'), pod('b-q8w5z', 'node-2'), pod('b-t6v2q', 'node-3', 'ContainerCreating')],
  deployments: [{ name: 'boutique', desired: 4, ready: 3, sets: [{ rev: 1, image: '', desired: 4 }] }],
}

/** Nom de l'écran courant dans l'adresse. */
const here = (g: { page: string; session: { level: { id: string } } | null }) => g.page || (g.session?.level.id ?? '')

export function App() {
  const { session, page, night, open, menu, watch, real, tour, lang } = useGame()
  const id = here(useGame.getState())

  // L'adresse suit le niveau ouvert : un lien « #exposer » mène droit au niveau 3.
  useEffect(() => {
    const read = () => {
      const want = location.hash.slice(1), now = here(useGame.getState())
      if (want === now) return
      if (want === 'nuit' || want === 'libre') return watch(want === 'libre')
      if (want === 'visite') return tour()
      if (/^reel(=|$)/.test(want)) return real()
      const level = levels().find(l => l.id === want)
      if (level) open(level); else menu()
    }
    if (!useGame.getState().session) read()
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [open, menu, watch, real, tour])
  useEffect(() => {
    const now = here(useGame.getState())
    // Le jeton du pont, dans l'adresse, est lu puis retiré par l'écran du cluster réel.
    if (location.hash.startsWith('#reel=')) return
    try { if (location.hash.slice(1) !== now) history.replaceState(null, '', now ? `#${now}` : location.pathname + location.search) } catch { /* adresse figée par le site hôte */ }
    scrollTo(0, 0)
  }, [id])

  useEffect(() => { document.documentElement.lang = lang; document.title = t('Astreinte, le jeu Kubernetes', 'Astreinte, the Kubernetes game') }, [lang])

  if (page === 'reel') return <RealPage />
  if (page === 'visite') return <VisitPage />
  if (night) return <NightPage night={night} />
  return session ? <LevelPage key={id} session={session} /> : <Menu />
}

function Menu() {
  const { scores, best, open, watch, real, tour } = useGame()
  const all = levels(), next = all.find(l => scores[l.id] === undefined) ?? all[0]!
  return (
    <main className="menu">
      <section className="hero">
        <Languages />
        <h1>Astreinte</h1>
        <p>{t('Tu es de garde, et le cluster est entre tes mains. Tape des commandes kubectl et observe comment Kubernetes réagit.', 'You are on call, and the cluster is in your hands. Type kubectl commands and watch how Kubernetes reacts.')}</p>
        <button className="main" onClick={() => open(next)}>{scores[next.id] === undefined ? t('Jouer', 'Play') : t('Rejouer', 'Play again')}{t(' : ', ': ')}{next.title}</button>
      </section>
      <div className="art" aria-hidden="true"><Scene view={HERO} known={new Set(['deployment', 'replicaset'])} /></div>
      <ol className="levels">
        {all.map((l, i) => (
          <li key={l.id}><button onClick={() => open(l)}>
            <b>{i + 1}</b><span><strong>{l.title}</strong><small>{l.concept}</small></span><em>{scores[l.id] === undefined ? `${l.minutes} min` : <>{scores[l.id]} / 100<Stars n={stars(scores[l.id]!)} /></>}</em>
          </button></li>
        ))}
      </ol>
      <section className="modes" aria-label={t('Autres modes', 'Other modes')}>
        <button onClick={tour}><strong>{t('Visite 3D du port', '3D tour of the port')}</strong><span>{t('Tourne autour du cluster, ouvre un pod, coule un navire et regarde la suite.', 'Move around the cluster, open a pod, sink a ship and watch what happens.')}</span><em>{t('Sans score, idéal pour débuter', 'No score, a good first step')}</em></button>
        <button onClick={() => watch(false)}><strong>{t('Garde de nuit', 'Night shift')}</strong><span>{t('Tiens bon de 22 h à 6 h. Les pannes s’enchaînent de plus en plus vite.', 'Hold on from 22:00 to 06:00. Failures come faster and faster.')}</span><em>{best ? t(`Record : ${best} points`, `Best: ${best} points`) : '6 min'}</em></button>
        <button onClick={() => watch(true)}><strong>{t('Bac à sable', 'Sandbox')}</strong><span>{t('Un cluster libre, avec des pannes à déclencher quand tu veux.', 'A free cluster, with failures to trigger whenever you like.')}</span><em>{t('Sans limite de temps', 'No limit')}</em></button>
        <button onClick={real}><strong>{t('Cluster réel', 'Real cluster')}</strong><span>{t('Trois missions sur ton propre cluster, en local ou par SSH.', 'Three missions on your own cluster, locally or over SSH.')}</span><em>{t('À installer sur ta machine', 'Setup required')}</em></button>
      </section>
      <p className="foot">{t('Le cluster est simulé, avec des délais raccourcis, sauf dans le mode « Cluster réel ». Tes scores restent dans ce navigateur.', 'The cluster is simulated, with shortened delays, except in "Real cluster" mode. Your scores stay in this browser.')}</p>
    </main>
  )
}

/** Chaque langue est écrite dans sa propre langue. Le choix se fait au menu : une partie en cours garde la sienne. */
export function Languages() {
  const { lang, speak } = useGame()
  return (
    <div className="lang" role="group" aria-label="Langue / Language">
      {([['fr', 'Français'], ['en', 'English']] as const).map(([l, name]) => <button key={l} lang={l} aria-pressed={lang === l} onClick={() => speak(l)}>{name}</button>)}
    </div>
  )
}
