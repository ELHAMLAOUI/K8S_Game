import { expect, test, type Page } from '@playwright/test'
import { open } from './jouer'

const webgl = (page: Page) => page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click()
const title = (page: Page) => page.getByRole('heading', { level: 2 })
/** Attend la scène. Un navigateur sans WebGL doit afficher le message de secours. */
async function ready(page: Page) {
  if (await webgl(page)) { await expect(page.locator('.port canvas[data-ready]')).toBeVisible({ timeout: 30_000 }); return true }
  await expect(page.getByText('La scène 3D ne peut pas s’afficher ici.')).toBeVisible()
  return false
}

test('visite 3D : la bibliothèque ne se charge qu’en ouvrant la visite', async ({ page }) => {
  const seen: string[] = []
  page.on('request', r => { if (r.url().includes('port3d')) seen.push(r.url()) })
  const errors = await open(page)
  await page.waitForTimeout(1500) // « networkidle » n'arrive pas toujours sous Firefox avec un service worker
  expect(seen).toEqual([])
  await page.getByRole('button', { name: /^Visite 3D du port/ }).click()
  await expect(page).toHaveURL(/#visite$/)
  if (await ready(page)) { expect(seen).toHaveLength(1); expect(errors).toEqual([]) }
})
test('visite 3D : panne d’un navire, étiquette cassée et mise à jour bloquée', async ({ page }) => {
  await open(page, 'visite', 200); await ready(page)
  await click(page, 'Couler node-2'); await expect(page.getByRole('status')).toContainText('abandonne les pods de node-2')
  await click(page, 'Réseau'); await click(page, 'boutique'); await expect(title(page)).toHaveText('Service boutique : 3 rayons', { timeout: 20_000 })
  await click(page, 'Casser l’étiquette'); await expect(title(page)).toHaveText('Service boutique : aucun rayon')
  await click(page, 'Déploiement'); await click(page, 'paiement'); await click(page, 'Passer en 9.9 (cassée)')
  await expect(page.getByText('La mise à jour est bloquée')).toBeVisible(); await expect(title(page)).toHaveText('Deployment paiement : 2 sur 2 prêts')
})
test('visite 3D : toucher la scène ouvre un objet, glisser ne fait que tourner', async ({ page }) => {
  const errors = await open(page, 'visite', 1e9)
  test.skip(!await ready(page), 'pas de WebGL dans ce navigateur')
  await page.waitForTimeout(2500) // la caméra se pose
  const b = (await page.locator('.port canvas').boundingBox())!, found = new Set<string>()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2, { steps: 4 }); await page.mouse.up()
  await expect(title(page)).toHaveText('Le port est le cluster')
  for (const [x, y] of [[.3, .5], [.5, .55], [.45, .3], [.6, .6]] as const) {
    await page.mouse.click(b.x + b.width * x, b.y + b.height * y)
    found.add((await title(page).textContent())!)
  }
  expect([...found].some(s => s !== 'Le port est le cluster')).toBe(true)
  await page.locator('.port canvas').focus(); for (const k of ['ArrowLeft', 'ArrowUp', '+', '-']) await page.keyboard.press(k)
  expect(errors).toEqual([])
})
test('visite 3D : quitter puis revenir plusieurs fois libère la scène', async ({ page }) => {
  const errors = await open(page, 'visite', 200)
  test.skip(!await ready(page), 'pas de WebGL dans ce navigateur')
  for (let i = 0; i < 3; i++) {
    await click(page, 'Niveaux'); await expect(page.getByRole('heading', { level: 1, name: 'Astreinte' })).toBeVisible()
    await page.getByRole('button', { name: /^Visite 3D du port/ }).click(); await ready(page)
  }
  expect(errors).toEqual([])
})
test('visite 3D : la scène reste visible pendant qu’on lit, sur téléphone comme sur PC', async ({ page }) => {
  await open(page, 'visite'); await ready(page)
  await page.getByText('Cluster simulé, délais raccourcis.').scrollIntoViewIfNeeded()
  await expect(page.locator('.port')).toBeInViewport({ ratio: .9 })
})
