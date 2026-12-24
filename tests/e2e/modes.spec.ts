import { expect, test } from '@playwright/test'
import { open, type } from './jouer'

test('garde de nuit : une alerte arrive, la pause fige l’heure', async ({ page }) => {
  const errors = await open(page, 'nuit', 60)
  await expect(page.getByText(/^Alerte/)).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  const hour = page.locator('.clock h2'), before = await hour.textContent()
  await page.waitForTimeout(400); expect(await hour.textContent()).toBe(before)
  expect(errors).toEqual([])
})
test('garde de nuit : sans rien faire, le bilan donne les causes et les commandes', async ({ page }) => {
  await open(page, 'nuit', 10)
  await expect(page.getByRole('heading', { name: 'Le cluster est tombé' })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.faults code').first()).toContainText('kubectl')
})
test('bac à sable : provoquer une panne et la régler', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Bac à sable/ }).click()
  await page.getByRole('button', { name: 'Service sans pod' }).click()
  const bad = (await page.locator('.apps .ko').textContent())!.split(' ')[0]!
  await type(page, `kubectl set selector service ${bad} app=${bad}`)
  await expect(page.getByText(`${bad} est rétabli.`)).toBeVisible()
})
test('cluster réel : sans pont, le site en ligne explique comment faire', async ({ page }) => {
  const errors = await open(page)
  await page.getByRole('button', { name: /^Cluster réel/ }).click()
  await expect(page.getByText('npm run reel -- --ssh')).toBeVisible()
  expect(errors).toEqual([])
})
