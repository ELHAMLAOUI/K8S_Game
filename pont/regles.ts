/**
 * Règles du pont : ce qu'une ligne tapée dans le jeu a le droit de devenir.
 * Tout ce qui n'est pas explicitement autorisé est refusé. Aucune ligne ne passe par un shell local.
 */
import { shellOnly } from '../src/engine/ligne.ts'
import { t } from '../src/i18n.ts'

export const NAMESPACE = 'astreinte'

export type Verdict = { ok: true; args: string[] } | { ok: false; why: string }
const no = (why: string): Verdict => ({ ok: false, why })

const KINDS: Record<string, string> = {}
for (const [kind, ...names] of [
  ['pods', 'pod', 'po'], ['deployments', 'deployment', 'deploy', 'deployments.apps', 'deployment.apps'],
  ['replicasets', 'replicaset', 'rs', 'replicasets.apps', 'replicaset.apps'], ['services', 'service', 'svc'],
  ['endpoints', 'endpoint', 'ep'], ['endpointslices', 'endpointslice'], ['events', 'event', 'ev'], ['nodes', 'node', 'no'], ['all'],
]) for (const n of [kind!, ...names]) KINDS[n] = kind!

const READ = ['pods', 'deployments', 'replicasets', 'services', 'endpoints', 'endpointslices', 'events', 'nodes', 'all']
const APPS = ['deployments', 'replicasets']
/** Ce que chaque commande peut viser. */
const VERBS: Record<string, string[]> = {
  get: READ,
  describe: READ.filter(k => k !== 'all'),
  logs: ['pods', 'deployments'],
  delete: ['pods', 'deployments', 'replicasets', 'services'],
  scale: APPS,
  expose: ['pods', 'deployments'],
  'create deployment': [],
  'set image': ['deployments'], 'set env': ['deployments'], 'set resources': ['deployments'], 'set selector': ['services'],
  'rollout status': ['deployments'], 'rollout history': ['deployments'], 'rollout undo': ['deployments'], 'rollout restart': ['deployments'],
}

/** Options acceptées. true : l'option attend une valeur. */
const FLAGS: Record<string, boolean> = {
  '-o': true, '--output': true, '-l': true, '--selector': true, '--show-labels': false, '--sort-by': true,
  '--replicas': true, '--image': true, '--port': true, '--target-port': true, '--name': true, '--type': true,
  '--to-revision': true, '--revision': true, '--requests': true, '--limits': true,
  '-p': false, '--previous': false, '-c': true, '--container': true, '--tail': true, '--since': true, '--all': false,
}
/** Certains formats de sortie lisent un fichier de la machine : seuls ceux-ci passent. */
const OUTPUT = /^(wide|yaml|json|name|jsonpath=[^@].*)$/

/** Découpe une ligne en mots, en respectant les guillemets. */
export function words(line: string): string[] {
  return [...line.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(m => m[0].replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b))
}

