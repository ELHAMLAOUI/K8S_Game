import { defineConfig } from 'vitest/config'

// Seulement les tests rapides : les tests de mutation les relancent des centaines de fois.
export default defineConfig({ test: { include: ['tests/unit/*.test.ts'] } })
