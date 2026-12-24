import type { View } from '../engine/types'

const BAD = new Set(['Error', 'CrashLoopBackOff', 'ErrImagePull', 'ImagePullBackOff'])
type P = View['pods'][number]
const tone = (p: P) => p.status === 'Terminating' ? 'end' : BAD.has(p.status) ? 'bad' : p.ready ? 'ok' : 'wait'

export function Scene({ view, known, onPod }: { view: View; known: Set<string>; onPod?: (name: string) => void }) {
  const rolling = new Set(view.deployments.filter(d => d.sets.filter(s => s.desired > 0).length > 1).map(d => d.name))
  const pod = (p: P) => {
    const id = p.name.split('-').at(-1), status = (p.status === 'ContainerCreating' ? 'Creating' : p.status) + (rolling.has(p.app) ? `, rév. ${p.rev}` : '')
    const many = view.deployments.length > 1
    const body = <>
      {many && <small>{p.app} </small>}
      <b>{id} </b>
      <span>{status}</span>
    </>
    return onPod
      ? <button key={p.name} className={`pod ${tone(p)}`} onClick={() => onPod(p.name)}>{body}<span className="sr">. Insérer le nom du pod {p.name}, {p.ready ? 'prêt' : 'pas prêt'}</span></button>
      : <div key={p.name} className={`pod ${tone(p)}`}>{body}</div>
  }
  const waiting = view.pods.filter(p => !p.node)
  return (
    <div className="scene">
      <div className="top">
        {view.deployments.map(d => <Chain key={d.name} d={d} known={known} />)}
        {(view.satisfaction !== null || view.services.length > 0) && (
          <div className="traffic">
            {view.satisfaction !== null && <div className="meter"><span>Clients satisfaits</span><i><i className={view.satisfaction < 60 ? 'low' : ''} style={{ width: `${view.satisfaction}%` }} /></i><b>{view.satisfaction} %</b></div>}
            {view.services.map(s => <span key={s.name} className={`svc ${s.endpoints ? '' : 'none'}`}>Service {s.name} : {s.endpoints} pod{s.endpoints > 1 ? 's' : ''}</span>)}
          </div>
        )}
        {waiting.length > 0 && <div className="quay"><span>À quai, sans nœud</span>{waiting.map(pod)}</div>}
      </div>
      <div className="ships">
        {view.nodes.map(n => (
          <div key={n.name} className={`ship ${n.ready ? '' : 'down'} ${n.unschedulable ? 'closed' : ''}`}>
            <div className="stack">{view.pods.filter(p => p.node === n.name).map(pod)}</div>
            <div className="hull">{n.name}<small>{!n.ready ? 'ne répond plus' : n.unschedulable ? 'fermé' : ''}</small></div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Chain({ d, known }: { d: View['deployments'][number]; known: Set<string> }) {
  const busy = d.ready !== d.desired
  const box = (show: boolean, title: string, text: string, cls = '') => <div className={`${show ? '' : 'no'} ${cls}`}><b>{show ? title : 'Qui ?'}</b><span>{show ? text : 'à découvrir'}</span></div>
  const live = d.sets.filter(s => s.desired > 0)
  return (
    <div className="chain" role="group" aria-label={`Chaîne de contrôle de ${d.name}`}>
      {box(known.has('deployment'), d.name === 'boutique' ? 'Deployment' : d.name, `voulu ${d.desired}`)}
      <i />
      {box(known.has('replicaset'), 'ReplicaSet', live.length > 1 ? live.map(s => `rév. ${s.rev} : ${s.desired}`).join('\n') : `voulu ${live[0]?.desired ?? 0}`, busy ? 'busy' : '')}
      <i />
      {box(true, 'Pods', `prêts ${d.ready}`)}
    </div>
  )
}
