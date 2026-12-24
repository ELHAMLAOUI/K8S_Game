import { Cluster } from '../engine/cluster'
import type { Pod, Service, Template, View } from '../engine/types'

/** Champs utilisés dans la réponse de « kubectl get … -o json ». */
interface Obj {
  kind: string
  metadata: { name: string; uid?: string; generation?: number; labels?: Record<string, string>; annotations?: Record<string, string>; deletionTimestamp?: string; ownerReferences?: { kind: string; name: string }[] }
  spec?: { replicas?: number; nodeName?: string; unschedulable?: boolean; selector?: unknown; ports?: { port: number }[]; clusterIP?: string; template?: { spec: { containers: Container[] } }; containers?: Container[] }
  status?: { phase?: string; reason?: string; observedGeneration?: number; updatedReplicas?: number; conditions?: { type: string; status: string }[]; containerStatuses?: ContainerStatus[] }
  endpoints?: { conditions?: { ready?: boolean }; targetRef?: { kind: string; name: string } }[]
}
interface Container { name: string; image: string }
interface ContainerStatus { restartCount: number; state?: { waiting?: { reason?: string }; terminated?: { reason?: string }; running?: object } }
export interface State { items: Obj[] }

const ready = (o: Obj) => !!o.status?.conditions?.some(c => c.type === 'Ready' && c.status === 'True')
const owner = (o: Obj, kind: string) => o.metadata.ownerReferences?.find(r => r.kind === kind)?.name
const template = (c?: Container): Template => ({ container: c?.name ?? '', image: c?.image ?? '', env: {}, cpu: 0 })
/** Même colonne STATUS que « kubectl get pods ». */
function status(p: Obj): string {
  if (p.metadata.deletionTimestamp) return 'Terminating'
  const s = p.status?.containerStatuses?.[0]?.state
  return s?.waiting?.reason ?? s?.terminated?.reason ?? p.status?.reason ?? p.status?.phase ?? 'Pending'
}

/** Image d'un vrai cluster, dans la forme du simulateur : l'écran et les règles du jeu ne voient pas la différence. */
export class RealCluster extends Cluster {
  private shown = new Map<string, string>()
  private up = new Set<string>()
  private slices = new Map<string, Set<string>>()

  constructor(state?: State) {
    super({ nodes: [], images: {}, warmup: 0 })
    if (state) this.load(state)
  }

  load({ items }: State) {
    const of = (kind: string) => items.filter(i => i.kind === kind)
    const sets = of('ReplicaSet')
    this.nodes = of('Node').map(n => ({ name: n.metadata.name, ready: ready(n), unschedulable: !!n.spec?.unschedulable, cpu: 0, downSince: null, createdAt: 0 }))
    this.deployments = of('Deployment').map(d => ({ name: d.metadata.name, replicas: d.spec?.replicas ?? 1, template: template(d.spec?.template?.spec.containers[0]), createdAt: 0 }))
    this.replicaSets = sets.map(r => ({
      name: r.metadata.name, owner: owner(r, 'Deployment') ?? r.metadata.name, hash: r.metadata.labels?.['pod-template-hash'] ?? '', template: template(r.spec?.template?.spec.containers[0]),
      replicas: r.spec?.replicas ?? 0, revision: Number(r.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? 1), createdAt: 0,
    }))
    const pods = of('Pod')
    this.shown = new Map(pods.map(p => [p.metadata.name, status(p)]))
    this.pods = pods.map((p): Pod => {
      const rs = owner(p, 'ReplicaSet') ?? '', ending = !!p.metadata.deletionTimestamp
      return {
        name: p.metadata.name, owner: rs, app: this.replicaSets.find(r => r.name === rs)?.owner ?? p.metadata.labels?.app ?? p.metadata.name, hash: p.metadata.labels?.['pod-template-hash'] ?? '',
        template: template(p.spec?.containers?.[0]), node: p.spec?.nodeName ?? null, status: ready(p) ? 'Running' : 'Pending', ready: ready(p) && !ending,
        restarts: p.status?.containerStatuses?.[0]?.restartCount ?? 0, createdAt: 0, since: 0, deletingAt: ending ? 0 : null,
      }
    })
    this.services = of('Service').map(s => ({ name: s.metadata.name, selector: (s.spec?.selector ?? {}) as Record<string, string>, port: s.spec?.ports?.[0]?.port ?? 0, ip: s.spec?.clusterIP ?? '', createdAt: 0 }))
    this.slices = new Map()
    for (const e of of('EndpointSlice')) {
      const name = e.metadata.labels?.['kubernetes.io/service-name'] ?? '', set = this.slices.get(name) ?? new Set<string>()
      for (const x of e.endpoints ?? []) if (x.conditions?.ready !== false && x.targetRef?.kind === 'Pod') set.add(x.targetRef.name)
      this.slices.set(name, set)
    }
    // Un Deployment est à jour quand son contrôleur a vu la dernière demande et remplacé tous les pods.
    this.up = new Set(of('Deployment').filter(d => (d.status?.observedGeneration ?? 0) >= (d.metadata.generation ?? 0) && (d.status?.updatedReplicas ?? 0) === (d.spec?.replicas ?? 1)).map(d => d.metadata.name))
  }

  /** Le vrai cluster avance tout seul. */
  override tick() { this.time++ }
  override statusOf(p: Pod) { return this.shown.get(p.name) ?? 'Pending' }
  override endpoints(s: Service) { const on = this.slices.get(s.name); return this.pods.filter(p => on?.has(p.name)) }
  override settled(name: string) {
    const d = this.deployments.find(d => d.name === name), pods = this.deploymentPods(name)
    return !!d && this.up.has(name) && pods.length === d.replicas && pods.every(p => p.ready)
  }
  override view(): View {
    const v = super.view()
    // Les anciens ReplicaSets, gardés à zéro par Kubernetes, ne sont pas affichés.
    return { ...v, deployments: v.deployments.map(d => { const sets = this.setsOf(d.name); return { ...d, sets: sets.filter(r => r.replicas > 0 || r === sets.at(-1)).map(r => ({ rev: r.revision, image: r.template.image, desired: r.replicas })) } }) }
  }
}
