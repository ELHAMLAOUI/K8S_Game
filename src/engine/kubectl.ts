import { t as tr } from '../i18n'
import type { Cluster } from './cluster'
import { shellOnly } from './ligne'
import type { Deployment, Pod, Service } from './types'

/** ok : commande acceptée. game : message du jeu, pas de kubectl. */
export interface Result { out: string; ok: boolean; game?: boolean }
const ok = (out: string): Result => ({ out, ok: true })
const ko = (out: string): Result => ({ out, ok: false })
const game = (out: string): Result => ({ out: `[${tr('jeu', 'game')}] ${out}`, ok: false, game: true })

const KINDS: Record<string, string> = {}
for (const [kind, ...names] of [
  ['pods', 'pod', 'po'], ['deployments', 'deployment', 'deploy', 'deployments.apps', 'deployment.apps'],
  ['replicasets', 'replicaset', 'rs', 'replicasets.apps', 'replicaset.apps'], ['services', 'service', 'svc'],
  ['nodes', 'node', 'no'], ['endpoints', 'ep'], ['events', 'event', 'ev'], ['all'],
]) for (const n of [kind!, ...names]) KINDS[n] = kind!
const GROUP: Record<string, string> = { deployments: 'deployments.apps', replicasets: 'replicasets.apps' }

const BOOL = new Set(['--show-labels', '-w', '--watch', '-A', '--all-namespaces', '-p', '--previous', '--force', '--all', '-h', '--help'])
interface Args { pos: string[]; flags: Record<string, string> }

function parse(words: string[]): Args | string {
  const pos: string[] = [], flags: Record<string, string> = {}
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    if (!w.startsWith('-') || w === '-' || /^[^=-][^=]*-$/.test(w)) { pos.push(w); continue }
    const eq = w.indexOf('=')
    if (eq > 0) flags[w.slice(0, eq)] = w.slice(eq + 1)
    else if (BOOL.has(w)) flags[w] = 'true'
    else if (/^-o./.test(w)) flags['-o'] = w.slice(2)
    else if (words[i + 1] !== undefined) flags[w] = words[++i]!
    else return `error: flag needs an argument: ${w}`
  }
  return { pos, flags }
}

/** Découpe une ligne en mots, en respectant les guillemets. */
export function tokenize(line: string): string[] {
  const out: string[] = []
  for (const m of line.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)) out.push(m[0].replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b))
  return out
}

function table(rows: string[][]): string {
  const w = rows[0]!.map((_, i) => Math.max(...rows.map(r => r[i]!.length)))
  return rows.map(r => r.map((c, i) => i === r.length - 1 ? c : c.padEnd(w[i]! + 3)).join('')).join('\n')
}
const age = (c: Cluster, t: number) => { const s = c.time - t; return s < 120 ? `${s}s` : `${Math.floor(s / 60)}m` }
const labels = (l: Record<string, string>) => Object.entries(l).map(([k, v]) => `${k}=${v}`).join(',')
const notFound = (kind: string, name: string) => ko(`Error from server (NotFound): ${GROUP[kind] ?? kind} "${name}" not found`)
const cpuText = (m: number) => m % 1000 ? `${m}m` : String(m / 1000)

