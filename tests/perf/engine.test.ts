import { expect, it } from 'vitest'
import { LEVELS } from '../../src/game/level'
import { Session } from '../../src/game/session'
import { solve } from '../solve'

it('un tick coûte bien moins que l’intervalle de 700 ms', () => {
  const s = new Session(LEVELS.at(-1)!)
  const t = performance.now()
  for (let i = 0; i < 20_000; i++) s.tick()
  const ms = (performance.now() - t) / 20_000
  console.log(`tick : ${ms.toFixed(4)} ms`)
  expect(ms).toBeLessThan(2)
})
it('deux heures de jeu ne font pas grossir la mémoire', () => {
  const s = new Session(LEVELS.find(l => l.id === 'diagnostiquer')!)
  for (let i = 0; i < 11_000; i++) s.tick()
  expect(s.cluster.events.length).toBeLessThanOrEqual(400); expect(s.cluster.pods.length).toBeLessThan(10); expect(s.frames.length).toBeLessThanOrEqual(92)
})
it('les six niveaux se résolvent en moins d’une seconde de calcul', () => {
  const t = performance.now(); for (const l of LEVELS) solve(new Session(l)); expect(performance.now() - t).toBeLessThan(1000)
})
