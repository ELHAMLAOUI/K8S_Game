import { expect, test } from '@playwright/test'
import { finish, LEVELS, LEVELS_EN, open, playStep, type } from './jouer'

for (const l of LEVELS) test(`niveau ${l.id} : du début au bilan`, async ({ page }) => {
  const errors = await open(page, l.id)
  await finish(page, l)
  await expect(page.getByText('100 / 100')).toBeVisible()
  expect(errors).toEqual([])
})

test.describe('en anglais', () => {
  test.use({ locale: 'en-GB' })
  for (const l of LEVELS_EN) test(`niveau ${l.id} : du début au bilan`, async ({ page }) => {
    const errors = await open(page, l.id)
    await finish(page, l)
    await expect(page.getByText('100 / 100')).toBeVisible()
    expect(await page.locator('body').innerText()).not.toMatch(/[éèêàçùœ«»]/i)
    expect(errors).toEqual([])
  })
})

test('l’état voulu se termine avec une commande retouchée par le clavier du téléphone', async ({ page }) => {
  const level = LEVELS.find(l => l.id === 'etat-voulu')!, last = level.steps.length - 1
  await open(page, level.id)
  for (let i = 0; i < last; i++) await playStep(page, level, i)
  await expect(page.getByText('avec « kubectl scale »')).toBeVisible()
  await type(page, 'kubectl scale deployment/boutique')
  await expect(page.getByText(/Il manque le nombre de pods voulu/)).toBeVisible()
  // Les deux tirets restent distincts et collés au nom de l'option, dans la consigne, l'indice et le conseil.
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: /^Indice/ }).click()
  await page.setViewportSize({ width: 320, height: 700 })
  await expect(page.locator('.flag')).toHaveText(['--replicas', '--replicas=2', '--replicas=NOMBRE'])
  expect(await page.locator('.flag').evaluateAll(l => l.map(e => [getComputedStyle(e).fontVariantLigatures, e.getClientRects().length]))).toEqual([['none', 1], ['none', 1], ['none', 1]])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await type(page, 'Kubectl scale deployment/boutique —replicas=2')
  await expect(page.getByRole('heading', { name: 'Mission réussie' })).toBeVisible()
})

test('changer de langue au menu, puis la retrouver après rechargement', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.reload()
  await page.getByRole('button', { name: 'Play: Observe' }).click()
  await expect(page.getByRole('heading', { name: 'Take stock' })).toBeVisible()
})

test('enchaîner deux niveaux depuis le menu, puis retrouver ses scores après rechargement', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Jouer : Observer' }).click()
  await finish(page, LEVELS[0]!)
  await page.getByRole('button', { name: 'Niveau suivant : L’état voulu' }).first().click()
  await expect(page).toHaveURL(/#etat-voulu$/)
  await finish(page, LEVELS[1]!)
  await page.getByRole('button', { name: 'Niveaux', exact: true }).click()
  await page.reload()
  await expect(page.getByText('100 / 100')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Jouer : Exposer' })).toBeVisible()
})

test('jouable entièrement au clavier', async ({ page }) => {
  await open(page, 'etat-voulu')
  const reach = async (name: string | RegExp) => { for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); if (await page.getByRole('button', { name }).first().evaluate(e => e === document.activeElement)) return } throw new Error(`inaccessible : ${name}`) }
  await reach('Il restera 2 pods'); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Supprime un pod' })).toBeFocused()
  await reach(/Insérer le nom du pod/); await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox')).toHaveValue(/describe pod boutique-/)
  await reach('delete pod'); await page.keyboard.press('Enter')
  await page.getByRole('textbox').focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Enquête sur un pod' })).toBeVisible()
})

test('recommencer remet le niveau à zéro', async ({ page }) => {
  await open(page, 'observer')
  await playStep(page, LEVELS[0]!, 0)
  await page.getByRole('button', { name: 'Recommencer' }).click()
  await expect(page.getByText('Étape 1 sur')).toBeVisible()
})