export function run(c: Cluster, line: string): Result {
  const shell = shellOnly(line)
  if (shell) return game(shell)
  const words = tokenize(line)
  if (words[0] === 'k') words[0] = 'kubectl'
  if (words[0] !== 'kubectl') return game(tr('Les commandes commencent par « kubectl » (ou « k »).', 'Commands start with "kubectl" (or "k").'))
  const a = parse(words.slice(1))
  if (typeof a === 'string') return ko(a)
  const ns = a.flags['-n'] ?? a.flags['--namespace']
  if (ns && ns !== 'default') return ko(`No resources found in ${ns} namespace.`)
  if (a.flags['-w'] || a.flags['--watch']) return game(tr('Pas besoin de « -w » : le cluster est affiché en direct.', 'No need for "-w": the cluster is shown live.'))
  const verb = a.pos.shift()
  const h = verb && Object.hasOwn(VERBS, verb) ? VERBS[verb] : undefined
  if (h) return h(c, a)
  if (!verb || verb === 'help') return ok(tr('Commandes du jeu', 'Game commands') + ': get, describe, logs, create deployment, scale, expose, delete,\nset image, set env, set resources, set selector, rollout, cordon, uncordon')
  if (REAL.includes(verb)) return game(tr(`« ${verb} » existe dans kubectl, mais pas dans ce jeu.`, `"${verb}" exists in kubectl, but not in this game.`))
  return ko(`error: unknown command "${verb}" for "kubectl"`)
}
const REAL = ['apply', 'edit', 'patch', 'exec', 'run', 'top', 'drain', 'taint', 'label', 'annotate', 'explain', 'port-forward', 'proxy', 'cp', 'attach', 'debug', 'autoscale', 'config', 'cluster-info', 'version', 'api-resources', 'auth', 'diff', 'replace', 'wait', 'kustomize']

/** Lit « kind name » ou « kind/name ». */
function target(pos: string[]): { kind: string; names: string[] } | Result {
  const [first, ...rest] = pos
  if (!first) return ko('error: You must specify the type of resource to get. Use "kubectl api-resources" for a complete list of supported resources.')
  if (first.includes('/')) {
    const parts = pos.map(p => p.split('/'))
    const kind = own(KINDS, parts[0]![0]!)
    if (!kind) return noType(parts[0]![0]!)
    if (parts.some(p => p.length !== 2 || own(KINDS, p[0]!) !== kind || !p[1])) return game(tr('Un seul type d’objet par commande.', 'Only one type of object per command.'))
    return { kind, names: parts.map(p => p[1]!) }
  }
  const kind = own(KINDS, first)
  return kind ? { kind, names: rest } : noType(first)
}
/** Le type d'objet désigné par ce mot, s'il existe : « po » donne « pods ». */
export const kindOf = (word: string) => own(KINDS, word)
const own = (o: Record<string, string>, k: string) => Object.hasOwn(o, k) ? o[k] : undefined
const noType = (t: string) => ko(`error: the server doesn't have a resource type "${t}"`)
const isResult = (x: object): x is Result => 'out' in x

function deployment(c: Cluster, pos: string[]): Deployment | Result {
  const t = target(pos)
  if (isResult(t)) return t
  if (t.kind === 'replicasets') return game(tr('Vise le Deployment : il rétablirait aussitôt l’état de son ReplicaSet.', 'Target the Deployment: it would immediately restore its ReplicaSet.'))
  if (t.kind !== 'deployments' || !t.names[0]) return ko('error: a deployment name is required')
  return c.deployments.find(d => d.name === t.names[0]) ?? notFound('deployments', t.names[0])
}

