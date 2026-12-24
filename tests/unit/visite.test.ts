import { afterEach, describe, expect, it } from 'vitest'
import { Cluster } from '../../src/engine/cluster'
import { setLang } from '../../src/i18n'
import { many, Visit } from '../../src/game/visite'

const run = (v: Visit, n: number, each: () => void = () => {}) => { for (let i = 0; i < n; i++) { v.tick(); each() } }
const ready = (v: Visit, app: string) => v.cluster.deploymentPods(app).filter(p => p.ready).length
const rays = (v: Visit, app: string) => v.state().services.find(s => s.name === app)!.targets.length
afterEach(() => setLang('fr'))

describe('moteur : retour et arrivée d’un nœud, readiness probe', () => {
  const make = () => new Cluster({ nodes: [{ name: 'n1' }, { name: 'n2' }], images: { 'web:1': {} }, deployments: [{ name: 'web', image: 'web:1', replicas: 2 }], services: [{ name: 'web', selector: { app: 'web' } }] })
  const ticks = (c: Cluster, n: number) => { for (let i = 0; i < n; i++) c.tick() }
  it('un nœud revenu à temps garde ses pods', () => {
    const c = make(), names = c.pods.map(p => p.name)
    c.failNode('n2'); ticks(c, 3); expect(c.pods.filter(p => p.ready)).toHaveLength(1)
    c.restoreNode('n2'); ticks(c, 3)
    expect(c.pods.map(p => p.name)).toEqual(names); expect(c.settled('web')).toBe(true)
    expect(c.nodes[1]).toMatchObject({ ready: true, downSince: null }); expect(c.events.filter(e => e.reason === 'NodeReady')).toHaveLength(1)
  })
  it('un nœud revenu trop tard finit d’arrêter les siens, sans reprendre les remplaçants', () => {
    const c = make()
    c.failNode('n2'); ticks(c, 20); expect(c.pods.filter(p => p.deletingAt !== null)).toHaveLength(1)
    c.restoreNode('n2'); ticks(c, 5); expect(c.pods).toHaveLength(2); expect(c.pods.every(p => p.node === 'n1' && p.ready)).toBe(true)
  })
  it('rien ne change pour un nœud inconnu ou déjà là', () => {
    const c = make(), n = c.events.length
    c.restoreNode('n1'); c.restoreNode('x'); c.addNode('n1'); expect(c.events).toHaveLength(n); expect(c.nodes).toHaveLength(2)
  })
  it('un nœud ajouté reçoit les pods suivants', () => { const c = make(); c.addNode('n3'); c.deployments[0]!.replicas = 3; ticks(c, 8); expect(c.pods.at(-1)!.node).toBe('n3') })
  it('une probe en échec retire le pod des endpoints, sans l’arrêter', () => {
    const c = make(), p = c.pods[0]!, s = c.services[0]!
    c.setProbe(p, false); expect(c.endpoints(s)).toHaveLength(1); ticks(c, 10)
    expect(p).toMatchObject({ status: 'Running', ready: false, restarts: 0, deletingAt: null }); expect(c.events.filter(e => e.reason === 'Unhealthy')).toHaveLength(1)
    c.setProbe(p, true); ticks(c, 1); expect(c.endpoints(s)).toHaveLength(2)
  })
})

