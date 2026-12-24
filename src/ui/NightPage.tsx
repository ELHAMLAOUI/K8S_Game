import { useEffect, useState } from 'react'
import { APPS, FAULTS, NIGHT, type Fault, type Night } from '../game/night'
import { TICK_MS, useGame } from '../game/store'
import { t } from '../i18n'
import { Scene } from './Scene'
import { insertPod, Terminal } from './Terminal'
import { useTitleFocus } from './titre'

const KNOWN = new Set(['deployment', 'replicaset'])
const CHIPS = ['get pods', 'get deploy', 'describe pod {pod}', 'logs {pod}', 'get endpoints', 'get svc -o wide']

export function NightPage({ night }: { night: Night }) {
  const turn = useGame(g => g.turn), watch = useGame(g => g.watch), menu = useGame(g => g.menu), best = useGame(g => g.best)
  useGame(g => g.version)
  const [line, setLine] = useState('')
  const { free, over, paused } = night
  useEffect(() => {
    if (over || paused) return
    const timer = setInterval(() => turn(n => n.tick()), TICK_MS)
    return () => clearInterval(timer)
  }, [night, over, paused, turn])

  const title = useTitleFocus(String(over))
  const view = night.cluster.view(), health = Math.ceil(night.health)
  return (
    <>
      <header>
        <button onClick={menu}>{t('Niveaux', 'Levels')}</button>
        <h1>{free ? t('Bac à sable', 'Sandbox') : t('Garde de nuit', 'Night shift')}</h1>
        <button onClick={() => { watch(free); setLine('') }}>{t('Recommencer', 'Restart')}</button>
      </header>
      <main className="level">
        <section className="mission">
          {free ? <h2 ref={title} tabIndex={-1}>{t('Cluster libre', 'Free cluster')}</h2> : <>
            <p className="count">{t('Ta garde finit à 6 h', 'Your shift ends at 06:00')}</p>
            <div className="clock"><h2 ref={title} tabIndex={-1}>{over ? night.won ? t('Le jour se lève', 'The sun is rising') : t('Le cluster est tombé', 'The cluster is down') : night.clock()}</h2>{!over && <button onClick={() => turn(n => { n.paused = !n.paused })}>{paused ? t('Reprendre', 'Resume') : 'Pause'}</button>}</div>
            <div className="meter" role="meter" aria-label={t('Santé du cluster', 'Cluster health')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={health}><span>{t('Santé', 'Health')}</span><i><i className={health < 40 ? 'low' : ''} style={{ width: `${health}%` }} /></i><b>{health} %</b></div>
          </>}
          <ul className="apps" aria-label="Services">
            {Object.keys(APPS).map(a => <li key={a} className={night.down.includes(a) ? 'ko' : ''}>{a}{t(' : ', ': ')}{night.down.includes(a) ? t('dégradé', 'degraded') : t('en service', 'in service')}</li>)}
          </ul>
        </section>
        <section className="world" aria-label={t('État du cluster', 'Cluster state')}><Scene view={view} known={KNOWN} onPod={n => setLine(insertPod(line, n, view.pods.map(p => p.name)))} /></section>
        <div className="panel">
          <p className="card msg" aria-live="polite" aria-atomic="true">{night.message}</p>
          {over && <Report night={night} best={best} again={() => watch(false)} />}
          {free && <section className="card" aria-label={t('Provoquer une panne', 'Trigger a failure')}>
            <p className="note">{t('Provoquer une panne sur un service au hasard :', 'Trigger a failure on a random service:')}</p>
            <div className="row">{(Object.keys(FAULTS) as Fault[]).map(f => <button key={f} disabled={night.down.length === Object.keys(APPS).length} onClick={() => turn(n => { n.inject(f) })}>{FAULTS[f].title()}</button>)}</div>
          </section>}
          {!over && <Terminal log={night.log} chips={CHIPS} blocked={paused ? t('La garde est en pause.', 'Your shift is paused.') : ''} view={view} line={line} setLine={setLine} submit={c => turn(n => n.submit(c))} />}
          {!over && night.solved > 0 && <section className="card" aria-label={t('Pannes réglées', 'Failures fixed')}><Incidents night={night} /></section>}
        </div>
      </main>
    </>
  )
}

function Report({ night, best, again }: { night: Night; best: number; again(): void }) {
  return (
    <section className="card debrief">
      <p className="big">{night.points} {t('points', 'points')}</p>
      <p className="note">{t('Pannes réglées :', 'Failures fixed:')} {night.solved} × 10 points. {night.won ? t(`Santé restante : ${Math.round(night.health)} points.`, `Remaining health: ${Math.round(night.health)} points.`) : t(`Tu as tenu jusqu’à ${night.clock(Math.min(night.time, NIGHT.length))}.`, `You held on until ${night.clock(Math.min(night.time, NIGHT.length))}.`)} {t('Ton record :', 'Your best:')} {best}.</p>
      <Incidents night={night} />
      <div className="row"><button className="main" onClick={again}>{t('Reprendre une garde', 'Start another shift')}</button></div>
    </section>
  )
}

function Incidents({ night }: { night: Night }) {
  const list = night.incidents.filter(i => i.solved !== null || night.over)
  if (!list.length) return null
  return (
    <>
      <h3>{night.over ? t('Les pannes de la nuit', 'The night’s failures') : t('Pannes réglées', 'Failures fixed')}</h3>
      <ol className="faults">{[...list].reverse().map(i => (
        <li key={i.id}><b>{night.free ? '' : `${night.clock(i.at)}, `}{i.app}{t(' : ', ': ')}{FAULTS[i.fault].title().toLowerCase()}</b><span>{i.solved === null ? t('Non réglée', 'Not fixed') : t(`Réglée en ${i.solved - i.at} min`, `Fixed in ${i.solved - i.at} min`)}. {t('Cause :', 'Cause:')} {FAULTS[i.fault].cause()}.</span><code>{FAULTS[i.fault].fix(i.app)}</code></li>
      ))}</ol>
    </>
  )
}
