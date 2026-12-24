import { describe, expect, it } from 'vitest'
import { Cluster, DELAY, hash } from '../../src/engine/cluster'
import type { ClusterSpec } from '../../src/engine/types'

export const spec = (o: Partial<ClusterSpec> = {}): ClusterSpec => ({
  seed: 7,
  nodes: [{ name: 'n1', cpu: 1000 }, { name: 'n2', cpu: 1000 }],
  images: { 'web:1': {}, 'web:2': {}, 'web:bad': { crash: true }, 'web:env': { needsEnv: 'KEY' } },
  deployments: [{ name: 'web', image: 'web:1', replicas: 3 }],
  services: [{ name: 'web', selector: { app: 'web' } }],
  ...o,
})
const ticks = (c: Cluster, n: number, each?: () => void) => { for (let i = 0; i < n; i++) { c.tick(); each?.() } }
const web = (c: Cluster) => c.deployments.find(d => d.name === 'web')!

describe('réconciliation', () => {
  it('après le démarrage, le réel correspond au voulu', () => {
    const c = new Cluster(spec())
    expect(c.settled('web')).toBe(true)
    expect(c.pods).toHaveLength(3)
    expect(c.settled('absent')).toBe(false)
  })
  it('un pod supprimé est remplacé par un autre, sans dépasser le nombre voulu', () => {
    const c = new Cluster(spec()), victim = c.pods[0]!
    c.deletePod(victim)
    c.tick()
    expect(c.active(victim.owner)).toHaveLength(3)
    expect(c.pods).toContain(victim)
    ticks(c, 15, () => expect(c.active(victim.owner)).toHaveLength(3))
    expect(c.pods).not.toContain(victim)
    expect(c.settled('web')).toBe(true)
  })
  it('un pod en arrêt reste visible pendant le délai de grâce', () => {
    const c = new Cluster(spec()), p = c.pods[0]!
    c.deletePod(p)
    const at = c.time
    while (c.pods.includes(p)) c.tick()
    expect(c.time - at).toBe(DELAY.grace)
  })
  it('supprimer deux fois le même pod ne prolonge pas son arrêt', () => {
    const c = new Cluster(spec()), p = c.pods[0]!
    c.deletePod(p); c.tick(); const at = p.deletingAt; c.deletePod(p)
    expect(p.deletingAt).toBe(at)
  })
  it('réduire retire d’abord les pods non prêts, puis les plus récents', () => {
    const c = new Cluster(spec())
    const old = c.pods.map(p => p.name)
    web(c).replicas = 5; ticks(c, 3)
    web(c).replicas = 3; ticks(c, 10)
    expect(c.pods.map(p => p.name).sort()).toEqual(old.sort())
  })
  it('zéro réplica arrête tout, puis le Deployment repart', () => {
    const c = new Cluster(spec())
    web(c).replicas = 0; ticks(c, 10)
    expect(c.pods).toHaveLength(0)
    web(c).replicas = 2; ticks(c, 10)
    expect(c.settled('web')).toBe(true)
  })
  it('un ReplicaSet supprimé est recréé par le Deployment', () => {
    const c = new Cluster(spec())
    c.deleteReplicaSet(c.replicaSets[0]!.name)
    ticks(c, 15)
    expect(c.replicaSets).toHaveLength(1)
    expect(c.settled('web')).toBe(true)
  })
  it('supprimer le Deployment supprime ses ReplicaSets et ses pods', () => {
    const c = new Cluster(spec())
    c.deleteDeployment('web'); ticks(c, 10)
    expect([c.replicaSets, c.pods]).toEqual([[], []])
  })
})

