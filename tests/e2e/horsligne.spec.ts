import { expect, test } from '@playwright/test'
import { finish, LEVELS, open } from './jouer'

test('après une première visite, un niveau se joue sans réseau', async ({ page, context }) => {
  await open(page)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  await page.goto('/#etat-voulu'); await page.reload()
  await finish(page, LEVELS[1]!)
  await expect(page.getByText('100 / 100')).toBeVisible()
})
test('la visite 3D, ouverte une fois, revient sans réseau', async ({ page, context }) => {
  await open(page)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.goto('/#visite'); await page.reload()
  await expect(page.locator('.port canvas[data-ready]')).toBeVisible({ timeout: 30_000 })
  await context.setOffline(true); await page.reload()
  await expect(page.locator('.port canvas[data-ready]')).toBeVisible({ timeout: 30_000 })
})
test('la page ne contacte aucun autre site', async ({ page }) => {
  const out: string[] = []
  page.on('request', r => { if (!r.url().startsWith('http://localhost:4173') && !r.url().startsWith('data:')) out.push(r.url()) })
  await open(page, 'observer'); await page.waitForLoadState('networkidle')
  expect(out).toEqual([])
})
test('chargement léger : moins de 350 ko transférés, affichage en moins de 2 s', async ({ page }) => {
  await open(page); await page.waitForLoadState('load')
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('first-contentful-paint').length)).toBe(1)
  const m = await page.evaluate(() => ({ first: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0, kb: performance.getEntriesByType('resource').reduce((s, r) => s + (r as PerformanceResourceTiming).transferSize, 0) / 1024 }))
  console.log(`premier affichage : ${Math.round(m.first)} ms, transfert : ${Math.round(m.kb)} ko`)
  expect(m.first).toBeLessThan(2000); expect(m.kb).toBeLessThan(350)
})
test('une nouvelle version n’attend pas la fermeture des onglets', async ({ request }) => {
  const sw = await (await request.get('/sw.js')).text()
  // Le premier appel, dans un écouteur de message, ne se déclenche jamais seul.
  expect(sw.match(/self\.skipWaiting\(\)/g)!.length).toBeGreaterThan(sw.includes('SKIP_WAITING') ? 1 : 0)
  expect(sw).toContain('clientsClaim()')
})
