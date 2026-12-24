import { describe, expect, it } from 'vitest'
import { complete } from '../../src/game/completer'
import { LEVELS } from '../../src/game/level'
import { Session } from '../../src/game/session'
import { split } from '../../src/ui/Sortie'

const pod = (name: string, status = 'Running') => ({ name, app: 'x', node: 'node-1', status, ready: true, rev: 1 })
const v = {
  pods: [pod('boutique-aa-11'), pod('boutique-aa-22'), pod('panier-bb-33'), pod('vieux-cc-44', 'Terminating')],
  deployments: [{ name: 'boutique', desired: 2, ready: 2, sets: [] }, { name: 'panier', desired: 1, ready: 1, sets: [] }],
  services: [{ name: 'vitrine', endpoints: 1 }], nodes: [{ name: 'node-1', ready: true, unschedulable: false }],
}
describe('compléter avec Tab', () => {
  it.each([
    ['kub', 'kubectl '], ['kubectl desc', 'kubectl describe '], ['k ro', 'k rollout '], ['kubectl get de', 'kubectl get deployments '], ['kubectl describe po', 'kubectl describe pod '],
    ['kubectl describe pod pan', 'kubectl describe pod panier-bb-33 '], ['kubectl logs bou', 'kubectl logs boutique-aa-'], ['kubectl logs deployment/pa', 'kubectl logs deployment/panier '],
    ['kubectl set im', 'kubectl set image '], ['kubectl set image dep', 'kubectl set image deployment '], ['kubectl set selector ser', 'kubectl set selector service '], ['kubectl rollout undo deployment bo', 'kubectl rollout undo deployment boutique '],
    ['kubectl scale deployment pa', 'kubectl scale deployment panier '], ['kubectl cordon n', 'kubectl cordon node-1 '], ['kubectl get svc v', 'kubectl get svc vitrine '],
  ])('%s', (line, want) => expect(complete(line, v)).toEqual({ line: want }))
  it('montre les choix quand il y en a plusieurs', () => expect(complete('kubectl logs boutique-aa-', v)).toEqual({ choices: ['boutique-aa-11', 'boutique-aa-22'] }))
  it.each(['', 'kubectl ', 'kubectl get pods', 'kubectl get zzz', 'ls po', 'kubectl logs panier-bb-33', 'kubectl logs vieux', 'kubectl truc x', 'kubectl logs a b', 'kubectl get truc/x', 'kubectl get pods a b'])('laisse passer : « %s »', line => expect(complete(line, v)).toBeNull())
})
describe('sortie en colonnes', () => {
  const text = (o: string) => split(o).flat(2).join('')
  it('garde le texte exact de chaque sortie', () => {
    for (const l of LEVELS) for (const c of ['get pods -o wide', 'get all', 'get events', 'get endpoints', 'get nodes', 'get svc -o wide --show-labels', 'describe pod boutique', 'rollout history deploy/boutique', 'truc']) {
      const s = new Session(l); if (s.step?.kind === 'predict') s.choose(0); s.submit('kubectl ' + c)
      const o = s.log.at(-1)!.out; expect(text(o)).toBe(o)
    }
  })
  it('reconnaît les tableaux, même après une ligne de titre', () => {
    expect(split('NAME   READY\na      1/1\n\nNAME   AGE\nb      3s')).toEqual([[['NAME   ', 'READY\n'], ['a      ', '1/1\n']], '\n', [['NAME   ', 'AGE\n'], ['b      ', '3s']]])
    expect(split('deployment.apps/x\nREVISION   IMAGE\n1          x:1')).toEqual(['deployment.apps/x\n', [['REVISION   ', 'IMAGE\n'], ['1          ', 'x:1']]])
    expect(split('Name:             x')).toEqual(['Name:             x'])
  })
})
