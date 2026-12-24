import { expect, type Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import type { Level } from '../../src/game/level'

const dir = new URL('../../src/levels/', import.meta.url)
export const LEVELS: Level[] = readdirSync(dir).sort().map(f => parse(readFileSync(new URL(f, dir), 'utf8')))

/** Accélère l'horloge du jeu et relève les erreurs de la page. */
export async function open(page: Page, hash = '', tick = 60) {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.addInitScript(t => { (window as unknown as Record<string, number>).__ASTREINTE_TICK__ = t }, tick)
  await page.goto('/' + (hash && '#' + hash))
  return errors
}
export async function type(page: Page, cmd: string) {
  const input = page.getByRole('textbox', { name: 'Commande kubectl' })
  await input.fill(cmd)
  await input.press('Enter')
}
const podName = async (page: Page, status: RegExp) => (await page.getByRole('button', { name: status }).first().textContent())!.match(/du pod (\S+),/)![1]!

/** Joue une étape comme un joueur : clics et frappe, sans accès au moteur. */
export async function playStep(page: Page, l: Level, i: number) {
  const s = l.steps[i]!
  await expect(page.getByRole('heading', { level: 2, name: s.title })).toBeVisible({ timeout: 15_000 })
  if (s.kind === 'predict') return page.getByRole('button', { name: s.options[0]!.text }).click()
  if (s.kind === 'ask') return page.getByRole('button', { name: s.options[s.answer]!, exact: true }).click()
  let last = ''
  for (let line of s.solution) {
    if (line.startsWith('@wait')) { await page.waitForTimeout(Number(line.slice(6)) * 60 + 200); continue }
    if (line.includes('@pending')) line = line.replace('@pending', await podName(page, /Pending.*Insérer/))
    if (line.includes('@pod')) line = line.replace('@pod', await podName(page, /Running.*Insérer/))
    await type(page, last = line)
  }
  // Un joueur relance sa commande de lecture tant que l'état attendu n'est pas affiché.
  if (/^kubectl (get|describe|logs)/.test(last)) await expect(async () => {
    if (await page.getByRole('heading', { level: 2, name: s.title }).count() === 0) return
    await type(page, last)
    await expect(page.getByRole('heading', { level: 2, name: s.title })).toHaveCount(0, { timeout: 300 })
  }).toPass({ timeout: 15_000 })
}
export async function finish(page: Page, l: Level) {
  for (let i = 0; i < l.steps.length; i++) await playStep(page, l, i)
  await page.getByRole('textbox', { name: l.explain.question }).fill('Parce que l’état voulu n’a pas changé.')
  await page.getByRole('button', { name: 'Comparer avec l’explication' }).click()
}
