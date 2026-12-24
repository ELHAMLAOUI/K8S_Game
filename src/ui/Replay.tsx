import { useEffect, useState } from 'react'
import type { KEvent } from '../engine/types'
import type { Frame } from '../game/session'
import { t } from '../i18n'
import { Scene } from './Scene'

const TELL: Record<string, (e: KEvent) => string> = {
  Killing: e => t(`Le conteneur du pod ${short(e)} s’arrête.`, `The container of pod ${short(e)} is stopping.`),
  SuccessfulCreate: () => t('Le ReplicaSet voit qu’il manque un pod et en crée un.', 'The ReplicaSet sees that a pod is missing and creates one.'),
  SuccessfulDelete: () => t('Le ReplicaSet voit un pod en trop et le retire.', 'The ReplicaSet sees an extra pod and removes it.'),
  Scheduled: e => t(`Le scheduler place le pod ${short(e)} sur ${e.message.split(' ').at(-1)}.`, `The scheduler places pod ${short(e)} on ${e.message.split(' ').at(-1)}.`),
  Started: e => t(`Le kubelet démarre le conteneur du pod ${short(e)}.`, `The kubelet starts the container of pod ${short(e)}.`),
  ScalingReplicaSet: e => `${t('Le Deployment change le nombre de pods voulus d’un ReplicaSet :', 'The Deployment changes the desired number of pods of a ReplicaSet:')} ${e.message.match(/from (\d+) to (\d+)/)?.slice(1).join(' → ')}.`,
  NodeNotReady: e => t(`Le nœud ${e.object.split('/')[1]} ne répond plus.`, `Node ${e.object.split('/')[1]} has stopped responding.`),
  TaintManagerEviction: e => t(`Le pod ${short(e)} est évincé du nœud en panne.`, `Pod ${short(e)} is evicted from the failed node.`),
  FailedScheduling: e => t(`Le scheduler ne trouve aucun nœud pour le pod ${short(e)}.`, `The scheduler finds no node for pod ${short(e)}.`),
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
    const timer = setTimeout(() => setAt(at + 1), 1600)
    return () => clearTimeout(timer)
  }, [play, at, end])
  const f = steps[at]
  if (!f || end < 1) return null
  const lines = [...new Set(f.events.map(e => TELL[e.reason]?.(e)).filter(Boolean))]
  return (
    <section className="replay" aria-label={t('Ralenti', 'Slow motion')}>
      <h2>{t('Le ralenti', 'Slow motion')}</h2>
      <p>{t('Revois image par image ce que le cluster a fait.', 'Go through what the cluster did, frame by frame.')}</p>
      <Scene view={f.view} known={new Set(['deployment', 'replicaset'])} />
      <div className="card">
        <p className="caption" aria-live="polite">{lines.length ? lines.join(' ') : at === 0 ? t('Avant ton action.', 'Before your action.') : t('Le cluster suit son cours.', 'The cluster carries on.')}</p>
        <div className="scrub">
          <button className="main" onClick={() => { if (at >= end) setAt(0); setPlay(!play) }}>{play ? 'Pause' : t('Lire', 'Play')}</button>
          <input type="range" id="scrub" aria-label={t('Position du ralenti', 'Position in the replay')} min={0} max={end} value={at} onChange={e => { setPlay(false); setAt(Number(e.target.value)) }} />
          <span>{at + 1} / {end + 1}</span>
        </div>
      </div>
    </section>
  )
}
