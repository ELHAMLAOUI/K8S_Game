import { defineConfig, devices } from '@playwright/test'

// Missions sur un vrai cluster. ASTREINTE_PONT : adresse affichée par « npm run reel ». Utiliser un cluster jetable.
export default defineConfig({
  testDir: 'tests/reel',
  workers: 1, // les missions partagent le même espace de noms
  timeout: 240_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], locale: 'fr-FR', actionTimeout: 15_000, trace: 'retain-on-failure' },
})
