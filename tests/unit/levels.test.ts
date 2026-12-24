import { describe, expect, it } from 'vitest'
import { LEVELS, parseLevel } from '../../src/game/level'
import { Session } from '../../src/game/session'
import { solve, solveStep } from '../solve'

describe('niveaux', () => {
  it('il y en a six, avec des identifiants uniques', () => {
    expect(LEVELS).toHaveLength(6)
    expect(new Set(LEVELS.map(l => l.id)).size).toBe(6)
  })

  it.each(LEVELS.map(l => [l.id, l] as const))('%s : la solution de référence donne 100', (_, l) => {
    const s = new Session(l)
    solve(s)
    expect(s.score).toBe(100)
  })

  it.each(LEVELS.map(l => [l.id, l] as const))('%s : attendre sans agir ne fait gagner aucune étape', (_, l) => {
    const s = new Session(l)
    while (!s.won) {
      const at = s.index
      for (let i = 0; i < 60; i++) s.tick()
      expect(s.index, `étape ${at + 1} franchie toute seule`).toBe(at)
      solveStep(s)
      expect(s.index).toBeGreaterThan(at)
    }
  })

  it.each(LEVELS.map(l => [l.id, l] as const))('%s : la solution marche aussi quand le joueur prend son temps', (_, l) => {
    const s = new Session(l)
    while (!s.won) { for (let i = 0; i < 200; i++) s.tick(); const at = s.index; solveStep(s); expect(s.index).toBeGreaterThan(at) }
  })

  it.each(LEVELS.map(l => [l.id, l] as const))('%s : le dernier indice de chaque étape ne coûte que des points', (_, l) => {
    const s = new Session(l)
    while (!s.won) { while (s.hintsLeft) s.hint(); solveStep(s) }
    expect(s.score).toBeGreaterThanOrEqual(0)
    expect(s.score).toBeLessThan(100)
  })

  it('un niveau mal écrit est refusé', () => {
    expect(() => parseLevel('id: x')).toThrow()
  })
})
