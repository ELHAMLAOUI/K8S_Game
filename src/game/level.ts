import { parse } from 'yaml'
import { z } from 'zod'
import { lang, overlay } from '../i18n'

/** Condition de réussite, écrite dans le YAML du niveau. Tous les champs présents doivent être vrais. */
export type Cond = {
  ran?: string; saw?: string; settled?: string; replicas?: Record<string, number>; image?: Record<string, string>
  endpoints?: Record<string, number>; satisfaction?: number; schedulable?: string; all?: Cond[]; any?: Cond[]
}
const cond: z.ZodType<Cond> = z.lazy(() => z.strictObject({
  /** Une commande acceptée depuis le début de l'étape correspond à ce motif. */
  ran: z.string().optional(),
  /** Une sortie affichée depuis le début du niveau contient ce motif. */
  saw: z.string().optional(),
  /** Ce Deployment a tous ses pods prêts, sans reste. */
  settled: z.string().optional(),
  replicas: z.record(z.string(), z.number()).optional(),
  image: z.record(z.string(), z.string()).optional(),
  endpoints: z.record(z.string(), z.number()).optional(),
  satisfaction: z.number().optional(),
  schedulable: z.string().optional(),
  all: z.array(cond).optional(),
  any: z.array(cond).optional(),
}).refine(c => Object.keys(c).length > 0, 'condition vide'))

const common = { title: z.string(), text: z.string(), enter: z.strictObject({ failNode: z.string().optional(), rps: z.number().optional() }).optional() }
const step = z.discriminatedUnion('kind', [
  /** Prédiction : aucune réponse n'est pénalisée ; chaque option a son commentaire, affiché une fois l'effet observé. */
  z.strictObject({ kind: z.literal('predict'), ...common, options: z.array(z.strictObject({ text: z.string(), after: z.string() })).min(2) }),
  z.strictObject({
    kind: z.literal('do'), ...common, done: cond, says: z.string(), hints: z.array(z.string()).min(1),
    lock: z.strictObject({ match: z.string(), says: z.string() }).optional(),
    reveal: z.array(z.enum(['deployment', 'replicaset'])).optional(),
    /** L'étape est enregistrée pour le ralenti du bilan. */
    replay: z.boolean().optional(),
    /** Commandes d'une solution de référence, utilisées par les tests. */
    solution: z.array(z.string()).min(1),
  }),
  z.strictObject({ kind: z.literal('ask'), ...common, options: z.array(z.string()).min(2), answer: z.number().int(), says: z.string(), wrong: z.string() }),
])
export const levelSchema = z.strictObject({
  id: z.string(), title: z.string(), concept: z.string(), minutes: z.number(), intro: z.string(), lab: z.string(),
  hideChain: z.boolean().optional(),
  /** Commandes refusées avant une étape (numérotée à partir de 1). Réparer trop tôt ferait disparaître la panne à étudier. */
  locks: z.array(z.strictObject({ match: z.string(), before: z.number().int(), says: z.string() })).optional(),
  chips: z.array(z.string()),
  cluster: z.strictObject({
    seed: z.number(), warmup: z.number().optional(),
    nodes: z.array(z.strictObject({ name: z.string(), cpu: z.number().optional(), unschedulable: z.boolean().optional() })).min(1),
    images: z.record(z.string(), z.strictObject({ logs: z.array(z.string()).optional(), crash: z.boolean().optional(), needsEnv: z.string().optional(), crashLogs: z.array(z.string()).optional() })),
    deployments: z.array(z.strictObject({ name: z.string(), image: z.string(), replicas: z.number().optional(), cpu: z.number().optional(), env: z.record(z.string(), z.string()).optional(), command: z.array(z.string()).optional() })).optional(),
    services: z.array(z.strictObject({ name: z.string(), selector: z.record(z.string(), z.string()), port: z.number().optional() })).optional(),
    traffic: z.strictObject({ service: z.string(), rps: z.number(), perPod: z.number() }).optional(),
  }),
  steps: z.array(step).min(2),
  explain: z.strictObject({ question: z.string(), model: z.string() }),
}).superRefine((l, ctx) => {
  l.steps.forEach((s, i) => { if (s.kind === 'ask' && !s.options[s.answer]) ctx.addIssue({ code: 'custom', message: `étape ${i + 1} : réponse hors des options` }) })
  if (l.steps.at(-1)!.kind !== 'do') ctx.addIssue({ code: 'custom', message: 'la dernière étape doit être une action' })
})
export type Level = z.infer<typeof levelSchema>
export type Step = Level['steps'][number]

export function parseLevel(text: string): Level { return levelSchema.parse(parse(text)) }

const files = import.meta.glob<string>('../levels/*.yaml', { query: '?raw', import: 'default', eager: true })
const all = (o: Record<string, string>) => Object.keys(o).sort().map(k => parseLevel(o[k]!))
const translated = (o: Record<string, string>, en: Record<string, string>) => Object.keys(o).sort().map(k => levelSchema.parse(overlay(parse(o[k]!), parse(en[k.replace(/([^/]+)$/, 'en/$1')]!))))
export const LEVELS: Level[] = all(files)
export const LEVELS_EN: Level[] = translated(files, import.meta.glob<string>('../levels/en/*.yaml', { query: '?raw', import: 'default', eager: true }))
/** Missions jouées sur un vrai cluster. « cluster » y décrit les objets que le pont crée au départ. */
const real = import.meta.glob<string>('../levels-reels/*.yaml', { query: '?raw', import: 'default', eager: true })
export const MISSIONS: Level[] = all(real)
export const MISSIONS_EN: Level[] = translated(real, import.meta.glob<string>('../levels-reels/en/*.yaml', { query: '?raw', import: 'default', eager: true }))
export const levels = () => lang() === 'fr' ? LEVELS : LEVELS_EN
export const missions = () => lang() === 'fr' ? MISSIONS : MISSIONS_EN
/** Étoiles affichées au menu. */
export const stars = (score: number) => score >= 90 ? 3 : score >= 70 ? 2 : 1
