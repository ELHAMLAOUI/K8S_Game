import { afterEach, describe, expect, it } from 'vitest'
import { check } from '../../pont/regles'
import { shellOnly } from '../../src/engine/ligne'
import { LEVELS } from '../../src/game/level'
import { Night } from '../../src/game/night'
import { Session } from '../../src/game/session'
import { setLang } from '../../src/i18n'

const observer = () => new Session(LEVELS.find(l => l.id === 'observer')!)
const say = (cmd: string, s = observer()) => { s.submit(cmd); return s.log.at(-1)! }
afterEach(() => setLang('fr'))

describe('conseil après une erreur', () => {
  it.each([
    ['kubectl describe panier', /type d’objet avant le nom.*kubectl describe pod panier-\S+$/],
    ['kubectl get panier', /type d’objet avant le nom.*kubectl get deployment panier$/],
    ['kubectl logs panier', /« panier » est un Deployment.*kubectl logs deployment\/panier$/],
    ['kubectl logs', /nom d’un pod/],
    ['kubectl describe', /Il manque le type d’objet.*describe pod NOM$/],
    ['kubectl get', /kubectl get pods$/],
    ['kubectl pods', /Il manque l’action.*kubectl get pods$/],
    ['k po -o wide', /kubectl get po -o wide$/],
    ['kubectl get pod panier', /Un pod a un nom plus long, comme « panier-\S+ »/],
    ['kubectl delete pod/panier', /Un pod a un nom plus long/],
    ['kubectl scale deploy panier', /nombre de pods voulu.*kubectl scale deployment\/panier --replicas=NOMBRE$/],
    ['kubectl scale deployment/panier -replicas=2', /deux tirets/],
    ['kubectl scale deployment/panier --replicas=…', /--replicas=NOMBRE$/],
    ['kubectl scale panier --replicas=2', /type d’objet avant le nom.*kubectl scale deployment\/panier --replicas=2$/],
    ['kubectl scale --replicas 2', /kubectl scale deployment\/NOM --replicas=2$/],
    ['kubectl get ns', /« ns » n’est pas un type d’objet du jeu/],
  ])('%s', (cmd, tip) => { const e = say(cmd); expect(e.ok).toBe(false); expect(e.tip).toMatch(tip) })

  it('les commandes conseillées fonctionnent', () => {
    for (const cmd of ['kubectl describe panier', 'kubectl get panier', 'kubectl logs panier', 'kubectl pods', 'kubectl get', 'kubectl scale panier --replicas=2']) {
      const s = observer(), better = say(cmd, s).tip!.split('Essaie : ')[1]!
      expect(say(better, s), better).toMatchObject({ ok: true, tip: '' })
    }
  })
  it('« delete » ne propose jamais de supprimer un Deployment', () => expect(say('kubectl delete panier').tip).toBe('Il manque le type d’objet avant le nom.'))
  it.each(['kubectl get pods', 'kubectl describe pod inconnu', 'kubectl logs inconnu', 'kubectl truc', 'pods', 'kubectl', 'kubectl scale deploy inconnu --replicas=2'])('se tait : %s', cmd => expect(say(cmd).tip).toBe(''))
  it('laisse la sortie de kubectl inchangée', () => expect(say('kubectl describe panier').out).toBe('error: the server doesn\'t have a resource type "panier"'))
  it('fonctionne pendant la garde de nuit, et en anglais', () => {
    setLang('en')
    const n = new Night(true, 1)
    n.submit('kubectl logs boutique')
    expect(n.log.at(-1)!.tip).toBe('"boutique" is a Deployment, not a pod. Try: kubectl logs deployment/boutique')
  })
})

describe('signes du shell', () => {
  it.each([['kubectl get pods | grep x', '« | »'], ['kubectl get pods && kubectl get rs', '« && »'], ['kubectl get pods; ls', '« ; »'], ['kubectl get pods > f', '« > »'], ['kubectl logs <pod>', 'Remplace « <pod> »'], ['kubectl logs <nom du pod>', 'Remplace « <nom du pod> »']])('%s', (line, why) => {
    expect(shellOnly(line)).toContain(why)
    expect(say(line)).toMatchObject({ ok: false, out: `[jeu] ${shellOnly(line)}`, tip: '' })
    expect(check(line)).toEqual({ ok: false, why: shellOnly(line) })
  })
  it('accepte ces signes entre guillemets', () => { for (const l of ['kubectl set env deploy/x "A=1|2;3"', "kubectl set env deploy/x 'A=<b>'"]) { expect(shellOnly(l)).toBeNull(); expect(check(l).ok).toBe(true) } })
})

describe('get all', () => {
  it('écrit le type devant chaque nom, comme le vrai kubectl', () => {
    const { out } = say('kubectl get all')
    for (const re of [/^pod\/panier-/m, /^deployment\.apps\/panier /m, /^replicaset\.apps\/panier-/m]) expect(out).toMatch(re)
    expect(out).not.toContain('No resources')
    const night = new Night(true, 1); night.submit('kubectl get all')
    expect(night.log.at(-1)!.out).toMatch(/^service\/boutique /m)
  })
  it('ne change pas les autres listes', () => expect(say('kubectl get pods').out).toMatch(/^panier-/m))
  it('dit une seule fois qu’il n’y a rien', () => expect(say('kubectl get all -l app=rien').out).toBe('No resources found in default namespace.'))
})
