import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { finish, LEVELS, open, playStep } from './jouer'

const audit = async (page: import('@playwright/test').Page) => {
  await page.waitForTimeout(900) // fin des animations
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(r.violations.map(v => `${v.id} : ${v.nodes.map(n => n.target).join(' | ')}`)).toEqual([])
}
for (const scheme of ['light', 'dark'] as const) test.describe(`thème ${scheme}`, () => {
  test.use({ colorScheme: scheme })
  test('menu', async ({ page }) => { await open(page); await audit(page) })
  test('garde de nuit en alerte', async ({ page }) => { await open(page, 'nuit', 60); await expect(page.getByText(/^Alerte/)).toBeVisible(); await page.getByRole('button', { name: 'Pause' }).click(); await audit(page) })
  test('bilan de garde, bac à sable et cluster réel', async ({ page }) => {
    await open(page, 'nuit', 10); await expect(page.getByText('0 points', { exact: true })).toBeVisible({ timeout: 30_000 }); await audit(page)
    for (const h of ['libre', 'reel']) { await open(page, h); await page.reload(); await audit(page) }
  })
  test('visite 3D', async ({ page }) => { await open(page, 'visite'); await page.getByRole('button', { name: 'Déploiement' }).click(); await page.getByRole('button', { name: 'boutique', exact: true }).click(); await audit(page) })
  test('question, erreur et terminal', async ({ page }) => {
    await open(page, 'etat-voulu'); await audit(page)
    for (let i = 0; i < 3; i++) await playStep(page, LEVELS[1]!, i)
    await page.getByRole('button', { name: 'Un Service' }).click(); await audit(page)
  })
  test('pods en panne', async ({ page }) => { await open(page, 'diagnostiquer'); await audit(page) })
  test('nœud perdu et nœud fermé', async ({ page }) => { await open(page, 'tempete'); await playStep(page, LEVELS[5]!, 0); await page.waitForTimeout(1200); await audit(page) })
  test('bilan et ralenti', async ({ page }) => { await open(page, 'etat-voulu'); await finish(page, LEVELS[1]!); await audit(page) })
})
for (const width of [320, 360, 768, 1024]) test(`aucun débordement à ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 700 })
  for (const h of ['', ...LEVELS.map(l => l.id), 'nuit', 'libre', 'reel', 'visite']) {
    await open(page, h); await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // Sans WebGL, les boutons de zoom laissent place au message de secours : on mesure une fois la scène décidée.
    if (h === 'visite') await expect(page.locator('.port canvas[data-ready], .port .off')).toBeVisible({ timeout: 30_000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), h).toBeLessThanOrEqual(0)
    const small = await page.locator('button:visible').evaluateAll(b => b.filter(e => e.getBoundingClientRect().height < 43.5).map(e => e.textContent))
    expect(small, `cibles trop petites, ${h}`).toEqual([])
    const cut = await page.locator('header button, header h1, .chain b, .hull').evaluateAll(b => b.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent))
    expect(cut, `texte coupé, ${h}`).toEqual([])
  }
})
test('mouvement réduit : aucune animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page, 'observer')
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
})
