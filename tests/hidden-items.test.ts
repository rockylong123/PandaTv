import { expect, it } from 'vitest'
import { initialUserState, parseUserState, reduceUser } from '../src/shared/user-state'

const vod = 'vod-' + 'a'.repeat(24)

it('accepts and deduplicates hidden item ids', () => {
  const state = reduceUser(initialUserState(), { type: 'settings', patch: { hiddenItems: ['db-37069655', 'db-37069655', vod] } })
  expect(state.settings.hiddenItems).toEqual(['db-37069655', vod])
  expect(reduceUser(state, { type: 'settings', patch: { hiddenItems: [] } }).settings.hiddenItems).toEqual([])
})

it('rejects invalid hidden item ids', () => {
  for (const bad of [['123'], ['db-abc'], ['vod-short'], ['https://example.com'], Array(501).fill('db-1')]) {
    expect(() => reduceUser(initialUserState(), { type: 'settings', patch: { hiddenItems: bad } })).toThrow('INVALID_INPUT')
  }
})

it('ignores invalid hiddenItems when loading an existing user state', () => {
  const state = parseUserState(JSON.stringify({ favorites: [], history: [], searches: [], settings: { hiddenItems: ['db-1', 'bad'] } }))
  expect(state.settings.hiddenItems).toBeUndefined()
})
