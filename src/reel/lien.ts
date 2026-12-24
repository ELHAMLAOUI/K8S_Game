import { lang, t } from '../i18n'
import type { Level } from '../game/level'
import { clean, Session } from '../game/session'
import { RealCluster, type State } from './etat'

const KEY = 'astreinte.jeton'
/** L'adresse donnée par le pont contient le jeton. Il est retiré de la barre d'adresse et oublié à la fermeture de l'onglet. */
export function takeToken(): string | null {
  const m = /^#reel=([\w-]+)$/.exec(location.hash)
  try {
    if (m) { sessionStorage.setItem(KEY, m[1]!); history.replaceState(null, '', '#reel') }
    return m?.[1] ?? sessionStorage.getItem(KEY)
  } catch { return m?.[1] ?? null }
}

export interface ClusterInfo { context: string; ssh: string | null; nodes: number }

/** Dialogue avec le pont. Les appels passent un par un : une réponse ancienne ne peut pas écraser une plus récente. */
export class Link {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private readonly token: string) {}

  private async call<T>(method: string, path: string, body?: object): Promise<T> {
    let r: Response
    try { r = await fetch(path, { method, headers: { 'x-astreinte-jeton': this.token, 'x-astreinte-langue': lang(), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }) } catch { throw new Error(t('Le pont ne répond plus. Vérifie qu’il tourne toujours dans ton terminal.', 'The bridge has stopped responding. Check that it is still running in your terminal.')) }
    const data = await r.json().catch(() => ({ error: t('Le pont ne tourne pas à cette adresse.', 'The bridge is not running at this address.') })) as T & { error?: string }
    if (!r.ok) throw new Error(data.error ?? t('Le pont a refusé la demande.', 'The bridge refused the request.'))
    return data
  }
  private serial<T>(f: () => Promise<T>): Promise<T> {
    const p = this.queue.then(f, f)
    this.queue = p.catch(() => {})
    return p
  }

  cluster() { return this.serial(() => this.call<ClusterInfo>('GET', '/api/cluster')) }
  clean() { return this.serial(() => this.call('POST', '/api/nettoyer', {})) }
  start(level: Level) {
    return this.serial(async () => {
      await this.call('POST', '/api/preparer', { mission: level.id })
      return new Session(level, new RealCluster(await this.call<State>('GET', '/api/etat')))
    })
  }
  /** Relit l'état, puis laisse le jeu vérifier l'étape. */
  refresh(s: Session, act: (f: () => void) => void) {
    return this.serial(async () => {
      const state = await this.call<State>('GET', '/api/etat')
      act(() => { (s.cluster as RealCluster).load(state); s.tick() })
    })
  }
  /** L'étape n'est vérifiée qu'avec un état lu après la commande. */
  submit(s: Session, line: string, act: (f: () => void) => void) {
    return this.serial(async () => {
      const cmd = clean(line)
      if (!cmd || s.step?.kind === 'predict') return
      const r = s.refuse(cmd) ?? await this.call<{ ok: boolean; out: string }>('POST', '/api/kubectl', { line: cmd })
      const state = await this.call<State>('GET', '/api/etat')
      act(() => { (s.cluster as RealCluster).load(state); s.complete(cmd, r) })
    })
  }
}
