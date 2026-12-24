import { useEffect } from 'react'
import { LEVELS } from '../game/level'
import { useGame } from '../game/store'
import type { View } from '../engine/types'
import { LevelPage } from './LevelPage'
import { Scene } from './Scene'

const pod = (name: string, node: string | null, status = 'Running') => ({ name, app: 'boutique', node, status, ready: status === 'Running', rev: 1 })
const HERO: View = {
  time: 0, satisfaction: null, services: [],
  nodes: ['node-1', 'node-2', 'node-3'].map(name => ({ name, ready: true, unschedulable: false })),
  pods: [pod('b-x7k2p', 'node-1'), pod('b-m4t9d', 'node-1'), pod('b-h2c6r', 'node-2', 'Terminating'), pod('b-q8w5z', 'node-2'), pod('b-t6v2q', 'node-3', 'ContainerCreating')],
  deployments: [{ name: 'boutique', desired: 4, ready: 3, sets: [{ rev: 1, image: '', desired: 4 }] }],
}

export function App() {
  const { session, open, menu } = useGame()
  const id = session?.level.id ?? ''

  // L'adresse suit le niveau ouvert : un lien « #exposer » mène droit au niveau 3.
  useEffect(() => {
    const read = () => {
      const want = location.hash.slice(1), now = useGame.getState().session?.level.id ?? ''
      if (want === now) return
      const level = LEVELS.find(l => l.id === want)
      if (level) open(level); else menu()
    }
    if (!useGame.getState().session) read()
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [open, menu])
  useEffect(() => {
    const now = useGame.getState().session?.level.id ?? ''
    try { if (location.hash.slice(1) !== now) history.replaceState(null, '', now ? `#${now}` : location.pathname + location.search) } catch { /* adresse figée par le site hôte */ }
    scrollTo(0, 0)
  }, [id])

  return session ? <LevelPage key={id} session={session} /> : <Menu />
}

function Menu() {
  const scores = useGame(g => g.scores), open = useGame(g => g.open)
  const next = LEVELS.find(l => scores[l.id] === undefined) ?? LEVELS[0]!
  return (
    <main className="menu">
      <section className="hero">
        <h1>Astreinte</h1>
        <p>Tu es de garde et le cluster est entre tes mains. Tape de vraies commandes kubectl et regarde ce que Kubernetes en fait.</p>
        <button className="main" onClick={() => open(next)}>{scores[next.id] === undefined ? 'Jouer' : 'Rejouer'} : {next.title}</button>
      </section>
      <div className="art" aria-hidden="true"><Scene view={HERO} known={new Set(['deployment', 'replicaset'])} /></div>
      <ol className="levels">
        {LEVELS.map((l, i) => (
          <li key={l.id}><button onClick={() => open(l)}>
            <b>{i + 1}</b><span><strong>{l.title}</strong><small>{l.concept}</small></span><em>{scores[l.id] === undefined ? `${l.minutes} min` : `${scores[l.id]} / 100`}</em>
          </button></li>
        ))}
      </ol>
      <p className="foot">Le cluster est simulé et les délais sont raccourcis. Tes scores restent dans ce navigateur.</p>
    </main>
  )
}
