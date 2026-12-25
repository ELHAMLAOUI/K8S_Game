import { kindOf, tokenize, type Result } from '../engine/kubectl'
import { shellOnly } from '../engine/ligne'
import type { View } from '../engine/types'
import { t } from '../i18n'

const NEEDS_KIND = ['get', 'describe', 'delete']

/**
 * Explique une erreur fréquente de débutant, sous la sortie de kubectl qui reste inchangée.
 * Texte vide s'il n'y a rien d'utile à ajouter.
 */
export function advise(cmd: string, r: Result, view: Pick<View, 'pods' | 'deployments'>): string {
  if (r.ok || r.game || shellOnly(cmd)) return ''
  const [tool, verb, ...rest] = tokenize(cmd)
  if (!verb || (tool !== 'kubectl' && tool !== 'k')) return ''
  const words = rest.filter(w => !w.startsWith('-')), first = words[0], name = words[1] ?? first?.split('/')[1]
  const live = view.pods.filter(p => p.status !== 'Terminating')
  const podOf = (n: string) => (live.find(p => p.app === n && !p.ready) ?? live.find(p => p.app === n))?.name
  const isApp = (n: string) => view.deployments.some(d => d.name === n)
  const try_ = (c: string) => t(`Essaie : kubectl ${c}`, `Try: kubectl ${c}`)

  if (kindOf(verb)) return `${t('Il manque l’action, par exemple « get ».', 'The action is missing, for example "get".')} ${try_(`get ${[verb, ...rest].join(' ')}`)}`

  if (verb === 'logs') {
    if (!first) return t('Ajoute le nom d’un pod. « kubectl get pods » donne la liste.', 'Add the name of a pod. "kubectl get pods" lists them.')
    if (!first.includes('/') && isApp(first)) return `${t(`« ${first} » est un Deployment, pas un pod.`, `"${first}" is a Deployment, not a pod.`)} ${try_(`logs deployment/${first}`)}`
    return ''
  }

  if (verb === 'scale') {
    const app = words.map(w => w.split('/').at(-1)!).find(isApp), count = /--replicas[= ](\d+)( |$)/.exec(rest.join(' '))?.[1]
    const target = `scale deployment/${app ?? (view.deployments.length === 1 ? view.deployments[0]!.name : t('NOM', 'NAME'))}`
    if (!count) return `${t('Il manque le nombre de pods voulu, après deux tirets.', 'The desired number of pods is missing, after two dashes.')} ${try_(`${target} --replicas=${t('NOMBRE', 'NUMBER')}`)}`
    return !first || !kindOf(first.split('/')[0]!) ? `${t('Il manque le type d’objet avant le nom.', 'The type of object is missing before the name.')} ${try_(`${target} --replicas=${count}`)}` : ''
  }

  if (!NEEDS_KIND.includes(verb)) return ''
  if (!first) return `${t('Il manque le type d’objet.', 'The type of object is missing.')} ${try_(`${verb} ${verb === 'get' ? 'pods' : t('pod NOM', 'pod NAME')}`)}`
  const kind = kindOf(first.split('/')[0]!)
  if (!kind) {
    const pod = live.some(p => p.name === first) ? first : podOf(first)
    const missing = t('Il manque le type d’objet avant le nom.', 'The type of object is missing before the name.')
    // Supprimer un Deployment n'est pas la même chose que supprimer un pod : on ne choisit pas à la place du joueur.
    if (pod && (verb === 'describe' || pod === first)) return `${missing} ${try_(`${verb} pod ${pod}`)}`
    if (isApp(first)) return verb === 'get' ? `${missing} ${try_(`get deployment ${first}`)}` : missing
    return t(`« ${first} » n’est pas un type d’objet du jeu. Types utiles : pods, deployments, replicasets, services, nodes.`, `"${first}" is not a type of object in the game. Useful types: pods, deployments, replicasets, services, nodes.`)
  }
  if (kind === 'pods' && name && isApp(name) && podOf(name)) return t(`« ${name} » est un Deployment. Un pod a un nom plus long, comme « ${podOf(name)} ».`, `"${name}" is a Deployment. A pod has a longer name, such as "${podOf(name)}".`)
  return ''
}
