import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import { createRoot } from 'react-dom/client'
import type { Journal } from './game/session'
import { useGame } from './game/store'
import { followUpdates } from './maj'
import { App } from './ui/App'
import './ui/style.css'

followUpdates()

// Un site hôte peut conserver la partie quand il recharge la page : il fournit alors window.astreinteHote.
interface Hot { snapshot?(f: () => unknown): void; ready?(f: (d: unknown) => void): void; data?: unknown }
const hot = (globalThis as { astreinteHote?: Hot }).astreinteHote
const start = (d: unknown) => {
  const j = (d as { journal?: Journal } | null | undefined)?.journal
  if (j) useGame.getState().restore(j)
  createRoot(document.getElementById('root')!).render(<App />)
}
hot?.snapshot?.(() => ({ journal: useGame.getState().session?.journal() ?? null }))
if (hot?.ready) hot.ready(start)
else start(hot?.data)