type Handler = (c: Cluster, a: Args) => Result
const VERBS: Record<string, Handler> = {
  get(c, a) {
    const t = target(a.pos)
    if (isResult(t)) return t
    const o = a.flags['-o'] ?? a.flags['--output']
    if (o && o !== 'wide') return game(tr('Seul « -o wide » est pris en charge.', 'Only "-o wide" is supported.'))
    if (t.kind === 'all') return ok(['pods', 'services', 'deployments', 'replicasets'].map(k => list(c, k, a, [], true)).filter(r => r.ok && r.out !== EMPTY).map(r => r.out).join('\n\n') || EMPTY)
    return list(c, t.kind, a, t.names)
  },

  describe(c, a) {
    const t = target(a.pos)
    if (isResult(t)) return t
    const name = t.names[0]
    if (!name) return game(tr('Précise un nom : la sortie complète serait trop longue ici.', 'Give a name: the full output would be too long here.'))
    const pick = <T extends { name: string }>(l: T[]) => l.find(x => x.name === name) ?? l.find(x => x.name.startsWith(name))
    const events = (obj: string) => {
      const l = c.events.filter(e => e.object === obj).slice(-6)
      return l.length ? 'Events:\n' + l.map(e => `  ${e.type}  ${e.reason}  ${e.from}\n    ${e.message}`).join('\n') : 'Events:           <none>'
    }
    const rows = (r: [string, string][]) => r.map(([k, v]) => `${k}:`.padEnd(18) + v).join('\n')
    if (t.kind === 'pods') {
      const p = pick(c.pods)
      if (!p) return notFound('pods', name)
      const env = Object.entries(p.template.env).filter(([k]) => !k.startsWith('kubectl.kubernetes.io/'))
      return ok(rows([['Name', p.name], ['Node', p.node ?? '<none>'], ['Labels', labels(c.labels(p))], ['Status', c.statusOf(p)], ['Controlled By', `ReplicaSet/${p.owner}`],
        ['Image', p.template.image], ['Ready', p.ready ? 'True' : 'False'], ['Restart Count', String(p.restarts)], ['Requests', `cpu: ${cpuText(p.template.cpu)}`],
        ['Environment', env.length ? env.map(e => e.join(': ')).join(', ') : '<none>']]) + '\n' + events(`pod/${p.name}`))
    }
    if (t.kind === 'deployments') {
      const d = pick(c.deployments)
      if (!d) return notFound('deployments', name)
      const pods = c.deploymentPods(d.name).filter(p => p.deletingAt === null), cur = c.currentSet(d)
      const ready = pods.filter(p => p.ready).length
      return ok(rows([['Name', d.name], ['Selector', `app=${d.name}`], ['Replicas', `${d.replicas} desired | ${pods.filter(p => p.owner === cur?.name).length} updated | ${pods.length} total | ${ready} available | ${pods.length - ready} unavailable`],
        ['StrategyType', 'RollingUpdate'], ['Image', d.template.image], ['NewReplicaSet', cur ? `${cur.name} (${cur.replicas} replicas)` : '<none>']]) + '\n' + events(`deployment/${d.name}`))
    }
    if (t.kind === 'replicasets') {
      const r = pick([...c.replicaSets].sort((x, y) => y.replicas - x.replicas))
      if (!r) return notFound('replicasets', name)
      return ok(rows([['Name', r.name], ['Controlled By', `Deployment/${r.owner}`], ['Replicas', `${c.active(r.name).length} current / ${r.replicas} desired`], ['Image', r.template.image]]) + '\n' + events(`replicaset/${r.name}`))
    }
    if (t.kind === 'services') {
      const s = pick(c.services)
      if (!s) return notFound('services', name)
      return ok(rows([['Name', s.name], ['Selector', labels(s.selector)], ['Type', 'ClusterIP'], ['IP', s.ip], ['Port', `${s.port}/TCP`], ['Endpoints', addresses(c, s)]]))
    }
    if (t.kind === 'nodes') {
      const n = pick(c.nodes)
      if (!n) return notFound('nodes', name)
      const pods = c.pods.filter(p => p.node === n.name)
      return ok(rows([['Name', n.name], ['Taints', !n.ready ? 'node.kubernetes.io/unreachable:NoExecute' : n.unschedulable ? 'node.kubernetes.io/unschedulable:NoSchedule' : '<none>'],
        ['Unschedulable', String(n.unschedulable)], ['Ready', n.ready ? 'True' : 'Unknown (Kubelet stopped posting node status.)'], ['Allocatable', `cpu: ${cpuText(n.cpu)}`],
        ['Allocated', `cpu: ${cpuText(pods.reduce((s, p) => s + p.template.cpu, 0))}`], ['Pods', String(pods.length)]]) + '\n' + events(`node/${n.name}`))
    }
    return game(tr(`« describe ${t.kind} » n’est pas pris en charge ici.`, `"describe ${t.kind}" is not supported here.`))
  },

  logs(c, a) {
    let name = a.pos[0]
    if (!name) return ko('error: expected \'logs [-f] [-p] (POD | TYPE/NAME) [-c CONTAINER]\'.')
    let p: Pod | undefined
    if (name.includes('/')) {
      const [k, n] = name.split('/')
      const kind = own(KINDS, k!)
      if (kind === 'deployments') {
        if (!c.deployments.some(d => d.name === n)) return notFound('deployments', n!)
        p = c.deploymentPods(n!)[0]
      } else name = n!
    }
    p ??= c.pods.find(p => p.name === name)
    if (!p) return ko(`error: error from server (NotFound): pods "${name}" not found in namespace "default"`)
    const i = c.images[p.template.image]
    const prev = a.flags['-p'] || a.flags['--previous']
    if (prev && !p.restarts) return ko(`Error from server (BadRequest): previous terminated container "${p.template.container}" in pod "${p.name}" not found`)
    if (p.status === 'Pending') return ok('')
    if (p.status === 'ContainerCreating' || !i) return ko(`Error from server (BadRequest): container "${p.template.container}" in pod "${p.name}" is waiting to start: ${i ? 'ContainerCreating' : "trying and failing to pull image"}`)
    return ok((c.crashes(p) ? i.crashLogs ?? [tr('fatal: arrêt inattendu', 'fatal: unexpected exit')] : i.logs ?? [tr('Démarrage terminé, en écoute sur le port 80', 'Startup complete, listening on port 80')]).join('\n'))
  },

  create(c, a) {
    const [what, name, extra] = a.pos
    if (own(KINDS, what ?? '') !== 'deployments') return game(tr('Ici, « create » ne crée que des Deployments. Pour un Service, utilise « expose ».', 'Here, "create" only creates Deployments. For a Service, use "expose".'))
    if (!name) return ko('error: exactly one NAME is required, got 0')
    if (extra) return ko('error: exactly one NAME is required, got 2')
    const image = a.flags['--image'], replicas = count(a.flags['--replicas'] ?? '1')
    if (!image) return ko('error: required flag(s) "image" not set')
    if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name) || name.length > 40) return ko(`The Deployment "${name}" is invalid: metadata.name: Invalid value: a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.'`)
    if (replicas === null) return badCount(a.flags['--replicas']!)
    if (c.deployments.some(d => d.name === name)) return ko(`error: failed to create deployment: deployments.apps "${name}" already exists`)
    if (replicas > 8 || c.deployments.length >= 6) return game(tr('Limité à 8 réplicas et 6 Deployments.', 'Limited to 8 replicas and 6 Deployments.'))
    c.createDeployment(name, image, replicas)
    return ok(`deployment.apps/${name} created`)
  },

  scale(c, a) {
    const n = a.flags['--replicas']
    if (n === undefined) return ko('error: required flag(s) "replicas" not set')
    const v = count(n)
    if (v === null) return badCount(n)
    const d = deployment(c, a.pos)
    if (isResult(d)) return d
    if (v > 8) return game(tr('Limité à 8 réplicas.', 'Limited to 8 replicas.'))
    d.replicas = v
    return ok(`deployment.apps/${d.name} scaled`)
  },

  expose(c, a) {
    const d = deployment(c, a.pos)
    if (isResult(d)) return d
    const port = Number(a.flags['--port']), name = a.flags['--name'] ?? d.name
    if (!a.flags['--port']) return ko('error: couldn\'t find port via --port flag or introspection')
    if (!Number.isInteger(port) || port < 1 || port > 65535) return ko(`error: invalid port "${a.flags['--port']}"`)
    if (c.services.some(s => s.name === name)) return ko(`Error from server (AlreadyExists): services "${name}" already exists`)
    c.createService(name, { app: d.name }, port)
    return ok(`service/${name} exposed`)
  },

  delete(c, a) {
    const t = target(a.pos)
    if (isResult(t)) return t
    if (a.flags['--all']) return game(tr('Pas de suppression en masse ici : nomme les objets.', 'No bulk deletion here: name the objects.'))
    if (!t.names.length) return ko('error: resource(s) were provided, but no name was specified')
    const out: string[] = []
    let good = true
    for (const name of new Set(t.names)) {
      const line = remove(c, t.kind, name)
      if (typeof line !== 'string') { if (line.game) return line; good = false; out.push(line.out) } else out.push(line)
    }
    return { out: out.join('\n'), ok: good }
  },

  set(c, a) {
    const what = a.pos.shift()
    if (what === 'selector') {
      const pair = a.pos.pop(), t = target(a.pos)
      if (isResult(t)) return t
      if (t.kind !== 'services' || !t.names[0]) return ko('error: a service name is required')
      const s = c.services.find(s => s.name === t.names[0])
      if (!s) return notFound('services', t.names[0])
      const sel = pairs((pair ?? '').split(','))
      if (!sel) return ko(`error: invalid selector: ${pair}`)
      s.selector = sel
      return ok(`service/${s.name} selector updated`)
    }
    if (!['image', 'env', 'resources'].includes(what ?? '')) return game(tr('Pris en charge : set image, set env, set resources, set selector.', 'Supported: set image, set env, set resources, set selector.'))
    const split = a.pos.findIndex((w, i) => i > 0 && (w.includes('=') || w.endsWith('-')))
    const d = deployment(c, split < 0 ? a.pos : a.pos.slice(0, split))
    if (isResult(d)) return d
    const rest = split < 0 ? [] : a.pos.slice(split)
    if (what === 'image') {
      const p = pairs(rest)
      if (!p) return ko('error: at least one image update is required')
      const other = Object.keys(p).find(k => k !== d.template.container && k !== '*')
      if (other) return ko(`error: unable to find container named "${other}"`)
      const image = Object.values(p)[0]!
      if (!image) return ko('error: the image name is empty')
      c.patchTemplate(d, { image })
      return ok(`deployment.apps/${d.name} image updated`)
    }
    if (what === 'env') {
      if (!rest.length) return ko('error: at least one environment variable must be provided')
      const env = { ...d.template.env }
      for (const w of rest) {
        if (w.endsWith('-') && !w.includes('=')) delete env[w.slice(0, -1)]
        else { const i = w.indexOf('='); if (i < 1) return ko(`error: environment variables must be of the form key=value: ${w}`); env[w.slice(0, i)] = w.slice(i + 1) }
      }
      c.patchTemplate(d, { env })
      return ok(`deployment.apps/${d.name} env updated`)
    }
    const m = /(?:^|,)cpu=(\d+(?:\.\d+)?)(m?)(?:,|$)/.exec(a.flags['--requests'] ?? '')
    if (!m) return game(tr('Exemple attendu : --requests=cpu=250m', 'Expected something like: --requests=cpu=250m'))
    const cpu = Math.round(Number(m[1]) * (m[2] ? 1 : 1000))
    if (cpu < 1) return ko('error: cpu request must be greater than 0')
    c.patchTemplate(d, { cpu })
    return ok(`deployment.apps/${d.name} resource requirements updated`)
  },

  rollout(c, a) {
    const what = a.pos.shift()
    if (!['status', 'undo', 'history', 'restart'].includes(what ?? '')) return game(tr('Pris en charge : rollout status, undo, history, restart.', 'Supported: rollout status, undo, history, restart.'))
    const d = deployment(c, a.pos)
    if (isResult(d)) return d
    const sets = c.setsOf(d.name), cur = c.currentSet(d)
    if (what === 'history') return ok(`deployment.apps/${d.name}\n` + table([['REVISION', 'IMAGE'], ...sets.map(r => [String(r.revision), r.template.image])]))
    if (what === 'undo') {
      const want = a.flags['--to-revision']
      const to = want ? sets.find(r => String(r.revision) === want) : sets.filter(r => r !== cur).pop()
      if (!to) return ko(want ? `error: unable to find specified revision ${want} in history` : `error: no rollout history found for deployment "${d.name}"`)
      if (to === cur) return ok(`deployment.apps/${d.name} skipped rollback (current template already matches revision ${want})`)
      d.template = to.template
      return ok(`deployment.apps/${d.name} rolled back`)
    }
    if (what === 'restart') {
      c.patchTemplate(d, { env: { ...d.template.env, 'kubectl.kubernetes.io/restartedAt': String(c.time) } })
      return ok(`deployment.apps/${d.name} restarted`)
    }
    if (c.settled(d.name)) return ok(`deployment "${d.name}" successfully rolled out`)
    const pods = c.pods.filter(p => p.owner === cur?.name && p.deletingAt === null)
    const head = `Waiting for deployment "${d.name}" rollout to finish: `
    if (pods.length < d.replicas) return ok(`${head}${pods.length} out of ${d.replicas} new replicas have been updated...`)
    const old = c.deploymentPods(d.name).length - pods.length
    if (old > 0) return ok(`${head}${old} old replicas are pending termination...`)
    return ok(`${head}${pods.filter(p => p.ready).length} of ${d.replicas} updated replicas are available...`)
  },

  cordon: (c, a) => cordon(c, a, true),
  uncordon: (c, a) => cordon(c, a, false),
}

