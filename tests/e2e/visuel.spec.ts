import { expect, test } from '@playwright/test'
import { open } from './jouer'

// L'horloge est presque arrêtée, pour que les images soient comparables.
for (const [name, hash] of [['menu', ''], ['etat-voulu', 'etat-voulu'], ['diagnostiquer', 'diagnostiquer'], ['tempete', 'tempete']] as const)
  test(`aspect : ${name}`, async ({ page }) => {
    await open(page, hash, 1e9)
    await page.evaluate(() => document.fonts.ready)
    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true })
  })
