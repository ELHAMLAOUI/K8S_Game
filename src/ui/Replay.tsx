import { useEffect, useState } from 'react'
import type { KEvent } from '../engine/types'
import type { Frame } from '../game/session'
import { Scene } from './Scene'

const FR: Record<string, (e: KEvent) => string> = {
  Killing: e => `Le conteneur du pod ${short(e)} s’arrête.`,
  SuccessfulCreate: () => 'Le ReplicaSet voit qu’il manque un pod et en crée un.',
  SuccessfulDelete: () => 'Le ReplicaSet voit un pod en trop et le retire.',
  Scheduled: e => `Le scheduler place le pod ${short(e)} sur ${e.message.split(' ').at(-1)}.`,
  Started: e => `Le kubelet démarre le conteneur du pod ${short(e)}.`,
  ScalingReplicaSet: e => `Le Deployment règle un ReplicaSet : ${e.message.match(/from (\d+) to (\d+)/)?.slice(1).join(' → ')} pod(s).`,
  NodeNotReady: e => `Le nœud ${e.object.split('/')[1]} ne répond plus.`,
  TaintManagerEviction: e => `Le pod ${short(e)} est évincé du nœud en panne.`,
  FailedScheduling: e => `Le scheduler ne trouve aucun nœud pour le pod ${short(e)}.`,
}
const short = (e: KEvent) => e.object.split('-').at(-1)

export function Replay({ frames }: { frames: Frame[] }) {
  // Les instants où rien n'a changé sont sautés.
  const [steps] = useState(() => frames.filter((f, i) => i === 0 || f.events.length || JSON.stringify({ ...f.view, time: 0 }) !== JSON.stringify({ ...frames[i - 1]!.view, time: 0 })))
  const [at, setAt] = useState(0)
  const [play, setPlay] = useState(false)
  const end = steps.length - 1
  useEffect(() => {
    if (!play) return
    if (at >= end) { setPlay(false); return }
    const t = setTimeout(() => setAt(at + 1), 1600)
    return () => clearTimeout(t)
  }, [play, at, end])
  const f = steps[at]
  if (!f || end < 1) return null
  const lines = [...new Set(f.events.map(e => FR[e.reason]?.(e)).filter(Boolean))]
  return (
    <section className="replay" aria-label="Ralenti">
      <h2>Le ralenti</h2>
      <p>Revois image par image ce que le cluster a fait.</p>
      <Scene view={f.view} known={new Set(['deployment', 'replicaset'])} />
      <div className="card">
        <p className="caption" aria-live="polite">{lines.length ? lines.join(' ') : at === 0 ? 'Avant ton action.' : 'Le cluster suit son cours.'}</p>
        <div className="scrub">
          <button className="main" onClick={() => { if (at >= end) setAt(0); setPlay(!play) }}>{play ? 'Pause' : 'Lire'}</button>
          <input type="range" id="scrub" aria-label="Position du ralenti" min={0} max={end} value={at} onChange={e => { setPlay(false); setAt(Number(e.target.value)) }} />
          <span>{at + 1} / {end + 1}</span>
        </div>
      </div>
    </section>
  )
}
