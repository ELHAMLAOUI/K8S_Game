import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Cluster } from '../../src/engine/cluster'
import { run } from '../../src/engine/kubectl'
import { LEVELS } from '../../src/game/level'
import { Session } from '../../src/game/session'
import { solveStep } from '../solve'

const make = (seed: number) => new Cluster({
  seed, nodes: [{ name: 'n1' }, { name: 'n2' }, { name: 'n3' }], images: { 'web:1': {}, 'web:2': {}, 'web:bad': { crash: true } },
  deployments: [{ name: 'web', image: 'web:1', replicas: 3 }], services: [{ name: 'web', selector: { app: 'web' } }],
})
/** Commandes plausibles, avec un nom de pod pris dans l'état courant. */
const command = fc.oneof(
  fc.nat(8).map(n => `scale deploy/web --replicas=${n}`), fc.nat(9).map(n => `delete pod #${n}`), fc.constantFrom('1', '2', 'bad', 'absente').map(v => `set image deploy/web web=web:${v}`),
  fc.constantFrom('rollout undo deploy/web', 'rollout restart deploy/web', 'delete rs @', 'cordon n1', 'uncordon n1', 'cordon n2', 'uncordon n2', 'get pods', 'get all', 'describe pod web'),
  fc.nat(12).map(n => `wait ${n}`),
)
const play = (c: Cluster, s: string, each?: () => void) => {
  if (s.startsWith('wait')) { for (let i = 0; i < Number(s.slice(5)); i++) { c.tick(); each?.() } return }
  run(c, 'kubectl ' + s.replace(/#(\d+)/, (_, n) => c.pods[Number(n)]?.name ?? 'rien').replace('@', c.replicaSets[0]?.name ?? 'rien'))
  each?.()
}

describe('propriétés du moteur', () => {
  it('quoi que fasse le joueur, l’état finit par rejoindre le voulu', async () => {
    await fc.assert(fc.property(fc.integer(), fc.array(command, { maxLength: 40 }), (seed, cmds) => {
      const c = make(seed)
      cmds.forEach(s => play(c, s))
      for (const s of ['uncordon n1', 'uncordon n2', 'set image deploy/web web=web:2', 'scale deploy/web --replicas=4']) play(c, s)
      for (let i = 0; i < 150; i++) c.tick()
      expect(c.settled('web')).toBe(true)
    }), { numRuns: 400 })
  })
  it('à chaque instant : noms uniques, pods prêts en marche, nœuds jamais surchargés', async () => {
    await fc.assert(fc.property(fc.integer(), fc.array(command, { maxLength: 40 }), (seed, cmds) => {
      const c = make(seed)
      cmds.forEach(s => play(c, s, () => {
        expect(new Set(c.pods.map(p => p.name)).size).toBe(c.pods.length)
        for (const p of c.pods) if (p.ready) expect([p.status, p.deletingAt, typeof p.node]).toEqual(['Running', null, 'string'])
        for (const n of c.nodes) expect(c.pods.filter(p => p.node === n.name).reduce((s, p) => s + p.template.cpu, 0)).toBeLessThanOrEqual(n.cpu)
        expect(c.replicaSets.every(r => r.replicas >= 0)).toBe(true)
      }))
    }), { numRuns: 300 })
  })
  it('une mise à jour ne fait jamais perdre de capacité', async () => {
    await fc.assert(fc.property(fc.integer(), fc.integer({ min: 1, max: 8 }), fc.constantFrom('2', 'bad', 'absente'), (seed, n, v) => {
      const c = make(seed)
      c.deployments[0]!.replicas = n; for (let i = 0; i < 40; i++) c.tick()
      play(c, `set image deploy/web web=web:${v}`)
      for (let i = 0; i < 120; i++) { c.tick(); expect(c.pods.filter(p => p.ready).length).toBeGreaterThanOrEqual(n - Math.floor(n / 4)) }
    }), { numRuns: 200 })
  })
  it('même graine et mêmes commandes : même histoire', async () => {
    await fc.assert(fc.property(fc.integer(), fc.array(command, { maxLength: 30 }), (seed, cmds) => {
      const a = make(seed), b = make(seed)
      cmds.forEach(s => { play(a, s); play(b, s) })
      expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    }), { numRuns: 100 })
  })
})

describe('robustesse du parseur', () => {
  const word = fc.oneof(fc.constantFrom('get', 'delete', 'scale', 'set', 'image', 'env', 'rollout', 'undo', 'logs', 'describe', 'pods', 'deploy/web', 'web', '--replicas', '--replicas=', '-o', '-l', '-n', '=', '/', 'a/', '/b', '--image=', '-', '--', 'create', 'deployment', 'expose', '--port=80', 'cordon'), fc.string({ maxLength: 12 }))
  it('aucune saisie ne fait planter le jeu', async () => {
    await fc.assert(fc.property(fc.array(word, { maxLength: 8 }), words => {
      const c = make(1), r = run(c, 'kubectl ' + words.join(' '))
      expect(typeof r.out).toBe('string'); c.tick(); c.view()
    }), { numRuns: 5000 })
  })
})

describe('aucun niveau ne se bloque', () => {
  it.each(LEVELS.map(l => [l.id, l] as const))('%s : terminable après des commandes désordonnées', async (_, l) => {
    const names = l.cluster.deployments!.map(d => d.name)
    const mess = fc.oneof(
      fc.tuple(fc.constantFrom(...names), fc.nat(8)).map(([d, n]) => `scale deploy/${d} --replicas=${n}`), fc.nat(6).map(n => `delete pod #${n}`),
      fc.constantFrom(...names).map(d => `set image deploy/${d} ${d}=faux:9`), fc.constantFrom(...names).map(d => `rollout undo deploy/${d}`), fc.constantFrom(...names).map(d => `delete deploy ${d}`),
      fc.constantFrom('get pods', 'get nodes', 'delete svc boutique', 'cordon node-1', 'wait 7'),
      // Les bonnes commandes, au mauvais moment.
      fc.constantFrom(...l.steps.flatMap(s => s.kind === 'do' ? s.solution : []).filter(x => !x.includes('@')).map(x => x.replace('kubectl ', ''))),
      fc.constantFrom(...names).map(d => `set resources deploy/${d} --requests=cpu=100m`), fc.constantFrom(...names).map(d => `set env deploy/${d} DB_URL=x`),
    )
    await fc.assert(fc.property(fc.array(fc.tuple(fc.nat(l.steps.length - 1), mess), { maxLength: 8 }), cmds => {
      const s = new Session(l)
      while (!s.won) {
        const at = s.index
        if (s.step!.kind === 'do') for (const [i, m] of cmds) if (i === at && s.index === at) {
          if (m.startsWith('wait')) for (let i = 0; i < 7; i++) s.tick()
          else s.submit('kubectl ' + m.replace(/#(\d+)/, (_, n) => s.cluster.pods[Number(n)]?.name ?? 'rien'))
        }
        if (s.index > at) continue
        // Réparation : ce qu'un joueur peut toujours faire pour revenir à l'état de départ.
        const fix = () => {
          for (const d of l.cluster.deployments!) {
            const now = s.cluster.deployments.find(x => x.name === d.name)!
            if (now.template.image === 'faux:9') s.submit(`kubectl set image deploy/${d.name} ${d.name}=${d.image}`)
          }
          const st = s.step
          if (st?.kind === 'do') for (const [d, i] of Object.entries(st.done.image ?? {})) if (s.cluster.deployments.find(x => x.name === d)!.template.image !== i) s.submit(`kubectl set image deploy/${d} ${d}=${i}`)
          s.submit('kubectl uncordon node-1')
          if (l.cluster.services?.length && !s.cluster.services.some(x => x.name === 'boutique')) s.submit('kubectl expose deploy boutique --port=80')
        }
        solveStep(s)
        if (s.index === at) {
          fix()
          for (const d of l.cluster.deployments!) if (s.index === at && s.step!.kind === 'do') s.submit(`kubectl scale deploy/${d.name} --replicas=${d.replicas ?? 1}`)
          for (let i = 0; i < 60 && s.index === at; i++) s.tick()
          if (s.index === at) solveStep(s)
        }
        if (s.index === at) throw new Error(`bloqué étape ${at + 1} (${s.step!.title}) après ${JSON.stringify(cmds)} : ${s.log.at(-1)?.out}`)
      }
    }), { numRuns: 300 })
  })
})
