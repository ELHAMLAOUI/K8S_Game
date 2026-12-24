import { useEffect, useRef, useState } from 'react'
import { TICK_MS, useGame } from '../game/store'
import { many, TOUR_APPS, version, Visit } from '../game/visite'
import { t } from '../i18n'
import type { Port, PortView, Target } from './port3d'
import { useTitleFocus } from './titre'

const APPS = Object.keys(TOUR_APPS), VIEWS: PortView[] = ['place', 'net', 'dep']
const VIEW: Record<PortView, () => string> = { place: () => t('Placement', 'Placement'), net: () => t('Réseau', 'Network'), dep: () => t('Déploiement', 'Rollout') }
const colon = () => t(' : ', ': ')
const HOME: Target = { t: 'cluster' }

/** Arrêts de la visite guidée. Le premier de chaque vue est la vue d'ensemble. */
const STOPS: Record<PortView, [Target['t'], () => string][]> = {
  place: [['cluster', () => t('le port', 'the port')], ['node', () => t('un navire', 'a ship')], ['pod', () => t('une caisse', 'a crate')], ['box', () => t('dans la caisse', 'inside the crate')], ['quay', () => t('le quai', 'the quay')], ['tower', () => t('la tour de contrôle', 'the control tower')]],
  net: [['cluster', () => t('les phares', 'the lighthouses')], ['svc', () => t('un Service', 'a Service')], ['pod', () => t('un pod éclairé', 'a pod in the light')]],
  dep: [['cluster', () => t('les commandes', 'the orders')], ['dep', () => t('un Deployment', 'a Deployment')], ['rs', () => t('un ReplicaSet', 'a ReplicaSet')]],
}
function targetOf(v: Visit, kind: Target['t'], view: PortView): Target {
  const app = view === 'place' ? 'paiement' : 'boutique', d = v.deployment(app)!
  const pods = v.cluster.pods.filter(p => p.app === app && p.node && p.deletingAt === null), pod = pods.find(p => p.ready) ?? pods[0]
  if (kind === 'node') return { t: 'node', name: 'node-1' }
  if (kind === 'pod' || kind === 'box') return pod ? { t: kind, name: pod.name } : HOME
  if (kind === 'svc' || kind === 'dep') return { t: kind, name: app }
  if (kind === 'rs') { const r = v.cluster.currentSet(d); return r ? { t: 'rs', name: r.name, app, version: version(r.template.image) } : { t: 'dep', name: app } }
  return { t: kind }
}
const VIEW_OF: Partial<Record<Target['t'], PortView>> = { svc: 'net', dep: 'dep', rs: 'dep' }
const exists = (v: Visit, s: Target) => !('name' in s) || (s.t === 'node' ? !!v.node(s.name) : s.t === 'svc' ? true : s.t === 'dep' ? !!v.deployment(s.name) : s.t === 'rs' ? !!v.set(s.name) : !!v.pod(s.name))

type Act = [label: string, run: () => void, off?: boolean]
type Link = [label: string, to: Target]
interface Info { title: string; text: string[]; cmd: string; acts: Act[]; label?: string; links: Link[]; path: Link[] }

