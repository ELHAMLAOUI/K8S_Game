import { expect, type Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { overlay } from '../../src/i18n'
import type { Level } from '../../src/game/level'

const dir = new URL('../../src/levels/', import.meta.url)
const read = (u: URL): unknown => parse(readFileSync(u, 'utf8'))
const files = readdirSync(dir).filter(f => f.endsWith('.yaml')).sort()
export const LEVELS = files.map(f => read(new URL(f, dir)) as Level)
export const LEVELS_EN = files.map(f => overlay(read(new URL(f, dir)), read(new URL('en/' + f, dir))) as Level)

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
  const input = page.getByRole('textbox', { name: /^(Commande kubectl|kubectl command)$/ })
  await input.fill(cmd)
  await input.press('Enter')
}
const podName = async (page: Page, status: RegExp) => (await page.getByRole('button', { name: status }).first().textContent())!.match(/(?:du|of) pod (\S+),/)![1]!

/** Joue une étape comme un joueur : clics et frappe, sans accès au moteur. */
export async function playStep(page: Page, l: Level, i: number, timeout = 15_000) {
  const s = l.steps[i]!
  await expect(page.getByRole('heading', { level: 2, name: s.title })).toBeVisible({ timeout })
  if (s.kind === 'predict') return page.getByRole('button', { name: s.options[0]!.text }).click()
  if (s.kind === 'ask') return page.getByRole('button', { name: s.options[s.answer]!, exact: true }).click()
  let last = ''
  for (let line of s.solution) {
    if (line.startsWith('@wait')) { await page.waitForTimeout(Number(line.slice(6)) * 60 + 200); continue }
    if (line.includes('@pending')) line = line.replace('@pending', await podName(page, /Pending.*Ins[ée]r/))
    if (line.includes('@bad')) line = line.replace('@bad', await podName(page, /(Error|CrashLoopBackOff).*Ins[ée]r/))
    if (line.includes('@pod')) line = line.replace('@pod', await podName(page, /Running.*Ins[ée]r/))
    await type(page, last = line)
  }
  // Un joueur relance sa commande de lecture tant que l'état attendu n'est pas affiché.
  if (/^kubectl (get|describe|logs)/.test(last)) await expect(async () => {
    if (await page.getByRole('heading', { level: 2, name: s.title }).count() === 0) return
    await type(page, last)
    await expect(page.getByRole('heading', { level: 2, name: s.title })).toHaveCount(0, { timeout: timeout / 50 })
  }).toPass({ timeout })
}
export async function finish(page: Page, l: Level, timeout?: number) {
  for (let i = 0; i < l.steps.length; i++) await playStep(page, l, i, timeout)
  await page.getByRole('textbox', { name: l.explain.question }).fill('Pod, ReplicaSet, Deployment.')
  await page.getByRole('button', { name: /^(Comparer avec|Compare with)/ }).click()
}
