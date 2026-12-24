import type { AddressInfo } from 'node:net'
import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { MISSIONS } from '../../src/game/level'
import { manifests, MISSIONS as STARTS } from '../../pont/missions'
import { bridge, executor, type Exec } from '../../pont/pont'
import { check, command, isHost, quote } from '../../pont/regles'

const args = (l: string) => { const v = check(l); return v.ok ? v.args : `REFUS ${v.why}` }

describe('commandes autorisées', () => {
  it('toutes les solutions et suggestions des missions passent', () => {
    for (const m of MISSIONS) for (const s of m.steps) if (s.kind === 'do') for (const l of s.solution) expect(check(l.replace(/@\w+/, 'boutique-1')).ok, l).toBe(true)
    for (const m of MISSIONS) for (const c of m.chips) expect(check('kubectl ' + c.replace('{pod}', 'p')).ok, c).toBe(true)
  })
  it.each([
    ['kubectl get pods -o wide', ['get', 'pods', '-owide']], ['k get po -owide', ['get', 'po', '-owide']], ['kubectl get deploy,rs', ['get', 'deploy,rs']],
    ['kubectl get pods -n astreinte', ['get', 'pods']], ['kubectl -nastreinte get pods', ['get', 'pods']], ['kubectl get pods --namespace=astreinte', ['get', 'pods']],
    ['kubectl logs -p x', ['logs', 'x', '-p']], ['kubectl logs deployment/x --tail 5', ['logs', 'deployment/x', '--tail=5']],
    ['kubectl delete pod a b', ['delete', 'pod', 'a', 'b', '--wait=false']], ['kubectl rollout status deploy/x', ['rollout', 'status', 'deploy/x', '--timeout=20s']],
    ['kubectl set image deployment/x nginx=reg.io/nginx:1', ['set', 'image', 'deployment/x', 'nginx=reg.io/nginx:1']], ['kubectl set env deploy/x "A=b c" D-', ['set', 'env', 'deploy/x', 'A=b c', 'D-']],
    ["kubectl get pods -o jsonpath='{.items[*].metadata.name}'", ['get', 'pods', '-ojsonpath={.items[*].metadata.name}']],
    ['kubectl create deployment a --image=nginx --replicas 2', ['create', 'deployment', 'a', '--image=nginx', '--replicas=2']],
  ])('%s', (l, want) => expect(args(l)).toEqual(want))
})

describe('commandes refusées', () => {
  it.each([
    // autre programme, autres verbes
    '', 'ls', 'rm -rf /', 'kubectl', 'kubectl exec -it x sh', 'kubectl apply x', 'kubectl run x --image=y', 'kubectl config view', 'kubectl drain n', 'kubectl cordon n', 'kubectl proxy', 'kubectl cp a b', 'kubectl create secret generic x', 'kubectl create namespace x', 'kubectl set serviceaccount deploy/x y', 'kubectl constructor', 'kubectl rollout __proto__',
    // autre espace de noms, autre cluster, autre identité
    'kubectl get pods -A', 'kubectl get pods --all-namespaces', 'kubectl get pods -n kube-system', 'kubectl get pods -nkube-system', 'kubectl get pods --namespace=default', 'kubectl get pods --namespace', 'kubectl get pods --context=prod', 'kubectl --kubeconfig x get pods', 'kubectl get pods -s http://x', 'kubectl get pods --server=x', 'kubectl get pods --as=admin', 'kubectl get pods --token=x',
    // fichiers, flux sans fin, commandes de conteneur
    'kubectl create deployment a --image=b -f x', 'kubectl delete -f x', 'kubectl get -k x', 'kubectl get --raw /api', 'kubectl get pods -o go-template-file=/etc/passwd', 'kubectl get pods -o jsonpath-file=/etc/passwd', 'kubectl get pods -o custom-columns-file=x', 'kubectl get pods --output=jsonpath-file=x', 'kubectl get pods --template=x', 'kubectl logs -f x', 'kubectl logs x --follow', 'kubectl get pods -w', 'kubectl get pods --watch', 'kubectl set env deploy/x -', 'kubectl create deployment a --image=b -- sh -c x',
    // autres objets
    'kubectl get secrets', 'kubectl get pods,secrets', 'kubectl get pods secret/x', 'kubectl describe secret x', 'kubectl delete node n', 'kubectl delete namespace astreinte', 'kubectl delete ns/astreinte', 'kubectl delete all --all', 'kubectl delete pods,nodes --all', 'kubectl logs node/x', 'kubectl get constructor', 'kubectl get', 'kubectl scale nodes/x --replicas=1',
    // formes illisibles
    'kubectl get pods\nkubectl delete node x', 'kubectl get pods\0', 'kubectl get ' + 'x'.repeat(500), 'kubectl get pods -o', 'kubectl get pods --show-labels=x',
  ])('%j', l => expect(check(l).ok).toBe(false))
})

