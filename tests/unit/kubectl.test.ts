import { beforeEach, describe, expect, it } from 'vitest'
import { Cluster } from '../../src/engine/cluster'
import { run, tokenize } from '../../src/engine/kubectl'
import { spec } from './cluster.test'

let c: Cluster
const k = (s: string) => run(c, 'kubectl ' + s)
const wait = (n = 40) => { for (let i = 0; i < n; i++) c.tick() }
beforeEach(() => { c = new Cluster(spec()) })

describe('lecture', () => {
  it('get pods affiche les colonnes de kubectl', () => {
    const l = k('get pods').out.split('\n')
    expect(l[0]).toMatch(/^NAME +READY +STATUS +RESTARTS +AGE$/)
    expect(l).toHaveLength(4)
    expect(l[1]).toMatch(/^web-[a-z0-9]{5}-[a-z0-9]{5} +1\/1 +Running +0 +\d+s$/)
  })
  it.each(['pod', 'po', 'pods'])('alias %s', a => expect(k(`get ${a}`).out).toBe(k('get pods').out))
  it.each(['deploy', 'deployment', 'deployments.apps'])('alias %s', a => expect(k(`get ${a}`).out).toBe(k('get deployments').out))
  it('« k » remplace « kubectl »', () => expect(run(c, 'k get po')).toEqual(k('get pods')))
  it.each([
    ['get deploy', /web +3\/3 +3 +3 /], ['get rs', /web-\w{5} +3 +3 +3 /], ['get svc', /web +ClusterIP +10\.96\./], ['get nodes', /n1 +Ready +<none>/],
    ['get endpoints', /web +10\.244\.\d\.\d+:80,/], ['get events', /Started +pod\/web-/], ['get pods -o wide', / n[12]$/m], ['get pods -owide', / n[12]$/m], ['get pods --output=wide', / n[12]$/m],
    ['get pods --show-labels', /app=web,pod-template-hash=\w{5}/], ['get deploy web', /web/], ['get deploy/web', /web/], ['get rs -o wide', /web:1/], ['get deploy -o wide', /web:1/], ['get svc -o wide', /app=web/],
    ['get pods -n default', /Running/], ['get all', /ClusterIP[\s\S]*UP-TO-DATE[\s\S]*DESIRED/],
    ['describe pod web', /Controlled By: +ReplicaSet\/web-/], ['describe rs web', /Controlled By: +Deployment\/web/], ['describe deploy/web', /3 desired \| 3 updated \| 3 total \| 3 available \| 0 unavailable/],
    ['describe svc web', /Selector: +app=web\n[\s\S]*Endpoints: +10\.244/], ['describe node n1', /Allocatable: +cpu: 1\n/], ['rollout history deploy/web', /1 +web:1/], ['help', /rollout/],
  ])('%s', (cmd, re) => { const r = k(cmd); expect(r.ok).toBe(true); expect(r.out).toMatch(re) })
  it('filtre par label', () => {
    expect(k('get pods -l app=web').out.split('\n')).toHaveLength(4)
    expect(k('get pods -l app=autre').out).toBe('No resources found in default namespace.')
    expect(k('get pods -l oups').ok).toBe(false)
  })
  it('logs selon l’état du conteneur', () => {
    expect(k('logs deploy/web').out).toContain('Démarrage')
    expect(k(`logs ${c.pods[0]!.name}`).ok).toBe(true)
    expect(k(`logs pod/${c.pods[0]!.name}`).ok).toBe(true)
    expect(k(`logs ${c.pods[0]!.name} -p`).out).toContain('previous terminated container')
    k('create deployment b --image=web:bad'); c.tick()
    expect(k('logs deploy/b')).toEqual({ ok: true, out: '' })
    c.tick()
    expect(k('logs deploy/b').out).toContain('ContainerCreating')
    wait()
    expect(k('logs deploy/b').out).toContain('fatal')
    expect(k('logs deploy/b --previous').ok).toBe(true)
    k('create deployment i --image=nope'); wait()
    expect(k('logs deploy/i').out).toContain('failing to pull image')
  })
  it('lire ne change rien', () => {
    const before = JSON.stringify(c)
    for (const s of ['get pods', 'get all', 'describe pod web', 'logs deploy/web', 'rollout status deploy/web', 'rollout history deploy/web', 'get events']) k(s)
    expect(JSON.stringify(c)).toBe(before)
  })
})

