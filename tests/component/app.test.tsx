// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEVELS } from '../../src/game/level'
import { loadScores, useGame } from '../../src/game/store'
import { App } from '../../src/ui/App'
import { fillChip, insertPod } from '../../src/ui/Terminal'
import { solve, solveStep } from '../solve'

const user = userEvent.setup()
const go = (id: string) => act(() => useGame.getState().open(LEVELS.find(l => l.id === id)!))
const solveAll = () => act(() => useGame.getState().act(solve))
const one = (n = 1) => act(() => useGame.getState().act(s => { for (let i = 0; i < n; i++) solveStep(s) }))
beforeEach(() => { localStorage.clear(); location.hash = ''; window.scrollTo = () => {}; useGame.setState({ session: null, scores: {}, version: 0 }); render(<App />) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('menu', () => {
  it('liste les six niveaux et propose le premier non joué', async () => {
    expect(screen.getAllByRole('listitem')).toHaveLength(6)
    act(() => useGame.setState({ scores: { observer: 90 } }))
    expect(screen.getByText('90 / 100')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Jouer : L’état voulu' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('L’état voulu')
  })
  it('un lien direct ouvre le bon niveau, une adresse inconnue laisse le menu', () => {
    act(() => { location.hash = '#exposer'; dispatchEvent(new HashChangeEvent('hashchange')) })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Exposer')
    act(() => { location.hash = '#inconnu'; dispatchEvent(new HashChangeEvent('hashchange')) })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Astreinte')
  })
})

describe('terminal', () => {
  const input = () => screen.getByRole('textbox', { name: 'Commande kubectl' }) as HTMLInputElement
  it('exécute, affiche la sortie et vide la ligne', async () => {
    go('observer')
    await user.type(input(), 'kubectl get nodes{Enter}')
    expect(within(screen.getByRole('log')).getByText(/node-1 +Ready/)).toBeInTheDocument()
    expect(input().value).toBe('')
  })
  it('refuse une ligne vide, puis efface l’erreur', async () => {
    go('observer')
    await user.click(screen.getByRole('button', { name: 'Entrée' }))
    expect(screen.getByText('Tape une commande.')).toBeInTheDocument()
    await user.type(input(), 'k'); expect(screen.queryByText('Tape une commande.')).toBeNull()
  })
  it('demande la prédiction d’abord', async () => {
    go('etat-voulu'); await user.type(input(), 'kubectl get pods{Enter}')
    expect(screen.getByText('Choisis d’abord une prédiction.')).toBeInTheDocument(); expect(input().value).toBe('kubectl get pods')
  })
  it('flèches haut et bas parcourent l’historique', async () => {
    go('observer'); await user.type(input(), '{ArrowUp}'); expect(input().value).toBe('')
    await user.type(input(), 'kubectl get rs{Enter}kubectl get svc{Enter}{ArrowUp}'); expect(input().value).toBe('kubectl get svc')
    await user.keyboard('{ArrowUp}{ArrowUp}'); expect(input().value).toBe('kubectl get rs')
    await user.keyboard('{ArrowDown}'); expect(input().value).toBe('kubectl get svc')
    await user.keyboard('{ArrowDown}'); expect(input().value).toBe('')
  })
  it('toucher un pod insère son nom, une suggestion remplit la ligne', async () => {
    go('observer')
    await user.click(screen.getAllByRole('button', { name: /Insérer le nom du pod boutique/ })[0]!); expect(input().value).toMatch(/^kubectl describe pod boutique-/)
    await user.click(screen.getByRole('button', { name: 'logs' })); expect(input().value).toMatch(/^kubectl logs panier-/)
  })
  it('un texte saisi ressemblant à du HTML reste du texte', async () => {
    go('observer'); fireEvent.change(input(), { target: { value: '<img src=x onerror=alert(1)>' } }); await user.keyboard('{Enter}'); fireEvent.submit(input().form!)
    expect(document.querySelector('.out img')).toBeNull(); expect(screen.getByText(/<img src=x/)).toBeInTheDocument()
  })
})
it('insertPod et fillChip', () => {
  expect(insertPod('', 'a', ['a'])).toBe('kubectl describe pod a')
  expect(insertPod('kubectl delete pod ', 'b', ['a', 'b'])).toBe('kubectl delete pod b')
  expect(insertPod('kubectl delete pod a', 'b', ['a', 'b'])).toBe('kubectl delete pod b')
  const v = { time: 0, services: [], deployments: [], satisfaction: null, nodes: [{ name: 'n1', ready: true, unschedulable: false }, { name: 'n2', ready: false, unschedulable: false }], pods: [{ name: 'a', app: 'a', node: 'n1', status: 'Running', ready: true, rev: 1 }, { name: 'b', app: 'b', node: null, status: 'Pending', ready: false, rev: 1 }] }
  expect(fillChip('logs {pod}', v)).toBe('kubectl logs b'); expect(fillChip('describe node {node}', v)).toBe('kubectl describe node n2'); expect(fillChip('logs {pod}', { ...v, pods: [] })).toBe('kubectl logs ')
})

describe('questions et bilan', () => {
  it('une mauvaise réponse se désactive et s’explique', async () => {
    go('etat-voulu'); one(3)
    await user.click(screen.getByRole('button', { name: 'Un Service' }))
    expect(screen.getByRole('button', { name: 'Un Service' })).toBeDisabled(); expect(screen.getByText(/Relis la ligne/)).toBeInTheDocument()
  })
  it('la chaîne se découvre', () => {
    go('etat-voulu'); const chain = () => screen.getByRole('group', { name: /Chaîne de contrôle/ })
    expect(within(chain()).getAllByText('Qui ?')).toHaveLength(2); one(5); expect(within(chain()).queryByText('Qui ?')).toBeNull()
  })
  it('explication demandée, bilan copié, score enregistré, niveau suivant', async () => {
    go('etat-voulu'); solveAll()
    const btn = screen.getByRole('button', { name: /Comparer/ })
    await user.click(btn); expect(screen.getByText('Écris d’abord ta réponse.')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: /Pourquoi/ }), 'état voulu'); await user.click(btn)
    expect(screen.getByText('100 / 100')).toBeInTheDocument(); expect(loadScores()).toEqual({ 'etat-voulu': 100 })
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce().mockRejectedValueOnce(new Error('refus'))
    await user.click(screen.getByRole('button', { name: 'Copier mon bilan' })); expect(write.mock.calls[0]![0]).toContain('état voulu'); expect(screen.getByText('Bilan copié.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copier mon bilan' })); expect(screen.getByText(/Copie impossible/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Niveau suivant : Exposer' })); expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Exposer')
  })
  it('le ralenti se lit seul puis s’arrête, et suit le curseur', () => {
    vi.useFakeTimers()
    try {
      go('etat-voulu'); solveAll(); act(() => useGame.getState().act(s => s.explain('x')))
      const range = screen.getByRole('slider') as HTMLInputElement
      fireEvent.click(screen.getByRole('button', { name: 'Lire' }))
      act(() => { vi.advanceTimersByTime(1700) }); expect(range.value).toBe('1')
      expect(screen.getByText(/Le ReplicaSet voit qu’il manque un pod/)).toBeInTheDocument()
      for (let i = 0; i < 40; i++) act(() => { vi.advanceTimersByTime(1700) })
      expect(range.value).toBe(range.max); expect(screen.getByRole('button', { name: 'Lire' })).toBeInTheDocument()
      fireEvent.change(range, { target: { value: '0' } }); expect(screen.getByText('Avant ton action.')).toBeInTheDocument()
    } finally { vi.useRealTimers() }
  })
})

describe('enregistrement', () => {
  const finish = (hints: number) => { go('observer'); act(() => useGame.getState().act(s => { for (let i = 0; i < hints; i++) s.hint(); solve(s); s.explain('x') })) }
  it('garde le meilleur score', () => { finish(0); finish(1); expect(loadScores()).toEqual({ observer: 100 }) })
  it('ignore un stockage abîmé', () => {
    for (const v of ['{', 'null', '[]', '"x"', '{"observer":"100","exposer":900}']) { localStorage.setItem('astreinte.scores.v1', v); expect(loadScores()).toEqual({}) }
  })
  it('joue sans stockage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('refusé') }); vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('refusé') })
    finish(0); expect(useGame.getState().scores).toEqual({ observer: 100 }); expect(loadScores()).toEqual({})
  })
  it('restaure une partie depuis son journal, et ignore un journal inconnu', () => {
    go('observer'); one(3); const j = useGame.getState().session!.journal()
    act(() => useGame.getState().menu()); act(() => useGame.getState().restore({ ...j, level: 'rien' })); expect(useGame.getState().session).toBeNull()
    act(() => useGame.getState().restore(j)); expect(useGame.getState().session!.index).toBe(3)
  })
})
