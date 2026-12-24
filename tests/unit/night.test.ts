import { describe, expect, it } from 'vitest'
import { APPS, FAULTS, Night, NIGHT, type Fault } from '../../src/game/night'

const KINDS = Object.keys(FAULTS) as Fault[]
const wait = (n: Night, t: number) => { for (let i = 0; i < t; i++) n.tick() }
/** Joueur qui applique la bonne réparation un certain temps après chaque alerte. */
function play(seed: number, delay: number) {
  const n = new Night(false, seed), done = new Set<number>()
  while (!n.over) { n.tick(); for (const i of n.open) if (!done.has(i.id) && n.time - i.at >= delay) { done.add(i.id); n.submit(FAULTS[i.fault].fix(i.app)) } }
  return n
}

describe('pannes', () => {
  it('au départ, tout est en service', () => { for (const seed of [0, 1, 2, 99]) expect(new Night(true, seed).down).toEqual([]) })
  it.each(KINDS)('%s : ne se répare pas seule, puis la réparation affichée la règle', f => {
    for (const seed of [1, 2, 3, 4]) {
      const n = new Night(true, seed), i = n.inject(f)!
      expect(n.down).toEqual([i.app])
      expect(n.message).not.toContain(FAULTS[f].cause())
      wait(n, 80); expect(n.down).toEqual([i.app])
      n.submit(FAULTS[f].fix(i.app)); expect(n.log.at(-1)).toMatchObject({ ok: true })
      wait(n, 40); expect(n.down).toEqual([]); expect(i.solved).toBeGreaterThan(80); expect(n.message).toContain(FAULTS[f].cause())
    }
  })
  it('toutes les pannes à la suite restent réparables', () => {
    const n = new Night(true, 7)
    for (const f of [...KINDS, ...KINDS]) { const i = n.inject(f)!; n.submit(FAULTS[f].fix(i.app)); wait(n, 40); expect(n.down, f).toEqual([]) }
    expect(n.solved).toBe(12)
  })
  it('sans service sain, aucune panne ne s’ajoute', () => {
    const n = new Night(true, 1)
    for (const a of Object.keys(APPS)) n.submit(`kubectl delete deployment ${a}`)
    expect(n.down).toHaveLength(3); expect(n.inject('zero')).toBeNull(); expect(n.incidents).toEqual([])
  })
})

describe('garde', () => {
  it('sans rien faire, le cluster tombe avant le matin', () => {
    for (const seed of [1, 2, 3, 4, 5]) { const n = play(seed, 9999); expect(n.won).toBe(false); expect(n.health).toBe(0); expect(n.time).toBeLessThan(NIGHT.length); expect(n.points).toBe(0) }
  })
  it('un joueur soigneux tient toujours, avec au moins huit pannes', () => {
    for (let seed = 0; seed < 40; seed++) { const n = play(seed, 25); expect(n.won, `graine ${seed}`).toBe(true); expect(n.incidents.length).toBeGreaterThanOrEqual(8); expect(n.points).toBeGreaterThan(80) }
  })
  it('les pannes se rapprochent et ne se répètent pas de suite', () => {
    const at = play(3, 5).incidents
    expect(at[1]!.at - at[0]!.at).toBeGreaterThan(at.at(-1)!.at - at.at(-2)!.at)
    at.forEach((x, i) => { if (i) expect(x.fault).not.toBe(at[i - 1]!.fault) })
  })
  it('l’heure passe minuit, la pause et la fin figent tout', () => {
    const n = new Night(false, 1)
    expect(n.clock()).toBe('22:00'); expect(n.clock(125)).toBe('00:05'); expect(n.clock(480)).toBe('06:00')
    n.paused = true; wait(n, 50); n.submit('kubectl get pods'); expect(n.time).toBe(0); expect(n.log).toEqual([])
    const end = play(1, 9999), t = end.time; wait(end, 5); end.submit('kubectl get pods'); expect(end.time).toBe(t); expect(end.inject('zero')).toBeNull()
  })
  it('le bac à sable n’a ni panne imposée ni fin', () => { const n = new Night(true, 1); wait(n, 900); expect(n.incidents).toEqual([]); expect(n.over).toBe(false); expect(n.health).toBe(100) })
  it('garde les 40 dernières commandes', () => { const n = new Night(true, 1); for (let i = 0; i < 45; i++) n.submit('kubectl get pods'); n.submit('  '); expect(n.log).toHaveLength(40); expect(new Set(n.log.map(l => l.id)).size).toBe(40) })
})
