/**
 * Pont entre le jeu et un vrai cluster. À lancer avec « npm run reel ».
 * Il sert le jeu sur 127.0.0.1 et traduit les commandes tapées en appels à kubectl, en local ou par SSH.
 */
import { spawn } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { setLang, t } from '../src/i18n.ts'
import { manifests, MISSIONS, namespace, OWNER } from './missions.ts'
import { check, command, isHost, NAMESPACE, type Target } from './regles.ts'

export interface Output { code: number; out: string; err: string }
export type Exec = (args: string[], input?: string) => Promise<Output>

const LIMIT = 4 * 1024 * 1024
export const executor = (target: Target): Exec => (args, input) => new Promise(done => {
  const [bin, argv] = command(target, args)
  const p = spawn(bin, argv, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let out = '', err = '', over = false
  const add = (s: string) => { if (out.length + err.length + s.length > LIMIT) { over = true; p.kill() } return over ? '' : s }
  p.stdout.setEncoding('utf8').on('data', (s: string) => { out += add(s) })
  p.stderr.setEncoding('utf8').on('data', (s: string) => { err += add(s) })
  const timer = setTimeout(() => { err += t('\nLe cluster n’a pas répondu à temps.', '\nThe cluster did not answer in time.'); p.kill() }, 40_000)
  p.on('error', e => { clearTimeout(timer); done({ code: 127, out: '', err: (e as NodeJS.ErrnoException).code === 'ENOENT' ? t(`Programme introuvable : ${bin}`, `Program not found: ${bin}`) : e.message }) })
  p.on('close', code => { clearTimeout(timer); done({ code: over ? 1 : code ?? 1, out, err: over ? t('Sortie trop longue.', 'Output too long.') : err }) })
  p.stdin.on('error', () => { /* le programme s'est arrêté avant de tout lire */ })
  p.stdin.end(input ?? '')
})

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json' }

export interface Options { exec: Exec; token: string; dist: string; label: { context: string; ssh: string | null } }
export function bridge({ exec, token, dist, label }: Options): Server {
  const inNs = ['-n', NAMESPACE]
  const must = async (args: string[], input?: string) => { const r = await exec(args, input); if (r.code) throw new Error(r.err.trim() || r.out.trim() || t('kubectl a échoué.', 'kubectl failed.')); return r.out }
  /** absent, ours, closing (suppression en cours) ou foreign : un espace de noms « astreinte » créé par quelqu'un d'autre n'est jamais touché. */
  const owner = async () => {
    const raw = await must(['get', 'namespace', NAMESPACE, '--ignore-not-found', '-o', 'json'])
    if (!raw.trim()) return 'absent'
    const { labels = {}, deletionTimestamp } = (JSON.parse(raw) as { metadata: { labels?: Record<string, string>; deletionTimestamp?: string } }).metadata
    return !Object.entries(OWNER).every(([k, v]) => labels[k] === v) ? 'foreign' : deletionTimestamp ? 'closing' : 'ours'
  }
  const guard = async () => { const o = await owner(); if (o === 'foreign') throw new Error(t(`Un espace de noms « ${NAMESPACE} » existe déjà sur ce cluster et n’a pas été créé par le jeu. Le jeu n’y touche pas.`, `A namespace named "${NAMESPACE}" already exists on this cluster and was not created by the game. The game leaves it alone.`)); return o }

  const api: Record<string, (body: Record<string, unknown>) => Promise<unknown>> = {
    'GET /api/etat': async () => JSON.parse(await must([...inNs, 'get', 'nodes,deployments,replicasets,pods,services,endpointslices.discovery.k8s.io', '-o', 'json'])),
    'GET /api/cluster': async () => ({ ...label, nodes: (await must(['get', 'nodes', '-o', 'name'])).trim().split('\n').filter(Boolean).length }),
    'POST /api/kubectl': async ({ line }) => {
      const v = check(String(line ?? ''))
      if (!v.ok) return { ok: false, out: `[${t('jeu', 'game')}] ${v.why}` }
      if (await guard() !== 'ours') throw new Error(t('La mission n’est plus sur le cluster. Recommence-la.', 'The mission is no longer on the cluster. Restart it.'))
      const r = await exec([...inNs, ...v.args])
      return { ok: r.code === 0, out: [r.out.trimEnd(), r.err.trimEnd()].filter(Boolean).join('\n') }
    },
    'POST /api/preparer': async ({ mission }) => {
      const m = MISSIONS.find(m => m.id === mission)
      if (!m) throw new Error(t('Mission inconnue.', 'Unknown mission.'))
      const before = await guard()
      if (before === 'ours') await must([...inNs, 'delete', 'deployments,replicasets,services,pods', '--all', '--ignore-not-found', '--timeout=35s'])
      if (before === 'closing') await must(['wait', '--for=delete', `namespace/${NAMESPACE}`, '--timeout=35s'])
      if (before !== 'ours') await must(['create', '-f', '-'], JSON.stringify(namespace))
      const list = manifests(m)
      if (list.items.length) await must(['create', '-f', '-'], JSON.stringify(list))
      return { ok: true }
    },
    'POST /api/nettoyer': async () => {
      if (await guard() === 'ours') await must(['delete', 'namespace', NAMESPACE, '--wait=false'])
      return { ok: true }
    },
  }

  const root = resolve(dist)
  const secret = Buffer.from(token)
  const allowed = (req: IncomingMessage) => { const got = Buffer.from(String(req.headers['x-astreinte-jeton'] ?? '')); return got.length === secret.length && timingSafeEqual(got, secret) }
  const send = (res: ServerResponse, code: number, body: unknown) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))

  return createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff').setHeader('referrer-policy', 'no-referrer').setHeader('x-frame-options', 'DENY')
    // Un autre site ne doit pas pouvoir atteindre le pont en faisant pointer son nom vers 127.0.0.1.
    const port = (req.socket.address() as { port?: number }).port, host = req.headers.host
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, { error: t('Adresse refusée.', 'Address refused.') })
    const path = new URL(req.url ?? '/', 'http://x').pathname

    if (path.startsWith('/api/')) {
      const l = req.headers['x-astreinte-langue']
      if (l === 'fr' || l === 'en') setLang(l)
      if (!allowed(req)) return send(res, 401, { error: t('Jeton absent ou périmé. Rouvre l’adresse affichée par le pont.', 'Missing or expired token. Open the address shown by the bridge again.') })
      const f = api[`${req.method} ${path}`]
      if (!f) return send(res, 404, { error: t('Inconnu.', 'Unknown.') })
      try {
        let raw = ''
        for await (const part of req.setEncoding('utf8')) { raw += part; if (raw.length > 5000) return send(res, 413, { error: t('Trop long.', 'Too long.') }) }
        const body: unknown = raw ? JSON.parse(raw) : {}
        return send(res, 200, await f(body && typeof body === 'object' ? body as Record<string, unknown> : {}))
      } catch (e) { return send(res, 502, { error: e instanceof Error ? e.message : String(e) }) }
    }

    // Pas de mode hors ligne ici : une copie gardée par le navigateur masquerait les mises à jour.
    if (path === '/registerSW.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end('')
    let file: string
    try { file = resolve(join(root, path === '/' ? 'index.html' : decodeURIComponent(path))) } catch { return send(res, 400, { error: t('Adresse illisible.', 'Unreadable address.') }) }
    if (path === '/sw.js' || !file.startsWith(root + sep) || !existsSync(file) || !extname(file)) return send(res, 404, { error: t('Inconnu.', 'Unknown.') })
    return res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
  })
}

