import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OpenPullRequest } from '../shared/types/openPrs.ts'
import {
  formatPrAge,
  isBotAuthor,
  parseRepoFromApiUrl,
  partitionOpenPrs,
  PR_STALE_DAYS,
  repoShortName,
  summarizeOpenPrs,
} from '../shared/utils/openPrs.ts'

const NOW = Date.parse('2026-12-16T12:00:00Z')

function pr(overrides: Partial<OpenPullRequest>): OpenPullRequest {
  return {
    repo: 'simonbrundin/dashboard',
    number: 1,
    title: 'feat: något',
    author: 'simonbrundin',
    url: 'https://github.com/simonbrundin/dashboard/pull/1',
    draft: false,
    createdAt: '2026-12-10T12:00:00Z',
    updatedAt: '2026-12-15T12:00:00Z',
    ...overrides,
  }
}

test('isBotAuthor känner igen GitHub-botkonton', () => {
  assert.equal(isBotAuthor('github-actions[bot]'), true)
  assert.equal(isBotAuthor('dependabot[bot]'), true)
  assert.equal(isBotAuthor('simonbrundin'), false)
})

test('repoShortName och parseRepoFromApiUrl ger korta namn', () => {
  assert.equal(repoShortName('simonbrundin/dashboard'), 'dashboard')
  assert.equal(repoShortName('dashboard'), 'dashboard')
  assert.equal(
    parseRepoFromApiUrl('https://api.github.com/repos/simonbrundin/dashboard'),
    'simonbrundin/dashboard',
  )
  assert.equal(parseRepoFromApiUrl('nonsense'), 'nonsense')
})

test('partitionOpenPrs sorterar aktiva äldst först och skiljer ut draft och bot', () => {
  const fresh = pr({ number: 1, updatedAt: '2026-12-15T12:00:00Z' })
  const old = pr({ number: 2, updatedAt: '2026-12-05T12:00:00Z' })
  const draft = pr({ number: 3, draft: true })
  const bot = pr({ number: 4, author: 'github-actions[bot]' })

  const groups = partitionOpenPrs([fresh, draft, bot, old])

  assert.deepEqual(groups.active.map((entry) => entry.number), [2, 1])
  assert.deepEqual(groups.drafts.map((entry) => entry.number), [3])
  assert.deepEqual(groups.bots.map((entry) => entry.number), [4])
})

test('summarizeOpenPrs räknar aktiva, draft, bot och gamla aktiva PR:er', () => {
  const stale = pr({
    number: 1,
    updatedAt: '2026-12-08T00:00:00Z',
  })
  const fresh = pr({ number: 2, updatedAt: '2026-12-15T12:00:00Z' })
  const draft = pr({ number: 3, draft: true, updatedAt: '2026-12-01T00:00:00Z' })
  const bot = pr({ number: 4, author: 'github-actions[bot]', updatedAt: '2026-12-01T00:00:00Z' })

  assert.deepEqual(summarizeOpenPrs([stale, fresh, draft, bot], NOW), {
    total: 4,
    active: 2,
    drafts: 1,
    bots: 1,
    stale: 1,
  })
  assert.equal(PR_STALE_DAYS, 7)
})

test('summarizeOpenPrs ger nollor för tom lista', () => {
  assert.deepEqual(summarizeOpenPrs([], NOW), {
    total: 0,
    active: 0,
    drafts: 0,
    bots: 0,
    stale: 0,
  })
})

test('formatPrAge visar minuter, timmar och dagar', () => {
  assert.equal(formatPrAge('2026-12-16T11:59:30Z', NOW), '<1m')
  assert.equal(formatPrAge('2026-12-16T11:45:00Z', NOW), '15m')
  assert.equal(formatPrAge('2026-12-16T07:00:00Z', NOW), '5h')
  assert.equal(formatPrAge('2026-12-13T12:00:00Z', NOW), '3d')
  assert.equal(formatPrAge('inte-ett-datum', NOW), '-')
})