describe('rolling update', () => {
  it('remplace tous les pods sans jamais descendre sous 3 prêts ni dépasser 4 actifs', () => {
    const c = new Cluster(spec())
    c.patchTemplate(web(c), { image: 'web:2' })
    ticks(c, 60, () => {
      expect(c.pods.filter(p => p.ready).length).toBeGreaterThanOrEqual(3)
      expect(c.pods.filter(p => p.deletingAt === null).length).toBeLessThanOrEqual(4)
    })
    expect(c.pods.every(p => p.template.image === 'web:2')).toBe(true)
    expect(c.settled('web')).toBe(true)
    expect(c.setsOf('web').map(r => [r.revision, r.replicas])).toEqual([[1, 0], [2, 3]])
  })
  it('s’arrête quand la nouvelle version n’est jamais prête', () => {
    const c = new Cluster(spec())
    c.patchTemplate(web(c), { image: 'web:bad' })
    ticks(c, 100, () => expect(c.pods.filter(p => p.ready)).toHaveLength(3))
    expect(c.setsOf('web').map(r => r.replicas)).toEqual([3, 1])
    expect(c.settled('web')).toBe(false)
  })
  it('revenir au modèle précédent réutilise l’ancien ReplicaSet avec une nouvelle révision', () => {
    const c = new Cluster(spec()), first = web(c).template, rs = c.replicaSets[0]!.name
    c.patchTemplate(web(c), { image: 'web:2' }); ticks(c, 60)
    web(c).template = first; ticks(c, 60)
    expect(c.replicaSets).toHaveLength(2)
    expect(c.currentSet(web(c))).toMatchObject({ name: rs, revision: 3, replicas: 3 })
  })
  it('une version cassée est d’abord nettoyée quand on corrige vers l’avant', () => {
    const c = new Cluster(spec())
    c.patchTemplate(web(c), { image: 'web:bad' }); ticks(c, 20)
    c.patchTemplate(web(c), { image: 'web:2' })
    ticks(c, 80, () => expect(c.pods.filter(p => p.ready).length).toBeGreaterThanOrEqual(3))
    expect(c.settled('web')).toBe(true)
  })
  it('l’empreinte dépend du contenu, pas de l’ordre des variables', () => {
    const t = { container: 'a', image: 'a:1', cpu: 1 }
    expect(hash({ ...t, env: { A: '1', B: '2' } })).toBe(hash({ ...t, env: { B: '2', A: '1' } }))
    expect(hash({ ...t, env: {} })).not.toBe(hash({ ...t, env: { A: '1' } }))
    expect(hash({ ...t, env: {} })).toMatch(/^[a-z0-9]{5}$/)
  })
})

describe('kubelet', () => {
  const states = (image: string, n: number, env?: Record<string, string>) => {
    const c = new Cluster(spec({ warmup: 0, deployments: [{ name: 'web', image, env }] })), seen: string[] = []
    ticks(c, n, () => { const s = c.statusOf(c.pods[0]!) + (c.pods[0]!.ready ? '+' : ''); if (seen.at(-1) !== s) seen.push(s) })
    return { c, seen }
  }
  it('image saine : Pending, ContainerCreating, Running, prêt', () => {
    expect(states('web:1', 20).seen).toEqual(['Pending', 'ContainerCreating', 'Running', 'Running+'])
  })
  it('image inconnue : ErrImagePull puis ImagePullBackOff', () => {
    expect(states('nope:1', 40).seen).toEqual(['Pending', 'ContainerCreating', 'ErrImagePull', 'ImagePullBackOff'])
  })
  it('image qui plante : boucle de redémarrages de plus en plus espacés, jamais prête', () => {
    const { c, seen } = states('web:bad', 80)
    expect(seen.slice(2, 8)).toEqual(['Running', 'Error', 'CrashLoopBackOff', 'Running', 'Error', 'CrashLoopBackOff'])
    expect(seen.some(s => s.endsWith('+'))).toBe(false)
    expect(c.pods[0]!.restarts).toBeGreaterThan(2)
  })
  it('variable requise : plante sans elle, démarre avec elle', () => {
    expect(states('web:env', 20).seen).toContain('CrashLoopBackOff')
    expect(states('web:env', 20, { KEY: 'x' }).seen).toContain('Running+')
  })
})

describe('scheduler et nœuds', () => {
  it('répartit les pods entre les nœuds', () => {
    const c = new Cluster(spec({ deployments: [{ name: 'web', image: 'web:1', replicas: 4 }] }))
    expect(c.nodes.map(n => c.pods.filter(p => p.node === n.name).length)).toEqual([2, 2])
  })
  it('laisse en attente un pod trop gros et dit pourquoi', () => {
    const c = new Cluster(spec({ deployments: [{ name: 'web', image: 'web:1', cpu: 1001 }] }))
    expect(c.pods[0]).toMatchObject({ status: 'Pending', node: null })
    expect(c.events.find(e => e.reason === 'FailedScheduling')!.message).toBe('0/2 nodes are available: 2 Insufficient cpu.')
  })
  it('accepte un pod qui remplit exactement un nœud', () => {
    expect(new Cluster(spec({ deployments: [{ name: 'web', image: 'web:1', cpu: 1000 }] })).settled('web')).toBe(true)
  })
  it('n’utilise pas un nœud fermé', () => {
    const c = new Cluster(spec({ nodes: [{ name: 'n1' }, { name: 'n2', unschedulable: true }] }))
    expect(new Set(c.pods.map(p => p.node))).toEqual(new Set(['n1']))
  })
  it('panne de nœud : pods non prêts, puis évincés, puis remplacés ailleurs', () => {
    const c = new Cluster(spec({ deployments: [{ name: 'web', image: 'web:1', replicas: 4 }] }))
    const lost = c.pods.filter(p => p.node === 'n2')
    c.failNode('n2'); c.failNode('n2'); c.failNode('absent')
    expect(c.events.filter(e => e.reason === 'NodeNotReady')).toHaveLength(1)
    c.tick()
    expect(lost.every(p => !p.ready && p.deletingAt === null)).toBe(true)
    ticks(c, 30)
    expect(lost.every(p => c.statusOf(p) === 'Terminating' && c.pods.includes(p))).toBe(true)
    expect(c.pods.filter(p => p.ready && p.node === 'n1')).toHaveLength(4)
    expect(c.settled('web')).toBe(true)
  })
})