describe('écriture', () => {
  it.each(['scale deployment/web --replicas=5', 'scale deployment web --replicas 5', 'scale --replicas=5 deploy/web', 'scale deploy web --replicas=5'])('%s', s => {
    expect(k(s).out).toBe('deployment.apps/web scaled'); wait(); expect(c.pods).toHaveLength(5)
  })
  it('create deployment', () => {
    expect(k('create deployment api --image=web:1 --replicas=2').out).toBe('deployment.apps/api created'); wait()
    expect(c.settled('api')).toBe(true)
    expect(k('create deploy api --image=web:1').out).toContain('already exists')
  })
  it('expose crée un Service relié aux pods', () => {
    expect(k('expose deployment web --port=8080 --name=vitrine').out).toBe('service/vitrine exposed')
    expect(k('get ep vitrine').out).toContain(':8080')
    expect(k('expose deploy web --port=80').out).toContain('AlreadyExists')
  })
  it('delete accepte plusieurs noms et signale les absents', () => {
    const [a, b] = c.pods.map(p => p.name)
    expect(k(`delete pod ${a} ${b}`).out).toBe(`pod "${a}" deleted\npod "${b}" deleted`)
    const r = k(`delete pod ${c.pods[2]!.name} rien`)
    expect(r.ok).toBe(false); expect(r.out).toContain('deleted'); expect(r.out).toContain('NotFound')
    expect(k('delete svc web').ok && k('delete svc web').ok).toBe(false)
    expect(k(`delete rs ${c.replicaSets[0]!.name}`).ok).toBe(true)
    expect(k('delete deploy web').out).toBe('deployment.apps "web" deleted')
  })
  it('set image, puis undo', () => {
    expect(k('rollout undo deploy/web').out).toContain('no rollout history')
    expect(k('set image deployment/web web=web:2').out).toBe('deployment.apps/web image updated')
    c.tick()
    expect(k('rollout status deploy/web').out).toContain('1 out of 3 new replicas have been updated')
    wait()
    expect(k('rollout status deploy/web').out).toBe('deployment "web" successfully rolled out')
    expect(k('rollout undo deploy web').out).toBe('deployment.apps/web rolled back'); wait()
    expect(c.pods.every(p => p.template.image === 'web:1')).toBe(true)
    expect(k('rollout undo deploy web --to-revision=2').ok).toBe(true); wait()
    expect(c.pods.every(p => p.template.image === 'web:2')).toBe(true)
    expect(k('rollout undo deploy web --to-revision=99').out).toContain('unable to find specified revision')
    expect(k('rollout undo deploy web --to-revision=4').out).toContain('skipped rollback')
  })
  it('rollout restart renouvelle les pods sans afficher la variable interne', () => {
    const old = c.pods.map(p => p.name)
    k('rollout restart deploy/web'); wait(60)
    expect(c.pods.some(p => old.includes(p.name))).toBe(false)
    expect(k('describe pod web').out).toMatch(/Environment: +<none>/)
  })
  it('set env ajoute et retire', () => {
    k('set env deployment/web A=1 URL=http://x?a=b'); expect(c.deployments[0]!.template.env).toEqual({ A: '1', URL: 'http://x?a=b' })
    k('set env deployment web A-'); expect(c.deployments[0]!.template.env).toEqual({ URL: 'http://x?a=b' })
    expect(k('set env deploy/web').ok).toBe(false)
  })
  it.each([['500m', 500], ['0.5', 500], ['2', 2000]])('set resources cpu=%s', (v, m) => {
    expect(k(`set resources deploy/web --requests=cpu=${v}`).ok).toBe(true); expect(c.deployments[0]!.template.cpu).toBe(m)
  })
  it('set selector', () => {
    expect(k('set selector service web app=x').out).toBe('service/web selector updated')
    expect(k('describe svc web').out).toMatch(/Endpoints: +<none>/)
    expect(k('set selector svc/web app=web').ok).toBe(true)
    expect(k('set selector svc web rien').ok).toBe(false)
  })
  it('cordon et uncordon', () => {
    expect(k('cordon n1').out).toBe('node/n1 cordoned'); expect(k('get nodes').out).toContain('Ready,SchedulingDisabled')
    expect(k('cordon n1').out).toBe('node/n1 already cordoned')
    expect(k('uncordon node/n1').out).toBe('node/n1 uncordoned'); expect(k('uncordon n9').ok).toBe(false); expect(k('cordon').ok).toBe(false)
  })
})

