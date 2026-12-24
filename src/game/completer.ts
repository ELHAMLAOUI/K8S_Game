import { kindOf } from '../engine/kubectl'
import type { View } from '../engine/types'

const VERBS = ['get', 'describe', 'logs', 'create', 'scale', 'expose', 'delete', 'set', 'rollout', 'cordon', 'uncordon']
const NEXT: Record<string, string[]> = {
  get: ['pods', 'deployments', 'replicasets', 'services', 'nodes', 'endpoints', 'events', 'all'],
  describe: ['pod', 'deployment', 'replicaset', 'service', 'node'],
  delete: ['pod', 'deployment', 'replicaset', 'service'],
  create: ['deployment'], scale: ['deployment'], expose: ['deployment'],
  set: ['image', 'env', 'resources', 'selector'], rollout: ['status', 'history', 'undo', 'restart'],
}
type Seen = Pick<View, 'pods' | 'deployments' | 'services' | 'nodes'>

function names(kind: string | undefined, v: Seen): string[] {
  if (kind === 'pods') return v.pods.filter(p => p.status !== 'Terminating').map(p => p.name)
  if (kind === 'deployments') return v.deployments.map(d => d.name)
  if (kind === 'services' || kind === 'endpoints') return v.services.map(s => s.name)
  return kind === 'nodes' ? v.nodes.map(n => n.name) : []
}

/** Les mots possibles à cet endroit de la ligne. */
function options(before: string[], word: string, v: Seen): string[] {
  const [tool, verb, ...rest] = before
  if (!tool) return ['kubectl']
  if (tool !== 'kubectl' && tool !== 'k') return []
  if (!verb) return VERBS
  const slash = word.indexOf('/')
  if (slash > 0) return names(kindOf(word.slice(0, slash)), v).map(n => word.slice(0, slash + 1) + n)
  if (verb === 'logs') return rest.length ? [] : names('pods', v)
  if (verb === 'cordon' || verb === 'uncordon') return rest.length ? [] : names('nodes', v)
  // « set image » et « rollout undo » ont un mot de plus avant le type d'objet.
  const deep = verb === 'set' || verb === 'rollout', args = deep ? rest.slice(1) : rest
  if (!rest.length) return NEXT[verb] ?? []
  if (!args.length) return [rest[0] === 'selector' ? 'service' : 'deployment']
  return args.length === 1 ? names(kindOf(args[0]!), v) : []
}

/**
 * Ce que Tab peut faire de cette ligne. line : la ligne complétée. choices : les suites possibles, s'il faut choisir.
 * null : rien à compléter, Tab garde alors son rôle de passer à l'élément suivant.
 */
export function complete(line: string, v: Seen): { line: string } | { choices: string[] } | null {
  const word = /\S*$/.exec(line)![0]
  if (!word) return null
  const before = line.slice(0, line.length - word.length)
  const found = [...new Set(options(before.split(/\s+/).filter(Boolean), word, v))].filter(o => o.startsWith(word))
  if (!found.length || (found.length === 1 && found[0] === word)) return null
  if (found.length === 1) return { line: `${before}${found[0]} ` }
  let common = found[0]!
  for (const o of found) while (!o.startsWith(common)) common = common.slice(0, -1)
  return common.length > word.length ? { line: before + common } : { choices: found }
}