describe('service et trafic', () => {
  it('un Service ne garde que les pods prêts dont les labels correspondent', () => {
    const c = new Cluster(spec()), s = c.services[0]!
    expect(c.endpoints(s)).toHaveLength(3)
    c.deletePod(c.pods[0]!)
    expect(c.endpoints(s)).toHaveLength(2)
    s.selector = { app: 'autre' }
    expect(c.endpoints(s)).toHaveLength(0)
  })
  it('la satisfaction suit la capacité, par paliers de 8 points au plus', () => {
    const c = new Cluster(spec({ traffic: { service: 'web', rps: 600, perPod: 100 } }))
    expect(c.satisfaction).toBe(50)
    web(c).replicas = 6
    let last = c.satisfaction
    ticks(c, 30, () => { expect(Math.abs(c.satisfaction - last)).toBeLessThanOrEqual(8); last = c.satisfaction })
    expect(c.satisfaction).toBe(100)
  })
  it('sans Service, la satisfaction tombe à zéro', () => {
    expect(new Cluster(spec({ services: [], traffic: { service: 'web', rps: 1, perPod: 1 } })).satisfaction).toBe(0)
  })
})

it('le journal d’événements reste borné', () => {
  const c = new Cluster(spec({ deployments: [{ name: 'web', image: 'web:bad', replicas: 8 }] }))
  ticks(c, 3000)
  expect(c.events.length).toBeLessThanOrEqual(400)
})

describe('isolement entre applications', () => {
  const two = () => new Cluster(spec({ deployments: [{ name: 'web', image: 'web:1', replicas: 2 }, { name: 'api', image: 'web:2', replicas: 2 }] }))
  it('supprimer un Deployment ou un ReplicaSet ne touche pas l’autre application', () => {
    const c = two(), api = c.pods.filter(p => p.app === 'api')
    c.deleteReplicaSet(c.setsOf('web')[0]!.name); c.deleteDeployment('web'); ticks(c, 10)
    expect(c.pods).toEqual(api); expect(c.settled('api')).toBe(true); expect(c.deployments.map(d => d.name)).toEqual(['api'])
  })
  it('un selector exige tous ses labels', () => {
    const c = two(), h = c.pods[0]!.hash
    expect(c.endpoints({ ...c.services[0]!, selector: { app: 'web', 'pod-template-hash': h } })).toHaveLength(2)
    expect(c.endpoints({ ...c.services[0]!, selector: { app: 'web', 'pod-template-hash': 'zzz' } })).toHaveLength(0)
  })
})

it('la vue décrit fidèlement le cluster', () => {
  const c = new Cluster(spec({ traffic: { service: 'web', rps: 300, perPod: 100 } })), p = c.pods[0]!
  expect(c.view()).toMatchObject({
    nodes: [{ name: 'n1', ready: true, unschedulable: false }, { name: 'n2', ready: true, unschedulable: false }], services: [{ name: 'web', endpoints: 3 }], satisfaction: 100,
    deployments: [{ name: 'web', desired: 3, ready: 3, sets: [{ rev: 1, image: 'web:1', desired: 3 }] }],
  })
  expect(c.view().pods[0]).toEqual({ name: p.name, app: 'web', node: p.node, status: 'Running', ready: true, rev: 1 })
  c.patchTemplate(web(c), { image: 'web:2' }); ticks(c, 2)
  expect(c.view().deployments[0]!.sets).toEqual([{ rev: 1, image: 'web:1', desired: 3 }, { rev: 2, image: 'web:2', desired: 1 }])
  ticks(c, 60)
  expect(c.view().deployments[0]!.sets).toEqual([{ rev: 2, image: 'web:2', desired: 3 }])
  expect(new Cluster(spec()).view().satisfaction).toBeNull()
})