const HELP = () => t(`Usage : npm run reel -- [options]

  --context NOM          contexte kubectl à utiliser (par défaut : le contexte actif)
  --ssh UTILISATEUR@HÔTE  lancer kubectl sur cette machine, par SSH
  --ssh-port PORT        port SSH, si ce n'est pas 22
  --kubectl CHEMIN       programme kubectl (par défaut : kubectl)
  --port PORT            port local du jeu (par défaut : 4180)`, `Usage: npm run reel -- [options]

  --context NAME         kubectl context to use (default: the current context)
  --ssh USER@HOST        run kubectl on that machine, over SSH
  --ssh-port PORT        SSH port, if it is not 22
  --kubectl PATH         kubectl program (default: kubectl)
  --port PORT            local port of the game (default: 4180)`)

async function main() {
  const { values: o } = parseArgs({ options: { context: { type: 'string' }, ssh: { type: 'string' }, 'ssh-port': { type: 'string' }, kubectl: { type: 'string', default: 'kubectl' }, port: { type: 'string', default: '4180' }, help: { type: 'boolean', short: 'h' } } })
  if (o.help) return console.log(HELP())
  const fail = (s: string) => { console.error(s); process.exitCode = 1 }
  if (o.ssh !== undefined && !isHost(o.ssh)) return fail(t(`Machine SSH invalide : ${o.ssh}`, `Invalid SSH machine: ${o.ssh}`))
  if (o['ssh-port'] !== undefined && !/^\d{1,5}$/.test(o['ssh-port'])) return fail(t('Port SSH invalide.', 'Invalid SSH port.'))
  if (!/^\d{1,5}$/.test(o.port)) return fail(t('Port invalide.', 'Invalid port.'))
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  if (!existsSync(join(dist, 'index.html'))) return fail(t('Le jeu n’est pas construit. Lance « npm run build » d’abord.', 'The game is not built. Run "npm run build" first.'))

  const base: Target = { kubectl: o.kubectl, ssh: o.ssh, port: o['ssh-port'] }
  // Le contexte est figé au démarrage : en changer dans un autre terminal ne détourne pas la partie.
  let context = o.context
  if (!context) {
    const r = await executor(base)(['config', 'current-context'])
    if (r.code) return fail(`${t('Aucun cluster trouvé.', 'No cluster found.')}\n${r.err.trim()}`)
    context = r.out.trim()
  }
  const exec = executor({ ...base, context })
  const r = await exec(['get', 'nodes'])
  if (r.code) return fail(`${t(`Le cluster « ${context} » ne répond pas.`, `The cluster "${context}" is not responding.`)}\n${r.err.trim()}`)

  const token = randomBytes(24).toString('base64url')
  const server = bridge({ exec, token, dist, label: { context, ssh: o.ssh ?? null } })
  server.on('error', e => fail((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? t(`Le port ${o.port} est déjà pris. Choisis-en un autre avec --port.`, `Port ${o.port} is already in use. Pick another one with --port.`) : e.message))
  server.listen(Number(o.port), '127.0.0.1', () => console.log(`
${t('Cluster :', 'Cluster:')} ${context}${o.ssh ? t(`, par SSH sur ${o.ssh}`, `, over SSH on ${o.ssh}`) : ''}
${t(`Le jeu ne travaille que dans l’espace de noms « ${NAMESPACE} ».`, `The game only works in the "${NAMESPACE}" namespace.`)}

${t('Ouvre cette adresse, réservée à toi :', 'Open this address, meant for you only:')}
  http://127.0.0.1:${o.port}/#reel=${token}

${t('Ctrl+C pour arrêter.', 'Ctrl+C to stop.')}`))
}
// Sous Windows, le même fichier peut s'écrire C:\… ou c:\…
const same = (a: string, b: string) => realpathSync.native(a).toLowerCase() === realpathSync.native(b).toLowerCase()
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url.startsWith('file:') && same(process.argv[1], fileURLToPath(import.meta.url))) await main()
