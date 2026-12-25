// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LEVELS } from '../../src/game/level'
import { useGame } from '../../src/game/store'
import { followUpdates } from '../../src/maj'

const worker = (controller: unknown) => {
  const sw = Object.assign(new EventTarget(), { controller })
  Object.defineProperty(navigator, 'serviceWorker', { value: sw, configurable: true })
  return () => sw.dispatchEvent(new Event('controllerchange'))
}
beforeEach(() => { vi.useFakeTimers(); location.hash = ''; useGame.getState().menu() })
afterEach(() => { vi.useRealTimers(); useGame.getState().menu(); location.hash = ''; Reflect.deleteProperty(navigator, 'serviceWorker') })

it('au menu, la nouvelle version s’affiche aussitôt, une seule fois', () => {
  const reload = vi.fn(), update = worker({}); followUpdates(reload)
  expect(reload).not.toHaveBeenCalled(); update(); expect(reload).toHaveBeenCalledOnce()
  useGame.getState().menu(); vi.runAllTimers(); expect(reload).toHaveBeenCalledOnce()
})
it('pendant un niveau ou une visite, elle attend le retour au menu', () => {
  for (const start of [() => useGame.getState().open(LEVELS[0]!), () => useGame.getState().tour()]) {
    const reload = vi.fn(), update = worker({}); followUpdates(reload)
    start(); location.hash = '#x'; update(); vi.runAllTimers(); expect(reload).not.toHaveBeenCalled()
    useGame.getState().menu(); location.hash = ''; vi.runAllTimers(); expect(reload).toHaveBeenCalledOnce()
  }
})
it('un lien direct qui s’ouvre n’est pas interrompu', () => { const reload = vi.fn(), update = worker({}); location.hash = '#exposer'; followUpdates(reload); update(); expect(reload).not.toHaveBeenCalled() })
it('à la première visite, ou sans copie hors ligne, rien ne se recharge', () => {
  const reload = vi.fn(), update = worker(null); followUpdates(reload); update(); expect(reload).not.toHaveBeenCalled()
  Reflect.deleteProperty(navigator, 'serviceWorker'); expect(() => followUpdates(reload)).not.toThrow()
})