describe('lancement', () => {
  it('en local, aucun shell : les mots restent séparés', () => expect(command({ kubectl: 'kubectl', context: 'c' }, ['get', 'a; rm b'])).toEqual(['kubectl', ['--context=c', 'get', 'a; rm b']]))
  it('par SSH, chaque mot est entre apostrophes', () => {
    const [bin, a] = command({ kubectl: 'kubectl', ssh: 'u@h', port: '2222' }, ['get', "a'; $(reboot) `x` && y"])
    expect(bin).toBe('ssh'); expect(a.slice(-4)).toEqual(['-p', '2222', 'u@h', `'kubectl' 'get' 'a'\\''; $(reboot) \`x\` && y'`]); expect(a).toContain('BatchMode=yes')
  })
  it('une machine ne peut pas devenir une option de ssh', () => {
    for (const h of ['h', 'u@h', 'etudiant@192.168.1.4', 'vm-1.ecole.ma']) expect(isHost(h), h).toBe(true)
    for (const h of ['', '-oProxyCommand=x', '-u@h', 'u@-h', 'h x', 'h;x', 'u@h@i', '$(x)', 'a\nb']) expect(isHost(h), h).toBe(false)
    expect(quote("it's")).toBe(`'it'\\''s'`)
  })
  it('signale un programme absent et transmet l’entrée', async () => {
    expect(await executor({ kubectl: 'programme-absent-xyz' })([])).toMatchObject({ code: 127, err: expect.stringContaining('introuvable') })
    expect(await executor({ kubectl: process.execPath })(['-e', 'process.stdin.pipe(process.stdout)'], 'é')).toEqual({ code: 0, out: 'é', err: '' })
  })
})

describe('missions', () => {
  it('le pont et le jeu voient les mêmes', () => expect(STARTS.map(m => m.id)).toEqual(MISSIONS.map(m => m.id)))
  it('les objets de départ restent dans l’espace de noms du jeu', () => {
    for (const m of STARTS) for (const i of manifests(m).items) { expect(i.metadata.namespace).toBe('astreinte'); expect(['Deployment', 'Service']).toContain(i.kind) }
  })
})

