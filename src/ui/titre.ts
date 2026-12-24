import { useEffect, useRef } from 'react'

/**
 * Place le focus sur le titre quand l'écran ou l'étape change et que l'élément actif a disparu.
 * Sans ce relais, le clavier repart de nulle part et le lecteur d'écran ne dit pas où l'on est.
 */
export function useTitleFocus(stage: string) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (document.activeElement === document.body) title.current?.focus({ preventScroll: true }) }, [stage])
  return title
}