describe('visite', () => {
  it('commence avec sept pods prêts, trois Services servis et une place par CPU', () => {
    const s = new Visit().state()
    expect(s.nodes.map(n => [n.name, n.up, n.places])).toEqual([['node-1', true, 4], ['node-2', true, 4], ['node-3', true, 4]])
    expect(s.pods.map(p => p.tone + p.places)).toEqual(Array(7).fill('ok1')); expect(s.services.map(x => x.targets.length)).toEqual([3, 2, 2])
    expect(s.boards[0]).toEqual({ name: 'boutique', lines: ['voulus 3', 'prêts 3'], sets: [{ version: '1.0', text: '1.0 : 3 pods' }] })
  })
  it('un navire coulé : pods abandonnés, puis recréés ailleurs', () => {
    const v = new Visit(), lost = v.on('node-2').length
    v.sink('node-2'); expect(v.ran).toEqual([]); run(v, 1); expect(v.state().pods.filter(p => p.tone === 'end')).toHaveLength(lost)
    run(v, 6); expect(v.message).toMatch(/abandonne les pods de node-2/)
    run(v, 15); expect(v.message).toMatch(/est prêt sur node-[13]/); expect(['boutique', 'paiement', 'catalogue'].map(a => ready(v, a))).toEqual([3, 2, 2])
    v.refloat('node-2'); expect(v.message).toMatch(/revient vide/); run(v, 5); expect(v.on('node-2')).toHaveLength(0)
  })
  it('un navire renfloué à temps garde ses pods', () => { const v = new Visit(); v.sink('node-1'); run(v, 2); v.refloat('node-1'); expect(v.message).toMatch(/à temps/); run(v, 5); expect(v.cluster.pods).toHaveLength(7) })
  it('un gros pod attend malgré la place totale, puis embarque sur un nouveau navire', () => {
    const v = new Visit()
    v.big(); expect(v.ran).toEqual(['kubectl create deployment rapport --image=rapport:3.1', 'kubectl set resources deployment/rapport --requests=cpu=3']); expect(v.message).toMatch(/reste 5 au total/)
    run(v, 10); expect(v.waiting).toHaveLength(1); expect(v.cluster.replicaSets.filter(r => r.owner === 'rapport')).toHaveLength(1)
    v.grow(); run(v, 8); expect(v.waiting).toHaveLength(0); expect(v.state().pods.find(p => p.app === 'rapport')).toMatchObject({ node: 'node-4', tone: 'ok', places: 3 })
    v.noBig(); run(v, 6); expect(v.hasBig).toBe(false); expect(v.on('node-4')).toHaveLength(0)
    v.big(); expect(v.message).toMatch(/trois places libres/)
  })
  it('une mise à jour ne descend jamais sous le nombre voulu', () => {
    const v = new Visit(); let low = 9
    v.roll('boutique', '1.1'); expect(v.ran).toEqual(['kubectl set image deployment/boutique boutique=boutique:1.1'])
    run(v, 60, () => { low = Math.min(low, ready(v, 'boutique')) })
    expect(low).toBe(3); expect(v.message).toMatch(/entièrement en 1\.1/); expect(v.state().boards[0]!.sets.map(s => s.text)).toEqual(['1.0 : 0 pod', '1.1 : 3 pods'])
    v.undo('boutique'); run(v, 60); expect(v.message).toMatch(/entièrement en 1\.0/)
  })
  it('une image introuvable bloque la mise à jour sans couper le service', () => {
    const v = new Visit(); v.roll('paiement', '9.9'); run(v, 5)
    expect(v.message).toMatch(/image est introuvable/); run(v, 20)
    expect(rays(v, 'paiement')).toBe(2); expect(v.state().pods.filter(p => p.tone === 'bad')).toMatchObject([{ version: '9.9', status: 'ImagePullBackOff' }])
  })
  it('changer le nombre, supprimer un pod', () => {
    const v = new Visit(); v.scale('catalogue', 1); run(v, 8); expect(ready(v, 'catalogue')).toBe(3); v.scale('catalogue', -2); run(v, 8); expect(ready(v, 'catalogue')).toBe(1)
    const p = v.cluster.deploymentPods('boutique')[0]!; v.kill(p); expect(v.ran).toEqual([`kubectl delete pod ${p.name}`]); expect(rays(v, 'boutique')).toBe(2)
    run(v, 10); expect(rays(v, 'boutique')).toBe(3); expect(v.pod(p.name)).toBeUndefined()
  })
  it('étiquette cassée, puis pod pas prêt : les rayons suivent les vrais endpoints', () => {
    const v = new Visit(); v.relabel('boutique'); expect(v.misses('boutique')).toBe(true); expect(rays(v, 'boutique')).toBe(0); expect(ready(v, 'boutique')).toBe(3)
    v.relabel('boutique'); expect(rays(v, 'boutique')).toBe(3)
    const p = v.cluster.deploymentPods('boutique')[0]!; v.probe(p); run(v, 3); expect(rays(v, 'boutique')).toBe(2); expect(v.state().pods[0]).toMatchObject({ tone: 'bad', status: 'Pas prêt' })
    v.probe(p); run(v, 1); expect(rays(v, 'boutique')).toBe(3)
  })
  it('une commande refusée affiche l’erreur', () => { const v = new Visit(); v.big(); v.big(); expect(v.message).toMatch(/already exists/) })
  it('le pluriel suit la langue', () => { expect([0, 1, 2].map(n => many(n, 'pod'))).toEqual(['0 pod', '1 pod', '2 pods']); setLang('en'); expect([0, 1, 2].map(n => many(n, 'pod'))).toEqual(['0 pods', '1 pod', '2 pods']) })
})