export function VisitPage() {
  const [visit, setVisit] = useState(() => new Visit())
  const [spot, setSpot] = useState<{ view: PortView; stop: number; sel: Target }>({ view: 'place', stop: 0, sel: HOME })
  const [, redraw] = useState(0)
  const [failed, setFailed] = useState(false)
  const menu = useGame(g => g.menu)
  const canvas = useRef<HTMLCanvasElement>(null), panel = useRef<HTMLElement>(null), port = useRef<Port | null>(null)
  // L'objet regardé peut disparaître : la visite revient alors à la vue d'ensemble.
  const sel = exists(visit, spot.sel) ? spot.sel : HOME
  const { view, stop } = spot, stops = STOPS[view], stage = JSON.stringify([view, sel])

  const go = (s: Target, stop?: number) => {
    visit.ran = []
    setSpot(now => {
      const view = VIEW_OF[s.t] ?? now.view
      return { view, sel: s, stop: stop ?? (view === now.view ? now.stop : STOPS[view].findIndex(([k]) => k === s.t)) }
    })
  }
  const show = (view: PortView) => { visit.ran = []; setSpot({ view, stop: 0, sel: HOME }) }
  const act = (f: () => void) => () => { f(); redraw(n => n + 1) }
  const goRef = useRef(go)
  goRef.current = go

  useEffect(() => {
    const timer = setInterval(() => { visit.tick(); redraw(n => n + 1) }, TICK_MS)
    return () => clearInterval(timer)
  }, [visit])
  useEffect(() => {
    let gone = false, mine: Port | null = null
    import('./port3d').then(m => m.createPort(canvas.current!, s => goRef.current(s))).then(p => {
      if (gone) return p.dispose()
      port.current = mine = p
      canvas.current!.dataset.ready = 'oui'
      redraw(n => n + 1)
    }).catch(() => { if (!gone) setFailed(true) })
    return () => { gone = true; mine?.dispose(); port.current = null }
  }, [])
  useEffect(() => { port.current?.update(visit.state()) })
  const ready = !!port.current
  useEffect(() => { port.current?.look(view, sel) }, [stage, ready])
  const moved = useRef(false)
  useEffect(() => { if (moved.current) { panel.current?.scrollTo?.(0, 0); scrollTo(0, 0) } moved.current = true }, [stage])
  const title = useTitleFocus(stage)

  const info = describe(visit, view, sel, act, go), end = stop === stops.length - 1, next = VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]!
  const step = (n: number) => go(targetOf(visit, stops[n]![0], view), n)
  return (
    <>
      <header>
        <button onClick={menu}>{t('Niveaux', 'Levels')}</button>
        <h1>{t('Visite 3D du port', '3D tour of the port')}</h1>
        <button onClick={() => { setVisit(new Visit()); show('place') }}>{t('Recommencer', 'Restart')}</button>
      </header>
      <main className="visit">
        <section className="port" aria-label={t('Le port en 3D', 'The port in 3D')}>
          <canvas ref={canvas} hidden={failed} tabIndex={0} role="application" aria-label={t('Port en 3D. Flèches pour tourner, plus et moins pour zoomer. Tous les objets sont aussi dans le panneau.', '3D port. Arrow keys to turn, plus and minus to zoom. Every object is also in the panel.')} />
          {failed
            ? <p className="off">{t('La scène 3D ne peut pas s’afficher ici. Les explications et les gestes restent utilisables.', 'The 3D scene cannot be shown here. The explanations and actions still work.')}</p>
            : <div className="zoom"><button aria-label={t('Zoomer', 'Zoom in')} onClick={() => port.current?.zoom(.8)}>+</button><button aria-label={t('Dézoomer', 'Zoom out')} onClick={() => port.current?.zoom(1.25)}>−</button></div>}
          <div className="views" role="group" aria-label={t('Vue', 'View')}>{VIEWS.map(v => <button key={v} aria-pressed={v === view} onClick={() => show(v)}>{VIEW[v]()}</button>)}</div>
        </section>
        <section className="guide3d" ref={panel} aria-label={t('Explications', 'Explanations')}>
          <div className="tour">
            <button aria-label={t('Arrêt précédent', 'Previous stop')} disabled={stop === 0} onClick={() => step(stop - 1)}>←</button>
            <span>{sel.t === stops[stop]![0] ? <>{t('Arrêt', 'Stop')} {stop + 1} {t('sur', 'of')} {stops.length}{colon()}{stops[stop]![1]()}</> : t('Visite libre', 'Free tour')}</span>
            <button className="main" onClick={() => end ? show(next) : step(stop + 1)}>{end ? t(`Vue ${VIEW[next]()}`, `${VIEW[next]()} view`) : t('Suivant', 'Next')}</button>
          </div>
          <nav className="path" aria-label={t('Où je suis', 'Where I am')}>{[['Cluster', HOME] as Link, ...info.path].map(([name, to], i, all) => i < all.length - 1 ? <span key={name}><button onClick={() => go(to)}>{name}</button> ›</span> : <b key={name}>{name}</b>)}</nav>
          <h2 ref={title} tabIndex={-1}>{info.title.replace(' :', '\u00a0:')}</h2>
          {info.text.map(p => <p key={p}>{p}</p>)}
          <div><p className="note">{visit.ran.length ? t('Commande lancée', 'Command run') : t('Pour le voir dans un terminal', 'To see it in a terminal')}</p>{(visit.ran.length ? visit.ran : [info.cmd]).map(c => <code key={c}>{c}</code>)}</div>
          <p className="news" role="status">{visit.message}</p>
          {info.acts.length > 0 && <div className="row" role="group" aria-label={t('Gestes', 'Actions')}>{info.acts.map(([name, run, off]) => <button key={name} disabled={off} onClick={run}>{name}</button>)}</div>}
          {info.links.length > 0 && <div role="group" aria-label={info.label}><p className="note">{info.label}</p><div className="row">{info.links.map(([name, to]) => <button key={name} onClick={() => go(to)}>{name}</button>)}</div></div>}
          <p className="note end">{t('Cluster simulé, délais raccourcis. Glisse pour tourner, pince ou utilise la molette pour zoomer, touche un objet pour l’ouvrir.', 'Simulated cluster, shortened delays. Drag to turn, pinch or scroll to zoom, tap an object to open it.')}</p>
        </section>
      </main>
    </>
  )
}

