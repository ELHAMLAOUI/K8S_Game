import { t } from '../i18n'

export const Stars = ({ n }: { n: number }) => <span className="stars" role="img" aria-label={t(`${n} étoile${n > 1 ? 's' : ''} sur 3`, `${n} star${n > 1 ? 's' : ''} out of 3`)}>{'★'.repeat(n)}{'☆'.repeat(3 - n)}</span>
