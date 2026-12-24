import { readdirSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { NAMESPACE } from './regles.ts'

/** Marque posée sur l'espace de noms : le pont ne vide et ne supprime que ce qu'il a créé. */
export const OWNER = { 'app.kubernetes.io/managed-by': 'astreinte' }

interface Start {
  id: string
  cluster: {
    deployments?: { name: string; image: string; replicas?: number; command?: string[] }[]
    services?: { name: string; selector: Record<string, string>; port?: number }[]
  }
}
const dir = new URL('../src/levels-reels/', import.meta.url)
export const MISSIONS: Start[] = readdirSync(dir).filter(f => f.endsWith('.yaml')).sort().map(f => parse(readFileSync(new URL(f, dir), 'utf8')) as Start)

export const namespace = { apiVersion: 'v1', kind: 'Namespace', metadata: { name: NAMESPACE, labels: OWNER } }

/** Objets de départ d'une mission, avec les mêmes labels que « kubectl create deployment ». */
export function manifests(m: Start) {
  const meta = (name: string) => ({ name, namespace: NAMESPACE, labels: { app: name } })
  return {
    apiVersion: 'v1', kind: 'List', items: [
      ...(m.cluster.deployments ?? []).map(d => ({
        apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta(d.name),
        spec: {
          replicas: d.replicas ?? 1, selector: { matchLabels: { app: d.name } },
          template: {
            metadata: { labels: { app: d.name } },
            spec: { terminationGracePeriodSeconds: 5, containers: [{ name: d.image.split('/').pop()!.split(':')[0], image: d.image, ...(d.command ? { command: d.command } : {}) }] },
          },
        },
      })),
      ...(m.cluster.services ?? []).map(s => ({
        apiVersion: 'v1', kind: 'Service', metadata: meta(s.name),
        spec: { selector: s.selector, ports: [{ port: s.port ?? 80, protocol: 'TCP' }] },
      })),
    ],
  }
}