/** Titre, explication, commande et gestes de l'objet regardé. */
function describe(v: Visit, view: PortView, sel: Target, act: (f: () => void) => () => void, go: (s: Target) => void): Info {
  const c = v.cluster, podLink = (name: string): Link => [name, { t: 'pod', name }]
  const sink = (node: string): Act => [t(`Couler ${node}`, `Sink ${node}`), act(() => v.sink(node)), !v.node(node)!.ready || v.up.length < 2]
  const big: Act = v.hasBig ? [t('Annuler le gros pod', 'Cancel the big pod'), act(() => v.noBig())] : [t('Demander un gros pod', 'Ask for a big pod'), () => { act(() => v.big())(); const { ran } = v; go({ t: 'quay' }); v.ran = ran }]
  const grow: Act = [t('Ajouter un navire', 'Add a ship'), () => { act(() => v.grow())(); go(HOME) }, c.nodes.length > 3]

  if (sel.t === 'node') {
    const n = v.node(sel.name)!, pods = v.on(n.name), free = v.free(n.name)
    return {
      title: t(`${n.name} est un nœud`, `${n.name} is a node`), cmd: `kubectl describe node ${n.name}`, path: [[n.name, sel]],
      text: n.ready
        ? [t(`Un nœud est une machine, réelle ou virtuelle. Son pont a 4 places, une par CPU. Il en reste ${free}.`, `A node is a machine, real or virtual. Its deck has 4 slots, one per CPU. ${free} left.`), t('Quand le pont est plein, le port n’y pose plus rien, même si la machine fonctionne très bien.', 'When the deck is full, the port loads nothing more on it, even if the machine works perfectly.')]
        : [t('Le nœud est NotReady : il ne répond plus. Ses pods ne sont pas déplacés : le port les abandonne et en crée d’autres ailleurs.', 'The node is NotReady: it no longer responds. Its pods are not moved: the port gives up on them and creates new ones elsewhere.'), t('Les anciens restent affichés Terminating tant que le navire ne répond pas, car personne ne peut confirmer leur arrêt.', 'The old ones stay Terminating while the ship is silent, because nobody can confirm that they stopped.')],
      acts: [n.ready ? sink(n.name) : [t('Renflouer ce navire', 'Refloat this ship'), act(() => v.refloat(n.name))]],
      label: t('À bord', 'On board'), links: pods.map(p => podLink(p.name)),
    }
  }
  if (sel.t === 'pod' || sel.t === 'box') {
    const p = v.pod(sel.name)!, places = Math.round(p.template.cpu / 1000), path: Link[] = [p.node ? [p.node, { t: 'node', name: p.node }] : [t('Quai', 'Quay'), { t: 'quay' }], [p.app, { t: 'pod', name: p.name }]]
    if (sel.t === 'box') return {
      title: t('Un conteneur dans son pod', 'A container inside its pod'), cmd: `kubectl logs ${p.name}`, path: [...path, [t('Conteneur', 'Container'), sel]], acts: [], links: [],
      text: [t(`Ce pod contient un conteneur, lancé depuis l’image ${p.template.image}. C’est le cas le plus courant.`, `This pod holds one container, started from the image ${p.template.image}. This is the most common case.`), t('Un pod peut en contenir plusieurs : ils partagent alors la même adresse IP et le même navire. Le port ne déplace jamais un conteneur seul.', 'A pod can hold several: they then share the same IP address and the same ship. The port never moves a container on its own.')],
    }
    const status = c.statusOf(p), service = v.cluster.services.find(s => s.name === p.app), set = v.set(p.owner)
    const why = status === 'Terminating' ? t('Il s’arrête. Il garde sa place jusqu’à ce que son navire confirme l’arrêt.', 'It is stopping. It keeps its slot until its ship confirms that it stopped.')
      : p.unready ? t('Il est Running, mais 0/1 prêt : son test de disponibilité échoue. Le Service ne lui envoie plus personne.', 'It is Running, but 0/1 ready: its readiness check fails. The Service no longer sends it anyone.')
      : /Pull/.test(status) ? t(`Il est en ${status} : le nœud n’arrive pas à télécharger son image.`, `It is in ${status}: the node cannot download its image.`)
      : !p.node ? t('Il est Pending : aucun navire n’a assez de place pour lui.', 'It is Pending: no ship has enough room for it.')
      : view === 'net' && p.ready && service && !v.misses(service.name) ? t('Il est prêt et porte la bonne étiquette, donc son Service lui envoie des visiteurs. Supprime-le : un autre pod prendra le relais, à une autre adresse.', 'It is ready and has the right label, so its Service sends it visitors. Delete it: another pod will take over, at another address.')
      : t('Attention au mot : la caisse entière est le pod. Le conteneur, au sens de Docker, est à l’intérieur.', 'Mind the word: the whole crate is the pod. The container, in the Docker sense, is inside.')
    return {
      title: t(`${p.app} : cette caisse est un pod`, `${p.app}: this crate is a pod`), cmd: `kubectl describe pod ${p.name}`, path,
      text: [t(`Le pod est la plus petite chose que Kubernetes place. Il a un nom, une adresse IP, et il occupe ${many(places, 'place')} sur ${p.node ?? 'un pont, dès qu’un navire peut le prendre'}.`, `A pod is the smallest thing Kubernetes places. It has a name, an IP address, and takes ${many(places, 'slot')} on ${p.node ?? 'a deck, as soon as a ship can take it'}.`), why],
      acts: [
        [t('Supprimer ce pod', 'Delete this pod'), act(() => v.kill(p)), p.deletingAt !== null],
        ...(view === 'net' && p.deletingAt === null && (p.ready || p.unready) ? [[p.unready ? t('Réparer ce pod', 'Fix this pod') : t('Mettre ce pod en panne', 'Break this pod'), act(() => v.probe(p))] as Act] : []),
      ],
      label: t('Aller voir', 'Go and see'), links: [[t('Son conteneur', 'Its container'), { t: 'box', name: p.name }],
        ...(view === 'net' && service ? [[t('Son Service', 'Its Service'), { t: 'svc', name: service.name }] as Link] : []),
        ...(view === 'dep' && set ? [[t('Son ReplicaSet', 'Its ReplicaSet'), { t: 'rs', name: set.name, app: p.app, version: version(set.template.image) }] as Link] : [])],
    }
  }
  if (sel.t === 'quay') {
    const w = v.waiting
    return {
      title: w.length ? t(`Sur le quai : ${w.length} pod${w.length > 1 ? 's' : ''} Pending`, `On the quay: ${many(w.length, 'pod')} Pending`) : t('Le quai est vide', 'The quay is empty'), cmd: 'kubectl get pods', path: [[t('Quai', 'Quay'), sel]],
      text: [w.length ? t(`Ce pod existe, mais aucun navire ne peut le prendre. Il reste ${many(v.room, 'place')} en tout, sur plusieurs ponts, et un pod ne se coupe pas en deux.`, `This pod exists, but no ship can take it. There ${v.room === 1 ? 'is' : 'are'} ${many(v.room, 'slot')} left in total, on several decks, and a pod cannot be cut in half.`) : t('Un pod attend ici tant qu’aucun navire n’a assez de place pour lui. C’est l’état Pending. Demande un gros pod pour le voir.', 'A pod waits here as long as no ship has enough room for it. This is the Pending state. Ask for a big pod to see it.'), t('Pour le débloquer : ajouter un navire, libérer de la place, ou demander moins de CPU.', 'To unblock it: add a ship, free some room, or ask for less CPU.')],
      acts: [big, grow], label: t('En attente', 'Waiting'), links: w.map(p => podLink(p.name)),
    }
  }
  if (sel.t === 'tower') return {
    title: t('La tour de contrôle est le control plane', 'The control tower is the control plane'), cmd: 'kubectl get deployments', path: [[t('Tour de contrôle', 'Control tower'), sel]], links: [],
    text: [t('Elle garde la liste de ce que tu as demandé, par exemple trois pods boutique, et la compare sans cesse à ce qui tourne.', 'It keeps the list of what you asked for, such as three boutique pods, and constantly compares it with what is running.'), t('S’il manque un pod, elle en demande un neuf. La grue montre le travail du planificateur, qui choisit le navire. Coule un navire pour les voir travailler.', 'If a pod is missing, it asks for a new one. The crane shows the work of the scheduler, which picks the ship. Sink a ship to watch them work.')],
    acts: [[t('Couler node-2', 'Sink node-2'), () => { go(HOME); act(() => v.sink('node-2'))() }, !v.node('node-2')!.ready || v.up.length < 2]],
  }
  if (sel.t === 'svc') {
    const s = v.service(sel.name), l = c.endpoints(s), off = v.misses(s.name), broken = c.pods.find(p => p.app === s.name && p.unready && p.deletingAt === null)
    return {
      title: `Service ${s.name}${colon()}${l.length ? many(l.length, t('rayon', 'beam')) : t('aucun rayon', 'no beam')}`, cmd: `kubectl get endpoints ${s.name}`, path: [[`Service ${s.name}`, sel]],
      text: [t(`Ce Service cherche les pods qui portent l’étiquette app=${s.selector.app}, et ne garde que ceux qui sont prêts. Leurs adresses sont ses endpoints.`, `This Service looks for pods with the label app=${s.selector.app}, and keeps only those that are ready. Their addresses are its endpoints.`),
        off ? t('Ici, le selector contient une faute. Le Service existe, son adresse aussi, mais il n’y a personne derrière : les visiteurs reçoivent une erreur.', 'Here, the selector has a typo. The Service exists, and so does its address, but there is nobody behind it: visitors get an error.')
          : l.length ? t('Il ne regarde ni le navire, ni la version : seulement l’étiquette et l’état prêt.', 'It looks at neither the ship nor the version: only the label and readiness.') : t('Aucun pod n’est prêt : les visiteurs reçoivent une erreur.', 'No pod is ready: visitors get an error.')],
      acts: [broken ? [t('Réparer le pod en panne', 'Fix the broken pod'), act(() => v.probe(broken))] : [t('Mettre un pod en panne', 'Break a pod'), act(() => v.probe(l[0]!)), !l.length], [off ? t('Corriger l’étiquette', 'Fix the label') : t('Casser l’étiquette', 'Break the label'), act(() => v.relabel(s.name))]],
      label: t('Ses endpoints', 'Its endpoints'), links: l.map(p => podLink(p.name)),
    }
  }
  if (sel.t === 'dep') {
    const d = v.deployment(sel.name)!, sets = c.setsOf(d.name), now = version(d.template.image), ready = c.deploymentPods(d.name).filter(p => p.ready).length, own = APPS.includes(d.name)
    const stuck = now === '9.9' && c.pods.some(p => p.app === d.name && /Pull/.test(c.statusOf(p))), moving = !c.settled(d.name) && sets.filter(r => c.active(r.name).length).length > 1
    return {
      title: `Deployment ${d.name}${colon()}${t(`${ready} sur ${d.replicas} prêt${ready > 1 ? 's' : ''}`, `${ready} of ${d.replicas} ready`)}`, cmd: `kubectl get deployment ${d.name}`, path: [[`Deployment ${d.name}`, sel]],
      text: [t(`Tu veux ${many(d.replicas, 'pod')} ${d.name} en version ${now}. Le Deployment crée un ReplicaSet par version, et c’est le ReplicaSet qui compte les caisses.`, `You want ${many(d.replicas, `${d.name} pod`)} in version ${now}. The Deployment creates one ReplicaSet per version, and the ReplicaSet counts the crates.`),
        stuck ? t('La nouvelle caisse ne démarre pas, alors le Deployment garde les anciennes. La mise à jour est bloquée, mais les visiteurs sont toujours servis.', 'The new crate does not start, so the Deployment keeps the old ones. The rollout is stuck, but visitors are still served.')
          : moving ? t('Mise à jour en cours : une caisse neuve arrive, puis une ancienne part.', 'Rollout in progress: a new crate arrives, then an old one leaves.') : t('Change la version ou le nombre, et regarde les bandes de couleur sur les ponts.', 'Change the version or the number, and watch the colored bands on the decks.')],
      acts: own ? [[t('Passer en 1.1', 'Move to 1.1'), act(() => v.roll(d.name, '1.1')), now === '1.1'], [t('Passer en 9.9 (cassée)', 'Move to 9.9 (broken)'), act(() => v.roll(d.name, '9.9')), now === '9.9'], [t('Revenir en arrière', 'Roll back'), act(() => v.undo(d.name)), sets.length < 2],
        [t('Un pod de plus', 'One more pod'), act(() => v.scale(d.name, 1)), d.replicas > 4], [t('Un pod de moins', 'One less pod'), act(() => v.scale(d.name, -1)), d.replicas < 2]] : [big],
      label: t('Ses ReplicaSets', 'Its ReplicaSets'), links: sets.map(r => [`${version(r.template.image)}${colon()}${many(c.active(r.name).length, 'pod')}`, { t: 'rs', name: r.name, app: d.name, version: version(r.template.image) }]),
    }
  }
  if (sel.t === 'rs') {
    const r = v.set(sel.name)!, pods = c.active(r.name), current = c.currentSet(v.deployment(r.owner)!) === r
    return {
      title: `ReplicaSet ${sel.version}${colon()}${many(pods.length, 'pod')}`, cmd: `kubectl describe rs ${r.name}`, path: [[`Deployment ${r.owner}`, { t: 'dep', name: r.owner }], [`ReplicaSet ${sel.version}`, sel]], acts: [],
      text: [t(`${r.name} garde le bon nombre de pods ${r.owner} en version ${sel.version}. S’il en manque un, il en crée un autre. Le nom de ses pods commence par le sien.`, `${r.name} keeps the right number of ${r.owner} pods in version ${sel.version}. If one is missing, it creates another. Its pods’ names start with its own.`),
        current ? t('C’est la version demandée. On ne modifie pas un ReplicaSet à la main : le Deployment le remettrait aussitôt comme avant.', 'This is the requested version. You do not change a ReplicaSet by hand: the Deployment would restore it right away.') : t('Cette version n’est plus demandée. Le ReplicaSet reste pour permettre un retour en arrière.', 'This version is no longer requested. The ReplicaSet stays so that you can roll back.')],
      label: t('Ses pods', 'Its pods'), links: pods.map(p => podLink(p.name)),
    }
  }
  if (view === 'net') return {
    title: t('Un phare est un Service', 'A lighthouse is a Service'), cmd: 'kubectl get services', path: [], acts: [sink('node-2')],
    text: [t('Les pods changent de nom, de navire et d’adresse IP. Un Service, lui, garde la même adresse : c’est le phare que les visiteurs cherchent.', 'Pods change name, ship and IP address. A Service keeps the same address: it is the lighthouse that visitors look for.'), t('Chaque rayon relie un Service à un pod prêt. Quand un pod disparaît, son rayon disparaît. Quand un neuf est prêt, il s’allume.', 'Each beam links a Service to a ready pod. When a pod goes away, so does its beam. When a new one is ready, it lights up.')],
    label: t('Les Services', 'The Services'), links: APPS.map(name => [name, { t: 'svc', name }]),
  }
  if (view === 'dep') return {
    title: t('Un panneau est un Deployment', 'A sign is a Deployment'), cmd: 'kubectl get deployments', path: [],
    text: [t('Un Deployment est une commande : « je veux trois pods boutique, en version 1.0 ». Tu décris le résultat, le port s’occupe des caisses.', 'A Deployment is an order: "I want three boutique pods, in version 1.0". You describe the result, the port handles the crates.'), t('La bande de couleur sur une caisse montre son ReplicaSet : une couleur par version.', 'The colored band on a crate shows its ReplicaSet: one color per version.')],
    acts: [[t('Passer boutique en 1.1', 'Move boutique to 1.1'), act(() => v.roll('boutique', '1.1')), version(v.deployment('boutique')!.template.image) === '1.1'], sink('node-2')],
    label: t('Les Deployments', 'The Deployments'), links: c.deployments.map(d => [d.name, { t: 'dep', name: d.name }]),
  }
  return {
    title: t('Le port est le cluster', 'The port is the cluster'), cmd: 'kubectl get nodes', path: [],
    text: [t(`Un cluster est un ensemble de machines qui travaillent ensemble. Ici, ${c.nodes.length} navires sont à quai, et ${many(c.pods.filter(p => p.status === 'Running' && p.deletingAt === null).length, 'pod')} tournent à bord.`, `A cluster is a set of machines that work together. Here, ${c.nodes.length} ships are docked, and ${many(c.pods.filter(p => p.status === 'Running' && p.deletingAt === null).length, 'pod')} are running on board.`), t('Tu ne choisis pas le navire : tu demandes des pods, et le port les place.', 'You do not choose the ship: you ask for pods, and the port places them.')],
    acts: [sink('node-2'), big, grow], label: t('À visiter', 'To visit'),
    links: [...c.nodes.map((n): Link => [n.name, { t: 'node', name: n.name }]), [t('Le quai', 'The quay'), { t: 'quay' }], [t('La tour de contrôle', 'The control tower'), { t: 'tower' }]],
  }
}