describe('durées', () => {
  const timeline = (image: string, n: number) => { const c = new Cluster(spec({ warmup: 0, deployments: [{ name: 'web', image }] })), at: Record<string, number> = {}; ticks(c, n, () => { const p = c.pods[0]!; at[p.status + p.restarts + (p.ready ? '+' : '')] ??= c.time }); return at }
  it('pod sain', () => expect(timeline('web:1', 12)).toEqual({ Pending0: 1, ContainerCreating0: 2, Running0: 4, 'Running0+': 6 }))
  it('image introuvable', () => expect(timeline('x', 12)).toEqual({ Pending0: 1, ContainerCreating0: 2, ErrImagePull0: 4, ImagePullBackOff0: 6 }))
  it('redémarrages espacés de 4, 8 puis 12 secondes au plus', () => {
    const t = timeline('web:bad', 80)
    expect([0, 1, 2, 3].map(n => t[`Running${n + 1}`]! - t[`CrashLoopBackOff${n}`]!)).toEqual([4, 8, 12, 12])
    expect([t.Error0! - t.Running0!, t.CrashLoopBackOff0! - t.Error0!]).toEqual([2, 2])
  })
  it('éviction six secondes après la panne', () => { const c = new Cluster(spec()), p = c.pods.find(p => p.node === 'n2')!, t = c.time; c.failNode('n2'); while (p.deletingAt === null) c.tick(); expect(p.deletingAt - t).toBe(6); c.tick(); expect(p.deletingAt - t).toBe(6) })
})

describe('événements', () => {
  const reasons = (c: Cluster) => c.events.map(e => `${e.type} ${e.reason} ${e.message}`)
  it('une mise à jour raconte montées et descentes', () => {
    const c = new Cluster(spec()); const old = c.replicaSets[0]!.name
    c.patchTemplate(web(c), { image: 'web:2' }); ticks(c, 60)
    expect(reasons(c)).toContain(`Normal ScalingReplicaSet Scaled down replica set ${old} from 3 to 2`)
    expect(reasons(c).some(r => /Scaled up replica set web-\w+ from 0 to 1/.test(r))).toBe(true)
    expect(c.events.filter(e => e.reason === 'SuccessfulDelete')).toHaveLength(3)
    expect(new Set(c.events.map(e => e.id)).size).toBe(c.events.length)
  })
  it('chaque panne laisse sa trace', () => {
    expect(reasons(new Cluster(spec({ deployments: [{ name: 'web', image: 'nope' }] })))).toContain('Warning BackOff Back-off pulling image "nope"')
    expect(reasons(new Cluster(spec({ deployments: [{ name: 'web', image: 'web:bad' }] })))).toContain('Warning BackOff Back-off restarting failed container web')
    const c = new Cluster(spec()); c.failNode('n1'); ticks(c, 10); expect(c.events.some(e => e.reason === 'TaintManagerEviction')).toBe(true)
  })
  it('le scheduler détaille chaque nœud, et répète son message toutes les 10 secondes', () => {
    const c = new Cluster(spec({ nodes: [{ name: 'a', cpu: 100 }, { name: 'b', unschedulable: true }, { name: 'c', cpu: 100 }], deployments: [{ name: 'web', image: 'web:1', cpu: 500 }, { name: 'api', image: 'web:1', cpu: 500 }], warmup: 5 }))
    c.failNode('c'); ticks(c, 30)
    const mine = c.events.filter(e => e.reason === 'FailedScheduling' && e.object === `pod/${c.pods[0]!.name}`)
    expect(mine.map(e => e.t - mine[0]!.t)).toEqual([0, 10, 20, 30])
    expect(mine.at(-1)!.message).toBe('0/3 nodes are available: 1 Insufficient cpu, 1 node(s) were unschedulable, 1 node(s) had untolerated taint {node.kubernetes.io/unreachable: }.')
    expect(c.events.some(e => e.reason === 'FailedScheduling' && e.object === `pod/${c.pods[1]!.name}`)).toBe(true)
  })
})
it('à 4 réplicas, une mise à jour peut descendre à 3 et monter à 5', () => {
  const c = new Cluster(spec({ deployments: [{ name: 'web', image: 'web:1', replicas: 4 }] })); let low = 9, high = 0
  c.patchTemplate(web(c), { image: 'web:2' }); ticks(c, 80, () => { low = Math.min(low, c.pods.filter(p => p.ready).length); high = Math.max(high, c.pods.filter(p => p.deletingAt === null).length) })
  expect([low, high]).toEqual([3, 5]); expect(c.settled('web')).toBe(true)
})
