import { describe, expect, it } from 'vitest'
import { LEVELS, type Cond } from '../../src/game/level'
import { clean, Session } from '../../src/game/session'
import { fill, solve, solveStep } from '../solve'

const level = (id: string) => LEVELS.find(l => l.id === id)!
const upTo = (s: Session, kind: string, nth = 1) => { for (let n = 0; ;) { if (s.step!.kind === kind && ++n === nth) return s; solveStep(s) } }

describe('score', () => {
  it('chaque erreur de diagnostic retire la moitié de la question, sans passer sous zéro', () => {
    const s = upTo(new Session(level('etat-voulu')), 'ask')
    s.choose(0); expect(s.index).toBe(3); s.choose(0); expect(s.wrong.size).toBe(1)
    solve(s); expect(s.score).toBe(80)
    const t = upTo(new Session(level('etat-voulu')), 'ask')
    t.choose(0); t.choose(2); t.choose(3); solve(t)
    expect(t.score).toBe(60)
  })
  it('un indice coûte 10 points, et on ne peut pas en demander plus qu’il n’y en a', () => {
    const s = new Session(level('observer'))
    const n = s.hintsLeft
    for (let i = 0; i < 10; i++) s.hint()
    expect(s.hints).toBe(n); expect(s.message).toMatch(/^Indice/)
    solve(s); expect(s.score).toBe(100 - 10 * n)
  })
  it.each([0, 1, 2])('la prédiction %i ne change pas le score', i => {
    const s = new Session(level('etat-voulu')); s.choose(i); solve(s); expect(s.score).toBe(100)
  })
})

describe('règles', () => {
  it('le terminal attend la prédiction', () => { const s = new Session(level('etat-voulu')); s.submit('kubectl get pods'); expect(s.log).toHaveLength(0) })
  it('la prédiction est commentée une fois l’effet observé', () => {
    const s = new Session(level('etat-voulu')); s.choose(0); expect(s.message).not.toContain('3')
    solveStep(s); expect(s.message).toContain('Tu prévoyais 2 pods')
  })
  it('scale est refusé tant que la renaissance n’a pas été vue', () => {
    const s = new Session(level('etat-voulu')); s.choose(0)
    s.submit('kubectl scale deployment/boutique --replicas=2')
    expect(s.log.at(-1)!.out).toContain('Pas encore'); expect(s.cluster.deployments[0]!.replicas).toBe(3)
  })
  it('la chaîne n’est révélée qu’après l’enquête', () => {
    const s = new Session(level('etat-voulu')); expect(s.known.size).toBe(0)
    solve(s); expect(s.known.size).toBe(2)
  })
  it.each(['kubectl delete deployment boutique', 'k  delete deploy/boutique', 'kubectl delete deployment.apps boutique', 'kubectl delete -n default deploy boutique', 'kubectl delete deploy "boutique"', 'kubectl delete deployments boutique'])('%s : le Deployment de la mission est protégé', cmd => {
    const s = new Session(level('mettre-a-jour')); s.submit(cmd)
    expect(s.log.at(-1)!.out).toContain('[jeu]'); expect(s.cluster.deployments).toHaveLength(1)
  })
  it('on peut toujours se rattraper : service supprimé, puis recréé', () => {
    const s = new Session(level('exposer')); while (s.index < 6) solveStep(s)
    s.submit('kubectl delete svc boutique'); s.submit('kubectl expose deploy boutique --port=80')
    for (let i = 0; i < 40; i++) s.tick()
    expect(s.won).toBe(true)
  })
  it.each([
    ['exposer', 'delete svc boutique'], ['exposer', 'set selector service/boutique app=boutique'], ['diagnostiquer', 'set env deploy/stock DB_URL=x'], ['diagnostiquer', 'set image deployment paiement paiement=paiement:1.0'],
    ['diagnostiquer', 'set resources deploy/rapport --requests=cpu=1'], ['tempete', 'uncordon node-3'], ['observer', 'set image deploy/panier panier=boutique:1.0'],
  ])('%s : réparer trop tôt est refusé (%s)', (id, cmd) => {
    const s = new Session(level(id)); if (s.step!.kind === 'predict') s.choose(0)
    const before = JSON.stringify(s.cluster); s.submit('kubectl ' + cmd)
    expect(s.log.at(-1)!.out).toMatch(/^\[jeu\]/); expect(JSON.stringify(s.cluster)).toBe(before)
  })
  it('un mauvais nombre de réplicas ne valide pas, puis se corrige', () => {
    const s = new Session(level('etat-voulu')); while (s.index < 5) solveStep(s)
    s.submit('kubectl scale deployment/boutique --replicas=5'); for (let i = 0; i < 30; i++) s.tick()
    expect(s.won).toBe(false); solve(s); expect(s.won).toBe(true)
  })
  it('après la victoire : une seule explication, non vide', () => {
    const s = new Session(level('observer')); s.explain('trop tôt'); expect(s.why).toBe('')
    solve(s); expect(s.finished).toBe(false); s.explain('  '); expect(s.finished).toBe(false)
    s.explain(' voulu '); s.explain('autre'); expect(s.why).toBe('voulu'); expect(s.finished).toBe(true)
    s.choose(0); s.hint(); expect(s.score).toBe(100)
  })
  it('le bilan contient ce que l’enseignant doit lire', () => {
    const s = new Session(level('etat-voulu')); solve(s); s.explain('état voulu')
    expect(s.report()).toBe('Astreinte, L’état voulu : 100/100\nPrédiction : Il restera 2 pods\nIndices utilisés : 0\nErreurs de diagnostic : 0\nPourquoi le pod était-il revenu ? état voulu')
  })
  it('le ralenti couvre l’étape marquée, de la suppression au retour', () => {
    const s = new Session(level('etat-voulu')); solve(s)
    const reasons = s.frames.flatMap(f => f.events.map(e => e.reason))
    for (const r of ['Killing', 'SuccessfulCreate', 'Scheduled', 'Started']) expect(reasons).toContain(r)
    expect(s.frames[0]!.view.pods.every(p => p.ready)).toBe(true)
    expect(s.frames.at(-1)!.view.deployments[0]!.ready).toBe(3)
  })
  it('l’historique du terminal reste borné', () => { const s = new Session(level('observer')); for (let i = 0; i < 100; i++) s.submit('kubectl help'); expect(s.log).toHaveLength(40) })
})