test('rythme réel : la renaissance du pod prend le temps d’être vue', async ({ page }) => {
  await open(page, 'etat-voulu', 700)
  await playStep(page, LEVELS[1]!, 0)
  const t = Date.now()
  await playStep(page, LEVELS[1]!, 1)
  await expect(page.locator('.pod.end')).toBeVisible()
  await expect(page.locator('.pod.wait')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Enquête sur un pod' })).toBeVisible({ timeout: 15_000 })
  expect(Date.now() - t).toBeGreaterThan(2500)
  expect(Date.now() - t).toBeLessThan(9000)
})

test('bouton retour du navigateur : la page ne se casse pas', async ({ page }) => {
  const errors = await open(page)
  await page.evaluate(() => { location.hash = '#exposer' })
  await expect(page.getByRole('heading', { level: 1, name: 'Exposer' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: 'Astreinte' })).toBeVisible()
  expect(errors).toEqual([])
})

test('beaucoup de pods et de commandes ne déforment pas la page', async ({ page }) => {
  await open(page, 'exposer')
  await type(page, 'kubectl scale deploy/boutique --replicas=8')
  for (let i = 0; i < 15; i++) await type(page, 'kubectl get pods -o wide --show-labels')
  await expect(page.locator('.world .pod.ok')).toHaveCount(8)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('la question reste visible quand les réponses s’affichent', async ({ page }) => {
  await open(page, 'observer')
  await playStep(page, LEVELS[0]!, 0)
  const last = page.locator('.opts button').last()
  await last.scrollIntoViewIfNeeded()
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await expect(page.getByRole('heading', { name: 'Quel service est en panne ?' })).toBeInViewport({ ratio: 1 })
})

test('les tableaux tiennent sur un petit téléphone, et gardent leurs colonnes sur grand écran', async ({ page }, info) => {
  const wide = ['pc', 'firefox'].includes(info.project.name)
  if (!wide) await page.setViewportSize({ width: 360, height: 640 })
  const log = page.getByRole('log')
  for (const level of ['observer', 'diagnostiquer', 'exposer']) for (const c of ['get pods', 'get pods -o wide', 'get events', 'get all', 'get svc -o wide']) {
    if (c === 'get pods') await open(page, level)
    await type(page, 'kubectl ' + c)
    if (!wide) expect(await log.evaluate(e => e.scrollWidth - e.clientWidth), `${level} : ${c}`).toBeLessThanOrEqual(0)
    // Sur grand écran, une cellule ne se coupe jamais. La dernière porte le retour à la ligne : on ne la compte pas.
    else expect(await log.evaluate(e => [...e.querySelectorAll('.tab>span>span:not(:last-child)')].filter(x => new Set([...x.getClientRects()].map(r => Math.round(r.y))).size > 1).map(x => x.textContent)), `${level} : ${c}`).toEqual([])
  }
})

test('à la fin d’un niveau, la suite se voit sans défiler et ouvre un niveau neuf', async ({ page }) => {
  await open(page, 'etat-voulu')
  await finish(page, LEVELS[1]!)
  await expect(page.getByText('Niveau 2 sur 6 terminé')).toBeInViewport()
  const next = page.getByRole('button', { name: 'Niveau suivant : Exposer' })
  await expect(next.first()).toBeInViewport({ ratio: 1 })
  // Au clavier, c'est le premier élément après le titre.
  await page.keyboard.press('Tab')
  await expect(next.first()).toBeFocused()
  // En bas de page, après le ralenti, la suite est encore proposée.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await expect(next.last()).toBeInViewport({ ratio: 1 })
  await next.last().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Exposer' })).toBeInViewport()
  await expect(page.getByText(/^Étape 1 sur/)).toBeInViewport()
  await expect(page.getByText('/ 100')).toHaveCount(0)
})

test('le dernier niveau ramène à la liste', async ({ page }) => {
  await open(page, 'tempete')
  await finish(page, LEVELS[5]!)
  await page.getByRole('button', { name: 'Retour aux niveaux' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Astreinte' })).toBeVisible()
  await expect(page.getByText('100 / 100')).toBeVisible()
})
