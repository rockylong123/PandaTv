import { test, expect, type Page } from '@playwright/test'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { fixtureDesktop } from './quality-desktop'
import { extra } from '../src/copy.extra'

const outDir = join(process.cwd(), '.tmp', 'line-menu-check')
let desktop: Awaited<ReturnType<typeof fixtureDesktop>>

test.beforeEach(async ({}, info) => { desktop = await fixtureDesktop(info) })
test.afterEach(async ({}, info) => {
  if (desktop?.info !== info) return
  await desktop.close(info.status === info.expectedStatus)
})

async function openLineMenu(page: Page) {
  const trigger = page.locator('.player__bottom button').filter({ hasText: extra.line }).last()
  await trigger.dispatchEvent('click')
  await page.locator('.menu--lines').waitFor({ state: 'visible' })
  await page.waitForTimeout(400)
}

async function closeLineMenu(page: Page) {
  await page.keyboard.press('Escape')
  await page.locator('.menu--lines').waitFor({ state: 'hidden' })
  await page.waitForTimeout(300)
}

async function measure(page: Page) {
  return page.locator('.menu--lines').evaluate(el => {
    const r = el.getBoundingClientRect()
    const rows = [...el.querySelectorAll('[role="menuitemradio"]')].map(row => {
      const rr = row.getBoundingClientRect()
      return { text: row.textContent?.trim(), x: Math.round(rr.x), y: Math.round(rr.y), w: Math.round(rr.width), h: Math.round(rr.height), check: Boolean(row.querySelector('.menu__check-slot .icon')), pin: Boolean(row.querySelector('.menu__pin')), pinOn: Boolean(row.querySelector('.menu__pin--on')) }
    })
    const footer = el.querySelector('.menu__item:not([role="menuitemradio"])')
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), rows, footer: footer ? { text: footer.textContent?.trim(), disabled: footer.hasAttribute('data-disabled') } : null }
  })
}

async function snap(page: Page, name: string) {
  mkdirSync(outDir, { recursive: true })
  await page.screenshot({ path: join(outDir, name) })
}

test('line menu keeps check on the left and pin on the right with a stable size', async () => {
  const { page } = desktop
  await page.evaluate(() => { location.hash = '#/play/db-2001/1' })
  await page.locator('.player').waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('.player__bottom button')].some(b => b.textContent?.includes('线路')), null, { timeout: 40000 })
  await page.waitForTimeout(1500)

  await openLineMenu(page)
  const base = await measure(page)
  await snap(page, '1-initial.png')
  // Every row has a check slot; line rows have a pin; exactly one row carries the check.
  expect(base.rows.length).toBeGreaterThanOrEqual(4)
  expect(base.rows.filter(row => row.check).length).toBe(1)
  expect(base.rows.filter(row => !row.text?.startsWith(extra.automaticLine)).every(row => row.pin)).toBe(true)
  expect(base.rows.filter(row => row.pinOn).length).toBe(0)
  expect(base.footer?.text).toBe(extra.setAsDefault)
  expect(base.footer?.disabled).toBe(true)
  expect(base.width).toBe(272)

  // 非默认线路的星标默认透明隐藏，鼠标滑过该行才显示
  const pinOpacity = (index: number) => page.evaluate(i => {
    const row = document.querySelectorAll('.menu--lines [role="menuitemradio"]')[i]
    const pin = row?.querySelector('.menu__pin')
    return pin ? getComputedStyle(pin).opacity : null
  }, index)
  for (let i = 0; i < base.rows.length; i++) if (base.rows[i]!.pin) expect(await pinOpacity(i), `row ${i} pin hidden`).toBe('0')
  await page.locator('.menu--lines [role="menuitemradio"]').nth(1).hover()
  await page.waitForTimeout(250)
  expect(await pinOpacity(1)).toBe('1')
  await snap(page, '1-hover-pin.png')

  // Set the first line as the default through the same user setting the pin writes.
  const sources = await page.evaluate(() => window.panda.data.sources('db-2001', 1))
  expect(sources.list.length).toBeGreaterThanOrEqual(3)
  const targetIndex = 1
  const targetKey = sources.list[0]!.key
  await page.evaluate(key => window.panda.user.dispatch({ type: 'settings', patch: { defaultLine: key } }), targetKey)
  await page.waitForTimeout(400)
  const afterDefault = await measure(page)
  await snap(page, '2-default.png')
  expect(afterDefault.width).toBe(base.width)
  expect(afterDefault.height).toBe(base.height)
  expect(afterDefault.x).toBe(base.x)
  expect(afterDefault.y).toBe(base.y)
  expect(afterDefault.rows.filter(row => row.pinOn).length).toBe(1)
  expect(afterDefault.rows[targetIndex]?.pinOn).toBe(true)
  expect(afterDefault.rows.filter(row => row.check).length).toBe(1)
  expect(afterDefault.footer?.text).toBe(extra.cancelDefault)
  expect(afterDefault.footer?.disabled).toBe(false)
  // 默认线路的星标常亮，不随鼠标移开消失
  await page.locator('.menu--lines [role="menuitemradio"]').nth(0).hover()
  await page.waitForTimeout(250)
  expect(await pinOpacity(targetIndex)).toBe('1')

  // Simulate the row that is both current and default: both marks must occupy
  // separate sides and never overlap.
  await page.evaluate(index => {
    const row = document.querySelectorAll('.menu--lines [role="menuitemradio"]')[index]
    if (!row) return
    const slot = row.querySelector('.menu__check-slot')
    const href = document.querySelector('.icon use')?.getAttribute('href')?.replace(/#[^#]*$/, '#check') ?? '#check'
    if (slot && !slot.querySelector('.icon')) slot.innerHTML = `<svg class="icon icon--sm"><use href="${href}" /></svg>`
  }, targetIndex)
  const layout = await page.evaluate(index => {
    const row = document.querySelectorAll('.menu--lines [role="menuitemradio"]')[index]!
    const slot = row.querySelector('.menu__check-slot')!.getBoundingClientRect()
    const pin = row.querySelector('.menu__pin')!.getBoundingClientRect()
    const label = row.querySelector('.menu__item-label')!.getBoundingClientRect()
    return { slot: { x: Math.round(slot.x), r: Math.round(slot.right) }, label: { x: Math.round(label.x), r: Math.round(label.right) }, pin: { x: Math.round(pin.x), r: Math.round(pin.right) } }
  }, targetIndex)
  await snap(page, '3-current-and-default.png')
  expect(layout.slot.r).toBeLessThanOrEqual(layout.label.x)
  expect(layout.label.r).toBeLessThanOrEqual(layout.pin.x)

  // Repeated open/close keeps the exact same box.
  for (let round = 0; round < 3; round++) {
    await closeLineMenu(page)
    await openLineMenu(page)
    const again = await measure(page)
    expect(again.width).toBe(base.width)
    expect(again.height).toBe(base.height)
    expect(again.x).toBe(base.x)
    expect(again.y).toBe(base.y)
  }

  // Cancel the default from the lit pin; the box must not move.
  await page.locator('.menu--lines .menu__pin--on').click()
  await page.waitForTimeout(400)
  const afterCancel = await measure(page)
  expect(afterCancel.width).toBe(base.width)
  expect(afterCancel.height).toBe(base.height)
  expect(afterCancel.rows.filter(row => row.pinOn).length).toBe(0)
  expect(afterCancel.footer?.text).toBe(extra.setAsDefault)
  expect(afterCancel.footer?.disabled).toBe(true)
  await snap(page, '4-cancelled.png')
})

