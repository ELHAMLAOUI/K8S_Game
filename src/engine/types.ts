/** Modèle réduit des objets Kubernetes manipulés par le jeu. 1 tick = 1 seconde simulée. */
export interface Template { container: string; image: string; env: Record<string, string>; cpu: number }
export interface Deployment { name: string; replicas: number; template: Template; createdAt: number }
export interface ReplicaSet { name: string; owner: string; hash: string; template: Template; replicas: number; revision: number; createdAt: number }
export type PodStatus = 'Pending' | 'ContainerCreating' | 'Running' | 'Error' | 'CrashLoopBackOff' | 'ErrImagePull' | 'ImagePullBackOff'
export interface Pod {
  name: string; owner: string; app: string; hash: string; template: Template
  node: string | null; status: PodStatus; ready: boolean; restarts: number
  createdAt: number; since: number; deletingAt: number | null
  /** Vrai quand la readiness probe échoue : le pod tourne, sans être prêt. */
  unready?: boolean
}
export interface Service { name: string; selector: Record<string, string>; port: number; ip: string; createdAt: number }
export interface Node { name: string; ready: boolean; unschedulable: boolean; cpu: number; downSince: number | null; createdAt: number }
export interface KEvent { id: number; t: number; type: 'Normal' | 'Warning'; reason: string; object: string; from: string; message: string }
/** Comportement simulé d'une image. */
export interface ImageSpec { logs?: string[]; crash?: boolean; needsEnv?: string; crashLogs?: string[] }
export interface Traffic { service: string; rps: number; perPod: number }
export interface ClusterSpec {
  seed?: number
  warmup?: number
  nodes: { name: string; cpu?: number; unschedulable?: boolean }[]
  images: Record<string, ImageSpec>
  deployments?: { name: string; image: string; replicas?: number; cpu?: number; env?: Record<string, string> }[]
  services?: { name: string; selector: Record<string, string>; port?: number }[]
  traffic?: Traffic
}
/** Photo de l'état, sans référence vers le moteur : sert à l'écran et au ralenti. */
export interface View {
  time: number
  nodes: { name: string; ready: boolean; unschedulable: boolean }[]
  pods: { name: string; app: string; node: string | null; status: string; ready: boolean; rev: number }[]
  deployments: { name: string; desired: number; ready: number; sets: { rev: number; image: string; desired: number }[] }[]
  services: { name: string; endpoints: number }[]
  satisfaction: number | null
}
