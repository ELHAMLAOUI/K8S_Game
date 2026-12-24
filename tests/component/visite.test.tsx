// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLang } from '../../src/i18n'
import type { Target } from '../../src/ui/port3d'
import { TICK_MS, useGame } from '../../src/game/store'
import { App } from '../../src/ui/App'

// jsdom n'a pas de WebGL : la scène est remplacée par un témoin, qui permet aussi de simuler un toucher.
const scene = vi.hoisted(() => ({ fail: false, touch: (_: unknown) => {}, port: { update: vi.fn(), look: vi.fn(), zoom: vi.fn(), dispose: vi.fn() } }))
vi.mock('../../src/ui/port3d', () => ({ createPort: async (_: unknown, pick: (s: unknown) => void) => { if (scene.fail) throw new Error('WebGL'); scene.touch = pick; return scene.port } }))

const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))
const title = () => screen.getByRole('heading', { level: 2 }).textContent!.replace('\u00a0', ' ')
const open = async () => { const r = render(<App />); await act(async () => useGame.getState().tour()); return r }
const pass = (n: number) => act(() => vi.advanceTimersByTimeAsync(TICK_MS * n))
beforeEach(() => { scene.fail = false; vi.clearAllMocks(); setLang('fr'); window.scrollTo = vi.fn() as never })
afterEach(() => { cleanup(); vi.useRealTimers(); useGame.getState().menu(); location.hash = '' })

describe('visite 3D', () => {
  it('s’ouvre du menu et par son adresse, et libère la scène en partant', async () => {
    render(<App />); await click(/^Visite 3D du port/); expect(title()).toBe('Le port est le cluster'); expect(location.hash).toBe('#visite')
    await waitFor(() => expect(scene.port.update).toHaveBeenCalled())
    await click('Zoomer'); await click('Dézoomer'); expect(scene.port.zoom.mock.calls).toEqual([[.8], [1.25]])
    await click('Niveaux'); expect(scene.port.dispose).toHaveBeenCalledOnce(); cleanup()
    location.hash = '#visite'; render(<App />); expect(title()).toBe('Le port est le cluster')
  })
  it('la visite guidée passe par douze arrêts, dans les deux langues, puis revient au départ', async () => {
    for (const lang of ['fr', 'en'] as const) {
      setLang(lang); const { container } = await open(), seen = new Set<string>()
      for (let i = 0; i < 12; i++) {
        const text = container.querySelector('.guide3d')!.textContent!
        expect(text).not.toMatch(/undefined|NaN|\[object/); if (lang === 'en') expect(text).not.toMatch(/[éèêàçùœ«»]/i)
        seen.add(container.querySelector('.tour span')!.textContent!)
        await userEvent.click(container.querySelector<HTMLElement>('.tour .main')!)
      }
      expect(seen.size).toBe(12); expect([...seen].every(s => /^(Arrêt|Stop) /.test(s))).toBe(true); expect(title()).toMatch(/^(Le port est|The port is)/)
      await userEvent.click(container.querySelector<HTMLElement>('.tour .main')!); await click(/^(Arrêt précédent|Previous stop)$/); expect(title()).toMatch(/^(Le port est|The port is)/)
      cleanup()
    }
  })
  it('toucher un objet de la scène l’ouvre, change de vue s’il le faut, et le fil ramène au cluster', async () => {
    await open()
    const touch = (s: Target) => act(async () => scene.touch(s))
    await touch({ t: 'node', name: 'node-3' }); expect(title()).toBe('node-3 est un nœud'); expect(screen.getByText('Visite libre')).toBeInTheDocument()
    await touch({ t: 'svc', name: 'catalogue' }); expect(title()).toBe('Service catalogue : 2 rayons'); expect(screen.getByRole('button', { name: 'Réseau' })).toHaveAttribute('aria-pressed', 'true')
    expect(scene.port.look).toHaveBeenLastCalledWith('net', { t: 'svc', name: 'catalogue' })
    await userEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Cluster' })); expect(title()).toBe('Un phare est un Service')
  })
  it('coule un navire, l’explique, puis le renfloue', async () => {
    await open(); await click('Couler node-2'); await click('node-2')
    expect(screen.getByText(/NotReady/)).toBeInTheDocument(); await click('Renflouer ce navire'); expect(screen.getByRole('status')).toHaveTextContent('revient à temps')
  })
  it('montre les commandes réellement lancées, et l’attente du gros pod', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); await open()
    await click('Demander un gros pod'); expect(screen.getByText('kubectl set resources deployment/rapport --requests=cpu=3')).toBeInTheDocument()
    await pass(3); expect(title()).toBe('Sur le quai : 1 pod Pending'); await click(/^rapport-/); expect(screen.getByText(/Il est Pending/)).toBeInTheDocument()
    await click('Quai'); await click('Annuler le gros pod'); await pass(4); expect(title()).toBe('Le quai est vide')
  })
  it('réseau : pod en panne, étiquette cassée, pod supprimé', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); await open(); await click('Réseau'); await click('boutique'); expect(title()).toBe('Service boutique : 3 rayons')
    await click('Mettre un pod en panne'); expect(title()).toBe('Service boutique : 2 rayons'); await click('Réparer le pod en panne'); await pass(2)
    await click('Casser l’étiquette'); expect(title()).toBe('Service boutique : aucun rayon'); expect(screen.getByText('kubectl set selector service boutique app=boutiqu')).toBeInTheDocument(); await click('Corriger l’étiquette')
    await click(screen.getAllByRole('button', { name: /^boutique-/ })[0]!.textContent!); await click('Mettre ce pod en panne'); expect(screen.getByText(/0\/1 prêt/)).toBeInTheDocument(); await click('Réparer ce pod')
    await click('Supprimer ce pod'); expect(screen.getByText(/Il s’arrête\./)).toBeInTheDocument()
    await pass(5); expect(title()).toBe('Un phare est un Service') // le pod a disparu
  })
  it('déploiement : mise à jour bloquée, retour arrière, ReplicaSet', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); await open(); await click('Déploiement'); await click('paiement')
    await click('Passer en 9.9 (cassée)'); await pass(8); expect(title()).toBe('Deployment paiement : 2 sur 2 prêts'); expect(screen.getByText(/mise à jour est bloquée/)).toBeInTheDocument()
    await click('9.9 : 1 pod'); expect(title()).toBe('ReplicaSet 9.9 : 1 pod'); await click(/^paiement-/); expect(screen.getByText(/télécharger son image/)).toBeInTheDocument()
    await click('Son ReplicaSet'); await click('Deployment paiement'); await click('Revenir en arrière'); expect(screen.getByText('kubectl rollout undo deployment/paiement')).toBeInTheDocument()
    await pass(12); await click('Un pod de plus'); await pass(6); expect(title()).toBe('Deployment paiement : 3 sur 3 prêts'); await click('Un pod de moins')
    await click('Passer en 1.1'); await pass(5); expect(screen.getByText(/Mise à jour en cours/)).toBeInTheDocument()
    await click('Recommencer'); expect(title()).toBe('Le port est le cluster'); await click('Déploiement'); await click('paiement'); expect(title()).toBe('Deployment paiement : 2 sur 2 prêts')
  })
  it('sans WebGL, le dit et reste utilisable', async () => {
    scene.fail = true; await open(); expect(await screen.findByText(/ne peut pas s’afficher/)).toBeInTheDocument()
    await click('La tour de contrôle'); await click('Couler node-2'); expect(screen.getByRole('status')).toHaveTextContent('node-2 ne répond plus')
  })
})