test('media info panel has no close button and closes when clicking elsewhere', async () => {
  const { page } = desktop
  await page.evaluate(() => { location.hash = '#/play/db-2001/1' })
  await page.locator('.player').waitFor()
  await page.locator('.player__info-btn').waitFor({ state: 'attached', timeout: 40000 })
  await page.waitForTimeout(1500)

  await page.locator('.player__info-btn').click()
  await page.locator('.player__info-pop').waitFor({ state: 'visible' })
  await page.waitForTimeout(300)
  await snap(page, '5-info-open.png')
  expect(await page.locator('.player__info-pop button').count()).toBe(0)
  expect(await page.locator('.player__info-pop .player__info-title').textContent()).toBe(extra.mediaInfo)

  // 点面板内部不关闭
  await page.locator('.player__info-pop .player__info-title').click()
  await page.waitForTimeout(200)
  await expect(page.locator('.player__info-pop')).toBeVisible()

  // 点面板外任意位置直接关闭
  const box = (await page.locator('.player').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.locator('.player__info-pop').waitFor({ state: 'hidden' })
  await snap(page, '6-info-closed.png')

  // I 键仍可开关
  await page.keyboard.press('i')
  await page.locator('.player__info-pop').waitFor({ state: 'visible' })
  await page.keyboard.press('i')
  await page.locator('.player__info-pop').waitFor({ state: 'hidden' })
})

test('home carousel hides an item and restores it from settings', async () => {
  const { page } = desktop
  await page.evaluate(() => { location.hash = '#/' })
  await page.locator('.hero__hide').first().waitFor({ state: 'attached', timeout: 40000 })
  const before = await page.locator('.hero__slide').count()
  expect(before).toBeGreaterThan(1)
  await page.locator('.hero__hide').click()
  await page.waitForTimeout(400)
  const hidden = await page.evaluate(() => window.panda.user.get().then(s => s.settings.hiddenItems))
  expect(hidden?.length).toBe(1)
  expect(await page.locator('.hero__slide').count()).toBe(before - 1)

  await page.evaluate(() => { location.hash = '#/settings' })
  const restore = page.locator('button').filter({ hasText: extra.restoreHiddenItems })
  await restore.waitFor({ state: 'visible', timeout: 20000 })
  await restore.click()
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => window.panda.user.get().then(s => s.settings.hiddenItems))).toEqual([])
})