export function check(line: string): Verdict {
  if (line.length > 500 || /[\0-\x1f\x7f]/.test(line)) return no(t('Commande trop longue ou illisible.', 'Command too long or unreadable.'))
  const shell = shellOnly(line)
  if (shell) return no(shell)
  const all = words(line)
  if (all[0] !== 'kubectl' && all[0] !== 'k') return no(t('Les commandes commencent par « kubectl » (ou « k »).', 'Commands start with "kubectl" (or "k").'))

  const pos: string[] = [], flags: string[] = []
  for (let i = 1; i < all.length; i++) {
    const w = all[i]!
    if (!w.startsWith('-')) { pos.push(w); continue }
    const eq = w.indexOf('='), name = eq > 0 ? w.slice(0, eq) : w
    const inline = eq > 0 ? w.slice(eq + 1) : /^-[onlc]./.test(w) && !w.startsWith('--') ? w.slice(2) : undefined
    const flag = inline !== undefined && eq < 0 ? w.slice(0, 2) : name
    if (flag === '-n' || flag === '--namespace') {
      const ns = inline ?? all[++i]
      if (ns !== NAMESPACE) return no(t(`Le jeu travaille seulement dans l’espace de noms « ${NAMESPACE} ».`, `The game only works in the "${NAMESPACE}" namespace.`))
      continue
    }
    if (flag === '-w' || flag === '--watch' || (flag === '-f' && pos[0] === 'logs') || flag === '--follow') return no(t(`Pas besoin de « ${flag} » : le cluster est affiché en direct.`, `No need for "${flag}": the cluster is shown live.`))
    if (!Object.hasOwn(FLAGS, flag)) return no(t(`L’option « ${flag} » n’est pas autorisée depuis le jeu.`, `The option "${flag}" is not allowed from the game.`))
    if (!FLAGS[flag]) {
      if (inline !== undefined && inline !== 'true' && inline !== 'false') return no(t(`Valeur inattendue pour « ${flag} ».`, `Unexpected value for "${flag}".`))
      flags.push(inline === undefined ? flag : `${flag}=${inline}`)
      continue
    }
    const value = inline ?? all[++i]
    if (value === undefined) return no(t(`L’option « ${flag} » attend une valeur.`, `The option "${flag}" needs a value.`))
    if ((flag === '-o' || flag === '--output') && !OUTPUT.test(value)) return no(t('Formats de sortie autorisés : wide, yaml, json, name, jsonpath=…', 'Allowed output formats: wide, yaml, json, name, jsonpath=…'))
    flags.push(flag.startsWith('--') ? `${flag}=${value}` : `${flag}${value}`)
  }

  const [first, second] = pos
  if (!first || first === 'help') return no(t('Commandes autorisées : get, describe, logs, create deployment, expose, scale, delete, set, rollout.', 'Allowed commands: get, describe, logs, create deployment, expose, scale, delete, set, rollout.'))
  const two = `${first} ${second ?? ''}`
  const verb = Object.hasOwn(VERBS, first) ? first : two === 'create deploy' ? 'create deployment' : Object.hasOwn(VERBS, two) ? two : null
  if (!verb) return no(t(`« ${second && ['create', 'set', 'rollout'].includes(first) ? two : first} » n’est pas autorisé depuis le jeu. Utilise ton propre terminal pour le reste.`, `"${second && ['create', 'set', 'rollout'].includes(first) ? two : first}" is not allowed from the game. Use your own terminal for the rest.`))
  const rest = pos.slice(verb.split(' ').length)

  if (verb === 'create deployment') {
    // L'image et les options suffisent ici ; une commande de conteneur passerait par « -- », refusé plus haut.
  } else if (verb === 'logs') {
    const kind = rest[0]?.includes('/') ? KINDS[rest[0].split('/')[0]!] : 'pods'
    if (!kind || !VERBS.logs!.includes(kind)) return no(t('« logs » attend un pod, ou deployment/nom.', '"logs" expects a pod, or deployment/name.'))
  } else {
    // « type nom », « type/nom » ou « type1,type2 ». Après le type, les mots « type/nom » sont vérifiés aussi.
    const kinds = rest.filter((w, i) => i === 0 || (w.includes('/') && !w.includes('='))).flatMap(w => w.split('/')[0]!.split(','))
    if (!kinds.length) return no(t('Précise un type d’objet, par exemple « pods ».', 'Give a type of object, for example "pods".'))
    for (const k of kinds) {
      const kind = Object.hasOwn(KINDS, k) ? KINDS[k]! : null
      if (!kind || !VERBS[verb]!.includes(kind)) return no(t(`« ${verb} ${k} » n’est pas autorisé depuis le jeu.`, `"${verb} ${k}" is not allowed from the game.`))
    }
  }

  // Ces deux commandes attendraient sinon la fin de l'opération, sans rien afficher.
  if (verb === 'delete') flags.push('--wait=false')
  if (verb === 'rollout status') flags.push('--timeout=20s')
  return { ok: true, args: [...verb.split(' '), ...rest, ...flags] }
}

/** Machine SSH : « machine » ou « utilisateur@machine ». Un nom qui commence par « - » deviendrait une option de ssh. */
export const isHost = (s: string) => /^([A-Za-z0-9_][\w.-]*@)?[A-Za-z0-9][A-Za-z0-9.-]*$/.test(s)
/** Le shell distant relit la commande : chaque mot est mis entre apostrophes. */
export const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

export interface Target { context?: string; ssh?: string; port?: string; kubectl: string }
/** Programme et arguments à lancer, sans shell local. */
export function command(t: Target, args: string[]): [string, string[]] {
  const full = [...(t.context ? [`--context=${t.context}`] : []), ...args]
  if (!t.ssh) return [t.kubectl, full]
  // BatchMode : pas de question de mot de passe. L'identité de la machine doit déjà être connue.
  return ['ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', ...(t.port ? ['-p', t.port] : []), t.ssh, [t.kubectl, ...full].map(quote).join(' ')]]
}