function cordon(c: Cluster, a: Args, on: boolean): Result {
  const name = a.pos[0]?.replace(/^nodes?\//, ''), word = on ? 'cordoned' : 'uncordoned'
  if (!name) return ko('error: USAGE: cordon NODE [flags]')
  const n = c.nodes.find(n => n.name === name)
  if (!n) return notFound('nodes', name)
  if (n.unschedulable === on) return ok(`node/${name} already ${word}`)
  n.unschedulable = on
  return ok(`node/${name} ${word}`)
}

function remove(c: Cluster, kind: string, name: string): string | Result {
  if (kind === 'pods') {
    const p = c.pods.find(p => p.name === name)
    if (!p) return notFound(kind, name)
    c.deletePod(p)
    return `pod "${name}" deleted`
  }
  if (kind === 'deployments') {
    if (!c.deployments.some(d => d.name === name)) return notFound(kind, name)
    c.deleteDeployment(name)
    return `deployment.apps "${name}" deleted`
  }
  if (kind === 'replicasets') {
    if (!c.replicaSets.some(r => r.name === name)) return notFound(kind, name)
    c.deleteReplicaSet(name)
    return `replicaset.apps "${name}" deleted`
  }
  if (kind === 'services') {
    if (!c.services.some(s => s.name === name)) return notFound(kind, name)
    c.services = c.services.filter(s => s.name !== name)
    return `service "${name}" deleted`
  }
  return game(tr(`Supprimer « ${kind} » n’est pas prévu ici.`, `Deleting "${kind}" is not supported here.`))
}

const EMPTY = 'No resources found in default namespace.'
/** Avec « get all », le vrai kubectl écrit le type devant chaque nom. */
const PREFIX: Record<string, string> = { pods: 'pod/', services: 'service/', deployments: 'deployment.apps/', replicasets: 'replicaset.apps/' }

function list(c: Cluster, kind: string, a: Args, names: string[], typed = false): Result {
  const wide = (a.flags['-o'] ?? a.flags['--output']) === 'wide', show = !!a.flags['--show-labels']
  const sel = a.flags['-l'] ?? a.flags['--selector'], want = sel ? pairs(sel.split(',')) : {}
  if (!want) return ko(`error: unable to parse requirement: ${sel}`)
  let head: string[] = []
  let rows: { name: string; labels: Record<string, string>; cells: string[] }[] = []
  switch (kind) {
    case 'pods':
      head = ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE', ...(wide ? ['NODE'] : [])]
      rows = c.pods.map(p => ({ name: p.name, labels: c.labels(p), cells: [p.name, p.ready ? '1/1' : '0/1', c.statusOf(p), String(p.restarts), age(c, p.createdAt), ...(wide ? [p.node ?? '<none>'] : [])] }))
      break
    case 'deployments':
      head = ['NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE', ...(wide ? ['IMAGES'] : [])]
      rows = c.deployments.map(d => {
        const ready = c.deploymentPods(d.name).filter(p => p.ready).length
        return { name: d.name, labels: { app: d.name }, cells: [d.name, `${ready}/${d.replicas}`, String(c.active(c.currentSet(d)?.name ?? '').length), String(ready), age(c, d.createdAt), ...(wide ? [d.template.image] : [])] }
      })
      break
    case 'replicasets':
      head = ['NAME', 'DESIRED', 'CURRENT', 'READY', 'AGE', ...(wide ? ['IMAGES'] : [])]
      rows = c.replicaSets.map(r => ({ name: r.name, labels: { app: r.owner, 'pod-template-hash': r.hash }, cells: [r.name, String(r.replicas), String(c.active(r.name).length), String(c.active(r.name).filter(p => p.ready).length), age(c, r.createdAt), ...(wide ? [r.template.image] : [])] }))
      break
    case 'services':
      head = ['NAME', 'TYPE', 'CLUSTER-IP', 'PORT(S)', 'AGE', ...(wide ? ['SELECTOR'] : [])]
      rows = c.services.map(s => ({ name: s.name, labels: { app: s.name }, cells: [s.name, 'ClusterIP', s.ip, `${s.port}/TCP`, age(c, s.createdAt), ...(wide ? [labels(s.selector)] : [])] }))
      break
    case 'endpoints':
      head = ['NAME', 'ENDPOINTS', 'AGE']
      rows = c.services.map(s => ({ name: s.name, labels: { app: s.name }, cells: [s.name, addresses(c, s), age(c, s.createdAt)] }))
      break
    case 'nodes':
      head = ['NAME', 'STATUS', 'ROLES', 'AGE']
      rows = c.nodes.map(n => ({ name: n.name, labels: { 'kubernetes.io/hostname': n.name }, cells: [n.name, (n.ready ? 'Ready' : 'NotReady') + (n.unschedulable ? ',SchedulingDisabled' : ''), '<none>', age(c, n.createdAt)] }))
      break
    default:
      head = ['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE']
      rows = c.events.slice(-12).map(e => ({ name: e.object, labels: {}, cells: [age(c, e.t), e.type, e.reason, e.object, e.message] }))
  }
  for (const n of names) if (!rows.some(r => r.name === n)) return notFound(kind, n)
  rows = rows.filter(r => (!names.length || names.includes(r.name)) && Object.entries(want).every(([k, v]) => r.labels[k] === v))
  if (!rows.length) return ok(EMPTY)
  return ok(table([[...head, ...(show ? ['LABELS'] : [])], ...rows.map(r => [(typed ? PREFIX[kind] : '') + r.cells[0]!, ...r.cells.slice(1), ...(show ? [labels(r.labels)] : [])])]))
}

function addresses(c: Cluster, s: Service) {
  const l = c.endpoints(s).map(p => `10.244.${c.nodes.findIndex(n => n.name === p.node) + 1}.${2 + [...p.name].reduce((n, x) => (n * 31 + x.charCodeAt(0)) % 250, 7)}:${s.port}`)
  return l.length ? l.slice(0, 3).join(',') + (l.length > 3 ? ` + ${l.length - 3} more...` : '') : '<none>'
}
function pairs(words: string[]): Record<string, string> | null {
  const o: Record<string, string> = {}
  for (const w of words) { const i = w.indexOf('='); if (i < 1) return null; o[w.slice(0, i)] = w.slice(i + 1) }
  return Object.keys(o).length ? o : null
}
const count = (s: string) => /^\d{1,6}$/.test(s) ? Number(s) : null
const badCount = (s: string) => ko(`error: invalid argument "${s}" for "--replicas" flag: must be a non-negative integer`)