describe('erreurs', () => {
  it.each([
    ['get pods rien', 'Error from server (NotFound): pods "rien" not found'], ['get deploy rien', 'Error from server (NotFound): deployments.apps "rien" not found'],
    ['get choses', 'error: the server doesn\'t have a resource type "choses"'], ['truc', 'error: unknown command "truc" for "kubectl"'], ['get', 'must specify the type of resource'],
    ['scale deploy/web', 'required flag(s) "replicas" not set'], ['scale deploy/web --replicas=-1', 'invalid argument "-1"'], ['scale deploy/web --replicas=deux', 'invalid argument "deux"'], ['scale deploy/web --replicas', 'flag needs an argument'],
    ['scale deploy/rien --replicas=1', 'NotFound'], ['create deployment api', 'required flag(s) "image" not set'], ['create deployment Api_1 --image=web:1', 'is invalid'], ['create deployment --image=web:1', 'got 0'], ['create deployment a b --image=x', 'got 2'],
    ['create deployment a --image=x --replicas=z', 'invalid argument'], ['expose deploy web', 'port'], ['expose deploy web --port=0', 'invalid port'], ['set image deploy/web', 'at least one image'], ['set image deploy/web nginx=web:2', 'unable to find container named "nginx"'],
    ['set image deploy/web web=', 'image name is empty'], ['delete pod', 'no name was specified'], ['delete pod rien', 'NotFound'], ['logs', 'expected'], ['logs rien', 'NotFound'], ['logs deploy/rien', 'NotFound'], ['describe pod rien', 'NotFound'], ['describe deploy rien', 'NotFound'],
    ['describe rs rien', 'NotFound'], ['describe svc rien', 'NotFound'], ['describe node rien', 'NotFound'], ['get pods -n autre', 'No resources found in autre namespace.'], ['set selector deploy web a=b', 'service name is required'], ['set selector svc rien a=b', 'NotFound'],
  ])('%s', (cmd, msg) => { const before = JSON.stringify(c.deployments), r = k(cmd); expect(r.ok).toBe(false); expect(r.out).toContain(msg); expect(JSON.stringify(c.deployments)).toBe(before) })

  it.each(['apply -f x.yaml', 'edit deploy web', 'scale rs web --replicas=1', 'get pods -w', 'get pods -o yaml', 'describe pods', 'describe events x', 'delete pods --all', 'delete node n1', 'scale deploy web --replicas=9', 'set quoi', 'rollout pause deploy/web', 'create service x', 'set resources deploy/web --limits=cpu=1', 'get pod/a svc/b'])(
    'hors du jeu, le dit clairement : %s', s => { const r = k(s); expect(r.game).toBe(true); expect(r.out).toMatch(/^\[jeu\] /) })
  it('une ligne sans kubectl est expliquée', () => { expect(run(c, 'ls').out).toContain('kubectl'); expect(run(c, '').ok).toBe(false); expect(run(c, 'kubectl').ok).toBe(true) })
  it.each(['constructor', '__proto__', 'toString'])('%s n’est ni une commande ni un type', w => {
    expect(k(w).out).toContain('unknown command'); expect(k(`get ${w}`).out).toContain('resource type'); expect(k(`get ${w}/x`).out).toContain('resource type')
  })
})

it('tokenize respecte les guillemets', () => expect(tokenize(`a "b c"  d='e f'`)).toEqual(['a', 'b c', 'd=e f']))
