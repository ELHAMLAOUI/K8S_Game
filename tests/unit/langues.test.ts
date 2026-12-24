import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { check } from '../../pont/regles'
import { Cluster } from '../../src/engine/cluster'
import { run } from '../../src/engine/kubectl'
import { FAULTS, Night, type Fault } from '../../src/game/night'
import { levels, LEVELS, LEVELS_EN, missions, MISSIONS, MISSIONS_EN, type Level } from '../../src/game/level'
import { Session } from '../../src/game/session'
import { setLang, t } from '../../src/i18n'
import { solve } from '../solve'

const FRENCH = /[éèêàâîôûçùœ«»]| (le|la|les|des|une|est|pas|dans|sur) /i
const TEXT = new Set(['title', 'concept', 'intro', 'text', 'after', 'says', 'wrong', 'question', 'model', 'hints', 'options', 'logs', 'crashLogs'])
/** Chemins de tous les textes à traduire dans un niveau. */
function texts(x: unknown, path = '', on = false): string[] {
  if (typeof x === 'string') return on ? [path] : []
  return x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => texts(v, path + '/' + k, on || TEXT.has(k))) : []
}
const pairs: [string, string, Level, Level][] = [...LEVELS.map((l, i) => ['levels', l, LEVELS_EN[i]!] as const), ...MISSIONS.map((l, i) => ['levels-reels', l, MISSIONS_EN[i]!] as const)].map(([d, a, b]) => [a.id, d, a, b])
const file = (d: string, id: string, en = '') => { const i = (d === 'levels' ? LEVELS : MISSIONS).findIndex(l => l.id === id) + 1; return parse(readFileSync(`src/${d}/${en}${i}-${id.replace('reel-', '')}.yaml`, 'utf8')) as object }

describe('niveaux traduits', () => {
  it.each(pairs)('%s : aucun texte oublié, aucun texte en trop, aucun reste de français', (id, d, _, en) => {
    expect(texts(file(d, id, 'en/')).sort()).toEqual(texts(file(d, id)).sort())
    const { lab: _lab, ...rest } = en
    for (const p of texts(rest)) { const v = p.split('/').slice(1).reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], rest); expect(v, p).not.toMatch(FRENCH) }
  })
  it.each(pairs)('%s : même structure dans les deux langues', (_id, _d, fr, en) => {
    const bare = (l: Level) => JSON.stringify(l, (k, v: unknown) => TEXT.has(k) ? undefined : v)
    expect(bare(en)).toBe(bare(fr))
  })
  it.each(LEVELS_EN.map(l => [l.id, l] as const))('%s : la solution donne 100 en anglais, sans message français', (_, l) => {
    setLang('en'); const s = new Session(l); solve(s); s.explain('because')
    expect(s.score).toBe(100); expect(s.report()).not.toMatch(FRENCH); for (const e of s.log) expect(e.out).not.toMatch(FRENCH)
  })
})
describe('messages', () => {
  it('suivent la langue courante', () => {
    expect(levels()).toBe(LEVELS); expect(missions()).toBe(MISSIONS); expect(t('oui', 'yes')).toBe('oui')
    setLang('en'); expect(levels()).toBe(LEVELS_EN); expect(missions()).toBe(MISSIONS_EN); expect(t('oui', 'yes')).toBe('yes')
  })
  it('simulateur et pont répondent en anglais', () => {
    setLang('en'); const c = new Cluster({ nodes: [{ name: 'n' }], images: {}, deployments: [{ name: 'a', image: 'a:1' }] })
    for (const l of ['ls', 'kubectl', 'kubectl apply', 'kubectl get pods -w', 'kubectl get pods -o yaml', 'kubectl describe pod', 'kubectl create service x', 'kubectl scale rs/a --replicas=2', 'kubectl scale deploy/a --replicas=99', 'kubectl delete pods --all', 'kubectl delete node n', 'kubectl set x', 'kubectl set resources deploy/a', 'kubectl rollout x', 'kubectl describe events x', 'kubectl get pod/a node/n']) expect(run(c, l).out, l).not.toMatch(FRENCH)
    expect(run(c, 'ls').out).toMatch(/^\[game\]/)
    for (const l of ['ls', 'kubectl', 'kubectl exec x', 'kubectl get secrets', 'kubectl get pods -w', 'kubectl get pods -A', 'kubectl get pods -n x', 'kubectl get', 'kubectl logs node/x', 'kubectl get pods -o', 'kubectl get pods -o x', 'kubectl get pods --show-labels=x', 'x'.repeat(600)]) { const v = check(l); expect(v.ok).toBe(false); if (!v.ok) expect(v.why, l).not.toMatch(FRENCH) }
  })
  it('garde de nuit en anglais', () => {
    setLang('en')
    for (const f of Object.keys(FAULTS) as Fault[]) { const n = new Night(true, 1), i = n.inject(f)!; expect(n.message).not.toMatch(FRENCH); n.submit(FAULTS[f].fix(i.app)); for (let k = 0; k < 40; k++) n.tick(); expect(n.message).toContain('is back'); expect(n.message + FAULTS[f].title()).not.toMatch(FRENCH) }
  })
})
