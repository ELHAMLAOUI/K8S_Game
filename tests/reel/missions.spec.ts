import { expect, test } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import type { Level } from '../../src/game/level'
import { finish } from '../e2e/jouer'

const dir = new URL('../../src/levels-reels/', import.meta.url)
const MISSIONS: Level[] = readdirSync(dir).filter(f => f.endsWith('.yaml')).sort().map(f => parse(readFileSync(new URL(f, dir), 'utf8')))
const url = process.env.ASTREINTE_PONT ?? ''
test.skip(!url, 'ASTREINTE_PONT n’est pas défini')

for (const m of MISSIONS) test(`${m.id} : du début au bilan, sur un vrai cluster`, async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(url)
  await expect(page).toHaveURL(/#reel$/) // le jeton ne reste pas dans la barre d'adresse
  await page.getByRole('button', { name: m.title }).click()
  await finish(page, m, 90_000)
  await expect(page.getByText('100 / 100')).toBeVisible()
  if (process.env.ASTREINTE_CAPTURES) await page.screenshot({ path: `${process.env.ASTREINTE_CAPTURES}/${m.id}.png` })
  expect(errors).toEqual([])
})
test('nettoyer supprime l’espace de noms', async ({ page }) => {
  await page.goto(url)
  await page.getByRole('button', { name: /nettoyer mon cluster/ }).click()
  await expect(page.getByText(/est supprimé/)).toBeVisible({ timeout: 30_000 })
})