describe('serveur', () => {
  let stop = () => {}
  afterEach(() => stop())
  const MINE = JSON.stringify({ metadata: { labels: { 'app.kubernetes.io/managed-by': 'astreinte' } } })
  async function serve(ns: string, fail = '') {
    const calls: string[] = []
    const exec: Exec = async a => {
      const l = a.join(' '); calls.push(l)
      if (fail && l.includes(fail)) return { code: 1, out: '', err: 'panne' }
      return { code: 0, out: l.startsWith('get namespace') ? ns : l.includes('nodes,') ? '{"items":[]}' : l === 'get nodes -o name' ? 'node/a\nnode/b\n' : 'sortie\n', err: '' }
    }
    const s = bridge({ exec, token: 'bon', dist: process.cwd() + '/public/', label: { context: 'kind', ssh: null } })
    await new Promise<void>(r => s.listen(0, '127.0.0.1', r))
    stop = () => { s.close(); s.closeAllConnections() }
    const port = (s.address() as AddressInfo).port
    const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ code: number; body: string }>((done, bad) => {
      const r = request({ host: '127.0.0.1', port, method, path, headers: { 'x-astreinte-jeton': 'bon', ...headers } }, res => { let b = ''; res.on('data', d => { b += d }).on('end', () => done({ code: res.statusCode!, body: b })) })
      r.on('error', bad); r.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body))
    })
    return { call, calls }
  }
  it('refuse sans le bon jeton, ou sous un autre nom de site', async () => {
    const { call, calls } = await serve(MINE)
    for (const j of ['', 'non', 'bonbon']) expect((await call('GET', '/api/etat', undefined, { 'x-astreinte-jeton': j })).code).toBe(401)
    expect((await call('GET', '/api/etat', undefined, { host: 'pirate.example' })).code).toBe(403); expect(calls).toEqual([])
  })
  it('exécute dans l’espace de noms, et n’exécute pas ce qui est refusé', async () => {
    const { call, calls } = await serve(MINE)
    expect(JSON.parse((await call('POST', '/api/kubectl', { line: 'kubectl get pods' })).body)).toEqual({ ok: true, out: 'sortie' }); expect(calls.at(-1)).toBe('-n astreinte get pods')
    const n = calls.length; expect(JSON.parse((await call('POST', '/api/kubectl', { line: 'kubectl get secrets' })).body).ok).toBe(false); expect(calls).toHaveLength(n)
  })
  it('ne touche pas à un espace de noms créé par quelqu’un d’autre', async () => {
    const { call, calls } = await serve('{"metadata":{}}')
    for (const [p, b] of [['/api/preparer', { mission: 'reel-observer' }], ['/api/nettoyer', {}], ['/api/kubectl', { line: 'kubectl delete pods --all' }]] as const) { const r = await call('POST', p, b); expect(r.code).toBe(502); expect(r.body).toContain('n’y touche pas') }
    expect(calls.every(c => c.startsWith('get namespace'))).toBe(true)
  })
  it('prépare : crée l’espace de noms, le vide, ou attend sa suppression', async () => {
    const run = async (ns: string) => { const { call, calls } = await serve(ns); expect((await call('POST', '/api/preparer', { mission: 'reel-exposer' })).code).toBe(200); stop(); return calls.slice(1).map(c => c.split(' ').filter(w => w !== '-n' && w !== 'astreinte')[0]) }
    expect(await run('')).toEqual(['create', 'create']); expect(await run(MINE)).toEqual(['delete', 'create'])
    expect(await run(MINE.replace('{"metadata":{', '{"metadata":{"deletionTimestamp":"x",'))).toEqual(['wait', 'create', 'create'])
  })
  it('nettoie, compte les nœuds, donne l’état et rapporte les erreurs', async () => {
    const a = await serve(MINE)
    expect(JSON.parse((await a.call('GET', '/api/cluster')).body)).toEqual({ context: 'kind', ssh: null, nodes: 2 }); expect((await a.call('GET', '/api/etat')).body).toBe('{"items":[]}')
    await a.call('POST', '/api/nettoyer', {}); expect(a.calls.at(-1)).toBe('delete namespace astreinte --wait=false'); stop()
    const b = await serve('', 'nodes,'); expect(await b.call('GET', '/api/etat')).toEqual({ code: 502, body: '{"error":"panne"}' })
    expect((await b.call('POST', '/api/kubectl', { line: 'kubectl get pods' })).body).toContain('Recommence-la'); expect((await b.call('POST', '/api/preparer', { mission: '../x' })).body).toContain('inconnue')
    expect((await b.call('POST', '/api/kubectl', '{')).code).toBe(502); expect((await b.call('POST', '/api/kubectl', 'x'.repeat(6000))).code).toBe(413); expect((await b.call('GET', '/api/kubectl')).code).toBe(404)
  })
  it('ne sert que les fichiers du jeu', async () => {
    const { call } = await serve('')
    expect((await call('GET', '/icon.svg')).code).toBe(200); expect((await call('GET', '/registerSW.js')).body).toBe('')
    for (const p of ['/../package.json', '/..%2fpackage.json', '/..%5cpackage.json', '/%2e%2e/package.json', '/sw.js', '/rien.js', '/%']) expect((await call('GET', p)).code, p).toBeGreaterThanOrEqual(400)
  })
})
