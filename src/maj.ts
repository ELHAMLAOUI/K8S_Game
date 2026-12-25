import { useGame } from './game/store'

/**
 * Le site s'ouvre depuis sa copie hors ligne, donc parfois dans l'ancienne version, pendant que la nouvelle se télécharge.
 * Quand elle est prête, on recharge, mais seulement au menu : une partie ou une visite en cours n'est jamais interrompue.
 */
export function followUpdates(reload = () => location.reload()) {
  const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined
  if (!sw?.controller) return // première visite : la version affichée vient du réseau
  let due = false
  const tryNow = () => {
    const { session, page } = useGame.getState()
    if (!due || session || page || location.hash) return
    due = false
    reload()
  }
  sw.addEventListener('controllerchange', () => { due = true; tryNow() })
  // Au retour au menu, l'adresse se vide juste après le changement d'écran.
  useGame.subscribe(() => { if (due) setTimeout(tryNow, 100) })
}
