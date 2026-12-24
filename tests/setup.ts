import '@testing-library/jest-dom/vitest'
import { beforeEach } from 'vitest'
import { setLang } from '../src/i18n'

beforeEach(() => setLang('fr'))
