// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEVELS, LEVELS_EN } from '../../src/game/level'
import { FAULTS } from '../../src/game/night'
import { loadBest, loadScores, useGame } from '../../src/game/store'
import { App } from '../../src/ui/App'
import { fillChip, insertPod } from '../../src/ui/Terminal'
import { solve, solveStep } from '../solve'

const user = userEvent.setup()
const go = (id: string) => act(() => useGame.getState().open(LEVELS.find(l => l.id === id)!))
const solveAll = () => act(() => useGame.getState().act(solve))
const one = (n = 1) => act(() => useGame.getState().act(s => { for (let i = 0; i < n; i++) solveStep(s) }))
beforeEach(() => { localStorage.clear(); location.hash = ''; window.scrollTo = () => {}; useGame.setState({ session: null, page: '', night: null, lang: 'fr', best: 0, scores: {}, version: 0 }); render(<App />) })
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
    expect(screen.getByRole('log')).toHaveTextContent(/node-1 +Ready/)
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
    await user.click(screen.getAllByRole('button', { name: 'Niveau suivant : Exposer' })[0]!); expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Exposer')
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

describe('garde de nuit et bac à sable', () => {
  const type = async (c: string) => user.type(screen.getByRole('textbox', { name: 'Commande kubectl' }), c + '{Enter}')
  const wait = (n: number) => act(() => useGame.getState().turn(g => { for (let i = 0; i < n; i++) g.tick() }))
  it('une garde se perd si on ne fait rien, puis montre causes et réparations', async () => {
    await user.click(screen.getByRole('button', { name: /^Garde de nuit/ }))
    expect(location.hash).toBe('#nuit'); expect(screen.getByRole('heading', { name: '22:00' })).toBeInTheDocument()
    wait(12); expect(screen.getByText(/^Alerte/)).toBeInTheDocument(); expect(screen.getByText(/dégradé$/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pause' })); await type('kubectl get pods'); expect(screen.getByText('La garde est en pause.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Reprendre' }))
    wait(480); expect(screen.getByRole('heading', { name: 'Le cluster est tombé' })).toBeInTheDocument(); expect(screen.getByText('0 points')).toBeInTheDocument()
    expect(screen.getAllByText(/^Non réglée/).length).toBeGreaterThan(0); expect(screen.queryByRole('textbox')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Reprendre une garde' })); expect(screen.getByRole('heading', { name: '22:00' })).toBeInTheDocument()
  })
  it('enregistre le record et l’affiche au menu', () => {
    act(() => useGame.getState().watch(false))
    act(() => useGame.getState().turn(n => { while (!n.over) { n.tick(); for (const i of n.open) if (n.time - i.at === 20) n.submit(FAULTS[i.fault].fix(i.app)) } }))
    expect(screen.getByRole('heading', { name: 'Le jour se lève' })).toBeInTheDocument()
    const best = loadBest(); expect(best).toBeGreaterThan(80); act(() => useGame.getState().menu()); expect(screen.getByText(`Record : ${best} points`)).toBeInTheDocument()
    for (const v of ['x', '-3', '1.5']) { localStorage.setItem('astreinte.nuit.v1', v); expect(loadBest()).toBe(0) }
  })
  it('bac à sable : provoquer une panne, la régler, lire la cause', async () => {
    await user.click(screen.getByRole('button', { name: /^Bac à sable/ })); await user.click(screen.getByRole('button', { name: 'Zéro réplica' }))
    const app = useGame.getState().night!.open[0]!.app; await type(FAULTS.zero.fix(app)); wait(40)
    expect(screen.getByText(/est rétabli/)).toBeInTheDocument(); expect(screen.getByRole('region', { name: 'Pannes réglées' })).toHaveTextContent('réduit à 0')
  })
  it('« / » mène au terminal, sans gêner la saisie', async () => {
    go('observer'); const input = screen.getByRole('textbox', { name: 'Commande kubectl' }) as HTMLInputElement
    await user.keyboard('/'); expect(input).toHaveFocus(); expect(input.value).toBe(''); await user.keyboard('a/b'); expect(input.value).toBe('a/b')
  })
  it('les étoiles suivent le score', () => {
    act(() => useGame.setState({ scores: { observer: 90, exposer: 70, tempete: 40 } }))
    expect(screen.getAllByRole('img').map(e => e.getAttribute('aria-label'))).toEqual(['3 étoiles sur 3', '2 étoiles sur 3', '1 étoile sur 3'])
  })
})

describe('cluster réel', () => {
  const meta = (name: string, more = {}) => ({ name, labels: { app: 'boutique', 'pod-template-hash': 'h' }, ...more })
  const pod = (n: string, over = {}) => ({ kind: 'Pod', metadata: meta(n, { ownerReferences: [{ kind: 'ReplicaSet', name: 'boutique-h' }], ...over }), spec: { nodeName: 'n1', containers: [{ name: 'nginx', image: 'nginx' }] }, status: { phase: 'Running', conditions: [{ type: 'Ready', status: 'True' }], containerStatuses: [{ restartCount: 0, state: { running: {} } }] } })
  const state = (pods: object[], replicas = 3) => ({ items: [
    { kind: 'Node', metadata: { name: 'n1' }, status: { conditions: [{ type: 'Ready', status: 'True' }] } },
    { kind: 'Deployment', metadata: meta('boutique', { generation: 1 }), spec: { replicas, template: { spec: { containers: [{ name: 'nginx', image: 'nginx' }] } } }, status: { observedGeneration: 1, updatedReplicas: replicas } },
    { kind: 'ReplicaSet', metadata: meta('boutique-h', { ownerReferences: [{ kind: 'Deployment', name: 'boutique' }], annotations: { 'deployment.kubernetes.io/revision': '1' } }), spec: { replicas } }, ...pods] })
  const three = [pod('boutique-h-a'), pod('boutique-h-b'), pod('boutique-h-c')]
  const answer = (code: number, body: unknown) => ({ ok: code < 400, json: async () => body }) as Response
  const openReal = (token = '') => act(() => { location.hash = '#reel' + token; dispatchEvent(new HashChangeEvent('hashchange')) })
  beforeEach(() => sessionStorage.clear())

  it('sans pont, explique l’installation', () => { openReal(); expect(screen.getByRole('heading', { name: 'Joue sur ton propre cluster' })).toBeInTheDocument(); expect(screen.getByText(/--ssh etudiant@machine/)).toBeInTheDocument() })
  it('connecte, joue avec un état lu après la commande, puis nettoie', async () => {
    let now = state(three); const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (p: string, o: RequestInit) => {
      calls.push(p); expect((o.headers as Record<string, string>)['x-astreinte-jeton']).toBe('abc')
      if (p === '/api/cluster') return answer(200, { context: 'kind-x', ssh: 'u@h', nodes: 1 })
      if (p === '/api/etat') return answer(200, now)
      if (p === '/api/kubectl') { if (String(o.body).includes('delete')) now = state([pod('boutique-h-a', { deletionTimestamp: 'x' }), three[1]!, three[2]!]); return answer(200, { ok: true, out: 'fait' }) }
      return answer(200, { ok: true })
    }))
    try {
      openReal('=abc'); expect(location.hash).toBe('#reel')
      expect(await screen.findByText(/« kind-x »/)).toBeInTheDocument(); expect(screen.getByText(/Par SSH, sur u@h/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /L’état voulu en pratique/ }))
      const input = await screen.findByRole('textbox', { name: 'Commande kubectl' })
      await user.type(input, 'kubectl get pods{Enter}'); await user.click(await screen.findByRole('button', { name: 'Aussitôt' }))
      await user.type(input, 'kubectl delete pod boutique-h-a{Enter}'); expect(await screen.findByText(/Terminating/)).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Supprime un pod' })).toBeInTheDocument() // pas encore remplacé : l'étape n'est pas gagnée
      now = state([three[1]!, three[2]!, pod('boutique-h-d')]); expect(await screen.findByRole('heading', { name: 'Remonte la chaîne' }, { timeout: 4000 })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Niveaux' })); await user.click(await screen.findByRole('button', { name: /nettoyer/ }))
      expect(await screen.findByText(/est supprimé/)).toBeInTheDocument(); expect(calls.at(-1)).toBe('/api/nettoyer')
    } finally { vi.unstubAllGlobals() }
  })
  it('un pont arrêté ou un jeton périmé s’explique, et on peut réessayer', async () => {
    const f = vi.fn().mockRejectedValueOnce(new Error('réseau')).mockResolvedValueOnce(answer(401, { error: 'Jeton absent ou périmé.' })); vi.stubGlobal('fetch', f)
    try {
      openReal('=abc'); expect(await screen.findByText(/Le pont ne répond plus/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Réessayer' })); expect(await screen.findByText(/périmé/)).toBeInTheDocument()
    } finally { vi.unstubAllGlobals() }
  })
})

it('en anglais, aucun écran ne garde de français', async () => {
  const clean = () => { const x = document.body.cloneNode(true) as HTMLElement; x.querySelector('.lang')?.remove(); expect(x.innerHTML).not.toMatch(/[éèêàçùœ«»]| (le|la|les|des|est|pas|sur) /i) }
  await user.click(screen.getByRole('button', { name: 'English' })); expect(document.documentElement.lang).toBe('en'); clean()
  await user.click(screen.getByRole('button', { name: /^Night shift/ })); act(() => useGame.getState().turn(n => { for (let i = 0; i < 480; i++) n.tick() })); expect(screen.getByText('The cluster is down')).toBeInTheDocument(); clean()
  act(() => useGame.getState().watch(true)); act(() => useGame.getState().turn(n => { n.inject('zero') })); clean()
  act(() => useGame.getState().real()); clean()
  act(() => useGame.getState().open(LEVELS_EN[1]!)); solveAll(); clean(); act(() => useGame.getState().act(s => s.explain('x'))); clean()
  act(() => useGame.getState().menu()); await user.click(screen.getByRole('button', { name: 'Français' })); expect(screen.getByRole('button', { name: /^Garde de nuit/ })).toBeInTheDocument()
})

describe('focus et conseils', () => {
  it('ouvrir un niveau ou une garde place le focus sur le titre', async () => {
    await user.click(screen.getByRole('button', { name: /^1 ?Observer/ }))
    expect(screen.getByRole('heading', { name: 'Fais l’inventaire' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Niveaux' }))
    await user.click(screen.getByRole('button', { name: /Bac à sable/ }))
    expect(screen.getByRole('heading', { name: 'Cluster libre' })).toHaveFocus()
  })
  it('ne prend pas le focus à un joueur qui tape', async () => {
    go('observer')
    const input = screen.getByRole('textbox', { name: 'Commande kubectl' })
    await user.type(input, 'kubectl get pods{Enter}')
    expect(screen.getByRole('heading', { name: 'Quel service est en panne ?' })).toBeInTheDocument()
    expect(input).toHaveFocus()
  })
  it('affiche le conseil sous l’erreur', async () => {
    go('observer')
    await user.type(screen.getByRole('textbox', { name: 'Commande kubectl' }), 'kubectl logs panier{Enter}')
    expect(within(screen.getByRole('log')).getByText(/est un Deployment, pas un pod/)).toBeInTheDocument()
  })
  it('Tab complète, montre les choix une fois, puis quitte le terminal', async () => {
    go('observer')
    const input = screen.getByRole('textbox', { name: 'Commande kubectl' }) as HTMLInputElement
    await user.type(input, 'kubectl get de'); await user.tab()
    expect(input.value).toBe('kubectl get deployments '); expect(input).toHaveFocus()
    await user.tab(); expect(input).not.toHaveFocus()
    await user.clear(input); await user.type(input, 'kubectl logs bou'); await user.tab()
    expect(input.value).toMatch(/^kubectl logs boutique-/); expect(input).toHaveFocus()
    await user.tab(); expect(screen.getByText(/^Suites possibles : boutique-/)).toBeInTheDocument(); expect(input).toHaveFocus()
    await user.tab(); expect(input).not.toHaveFocus(); expect(screen.queryByText(/^Suites possibles/)).toBeNull()
  })
  it('Maj+Tab quitte toujours le terminal', async () => {
    go('observer')
    const input = screen.getByRole('textbox', { name: 'Commande kubectl' }) as HTMLInputElement
    await user.type(input, 'kubectl get de'); await user.tab({ shift: true })
    expect(input).not.toHaveFocus(); expect(input.value).toBe('kubectl get de')
  })
})