describe('avancement', () => {
  it('une étape se valide dès la commande, sans attendre l’horloge', () => { const s = new Session(level('observer')); s.submit('  k   get  po '); expect(s.index).toBe(1); expect(s.log[0]!.cmd).toBe('k get po') })
  it('une commande refusée ne valide rien', () => { const s = new Session(level('etat-voulu')); s.choose(0); s.submit('kubectl delete pod inconnu'); for (let i = 0; i < 20; i++) s.tick(); expect(s.index).toBe(1) })
  it('un indice n’a pas de sens devant une question', () => { const s = new Session(level('etat-voulu')); s.hint(); expect([s.hints, s.hintsLeft]).toEqual([0, 0]) })
  it('choisir n’a pas d’effet pendant une action, ni hors des options', () => { const s = new Session(level('observer')); s.choose(0); expect(s.index).toBe(0); solveStep(s); s.choose(9); expect(s.wrong.size).toBe(0) })
  it('les niveaux sans mystère montrent la chaîne d’emblée', () => { expect(new Session(level('exposer')).known).toEqual(new Set(['deployment', 'replicaset'])) })
  it('le ralenti ne garde que 90 images même si le joueur s’absente', () => { const s = new Session(level('etat-voulu')); s.choose(0); for (let i = 0; i < 500; i++) s.tick(); expect(s.frames).toHaveLength(90) })
  it('niveau 4 : le problème est reconnu à tout moment du cycle de redémarrage', () => {
    for (let n = 12; n < 40; n++) { const s = new Session(level('mettre-a-jour')); solveStep(s); solveStep(s); s.submit('kubectl set image deploy/boutique boutique=boutique:2.1'); for (let i = 0; i < n; i++) s.tick(); s.submit('kubectl get pods'); expect(s.index, `après ${n} s`).toBe(3) }
  })
  it('on peut continuer à explorer après la victoire', () => { const s = new Session(level('observer')); solve(s); s.submit('kubectl get pods'); expect(s.log.at(-1)!.ok).toBe(true) })
  it('chaque condition est vérifiée séparément', () => {
    const s = new Session(level('mettre-a-jour'))
    for (const c of [{ settled: 'boutique' }, { replicas: { boutique: 3 } }, { image: { boutique: 'boutique:1.0' } }, { endpoints: { boutique: 3 } }, { satisfaction: 100 }, { schedulable: 'node-1' }, { any: [{ saw: 'x' }, { settled: 'boutique' }] }]) expect(s.holds(c), JSON.stringify(c)).toBe(true)
    for (const c of [{ settled: 'x' }, { replicas: { boutique: 2 } }, { replicas: { x: 3 } }, { image: { boutique: 'boutique:2.0' } }, { endpoints: { boutique: 4 } }, { endpoints: { x: 0 } }, { satisfaction: 101 }, { schedulable: 'x' }, { ran: 'get' }, { saw: 'NAME' }, { any: [{ saw: 'x' }] }, { all: [{ saw: 'x' }, { settled: 'boutique' }] }] as Cond[]) expect(s.holds(c), JSON.stringify(c)).toBe(false)
  })
})

describe('journal', () => {
  it.each(LEVELS.map(l => [l.id, l] as const))('%s : rejouer le journal redonne exactement la même partie', (_, l) => {
    const s = new Session(l)
    s.hint()
    solve(s); s.explain('ok'); s.tick()
    const t = Session.restore(l, JSON.parse(JSON.stringify(s.journal())))
    expect(t.cluster.view()).toEqual(s.cluster.view())
    expect([t.score, t.index, t.message, t.log, t.why]).toEqual([s.score, s.index, s.message, s.log, s.why])
  })
  it('une partie en cours reprend au même endroit', () => {
    const s = new Session(level('mettre-a-jour')); s.submit(fill(s, 'kubectl set image deployment/boutique boutique=boutique:2.0')); for (let i = 0; i < 4; i++) s.tick()
    const t = Session.restore(s.level, s.journal()); solve(t); expect(t.score).toBe(100)
  })
})

describe('commande tapée sur un téléphone', () => {
  it.each([
    ['Kubectl scale deployment/boutique —replicas=2', 'kubectl scale deployment/boutique --replicas=2'],
    ['K get pods –show-labels', 'k get pods --show-labels'],
    ['kubectl get pods —l app=boutique', 'kubectl get pods -l app=boutique'],
    ['kubectl get pods -l “app=boutique”', 'kubectl get pods -l "app=boutique"'],
    ['kubectl get pods -l ‘app=boutique’', "kubectl get pods -l 'app=boutique'"],
    ['  kubectl  get pods -o wide ', 'kubectl get pods -o wide'],
    ['Kubernetes', 'Kubernetes'],
  ])('%s', (typed, cmd) => expect(clean(typed)).toBe(cmd))
})
