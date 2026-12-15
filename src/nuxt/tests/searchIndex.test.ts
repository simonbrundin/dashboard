import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSearchGroups } from '../app/utils/searchIndex.ts'

test('bygger sökträffar för tjänster, komponenter, docs, PR:er, deployments och monitorer', () => {
  const groups = buildSearchGroups({
    catalog: {
      services: [
        {
          id: 'flux-system/plan',
          name: 'plan',
          description: 'Planeringsverktyget',
          owner: 'simonbrundin',
          type: 'service',
          icon: 'i-lucide-box',
        },
      ],
      repositories: [
        {
          id: 'repository:simonbrundin/dotfiles',
          name: 'dotfiles',
          description: 'Mina dotfiles',
          owner: 'simonbrundin',
          lifecycle: 'experimental',
          icon: 'i-lucide-folder-git-2',
          repo: 'simonbrundin/dotfiles',
        },
      ],
    },
    docs: [
      { repo: 'dashboard', description: 'Dashboardens docs', pageCount: 2 },
      { repo: 'pappa', description: null, pageCount: 1 },
    ],
    delivery: {
      repositories: [
        {
          name: 'plan',
          openPullRequests: [
            { number: 42, title: 'Ny funktion', author: 'simonbrundin', url: 'https://github.com/simonbrundin/plan/pull/42', draft: false },
            { number: 43, title: 'Utkast', author: 'simonbrundin', url: 'https://github.com/simonbrundin/plan/pull/43', draft: true },
          ],
        },
      ],
      deployments: [
        {
          app: 'plan',
          repo: 'simonbrundin/plan',
          branch: 'main',
          commit: 'abcdef123456',
          success: true,
          prNumber: 42,
          prTitle: 'Ny funktion',
          prUrl: 'https://github.com/simonbrundin/plan/pull/42',
        },
        {
          app: 'dashboard',
          repo: null,
          branch: '',
          commit: '1234567890',
          success: false,
          prNumber: null,
          prTitle: null,
          prUrl: null,
        },
      ],
    },
    monitors: [
      { id: '1', name: 'Dashboard', url: 'https://dashboard.simonbrundin.com', status: 1 },
      { id: '2', name: 'Utan URL', url: '', status: 0 },
    ],
  })

  assert.deepEqual(groups.map(group => group.id), [
    'search-services',
    'search-repositories',
    'search-docs',
    'search-pull-requests',
    'search-deployments',
    'search-monitors',
  ])

  const service = groups[0]?.items[0]
  assert.equal(service?.label, 'plan')
  assert.equal(service?.to, '/katalog/flux-system/plan')
  assert.match(service?.description ?? '', /simonbrundin · service · Planeringsverktyget/)

  const repository = groups[1]?.items[0]
  assert.equal(repository?.to, '/katalog/repository:simonbrundin/dotfiles')

  const docs = groups[2]?.items ?? []
  assert.equal(docs[0]?.to, '/docs/dashboard')
  assert.match(docs[0]?.description ?? '', /^2 sidor · Dashboardens docs$/)
  assert.match(docs[1]?.description ?? '', /^1 sida$/)

  const pulls = groups[3]?.items ?? []
  assert.equal(pulls.length, 2)
  assert.equal(pulls[0]?.label, '#42 Ny funktion')
  assert.equal(pulls[0]?.target, '_blank')
  assert.equal(pulls[1]?.description, 'plan · simonbrundin · draft')

  const deployments = groups[4]?.items ?? []
  assert.equal(deployments[0]?.label, 'plan · abcdef1')
  assert.equal(deployments[0]?.target, '_blank')
  assert.equal(deployments[0]?.to, 'https://github.com/simonbrundin/plan/pull/42')
  assert.match(deployments[0]?.description ?? '', /main · lyckades · PR #42/)
  assert.equal(deployments[1]?.to, '/delivery')
  assert.equal(deployments[1]?.target, undefined)
  assert.match(deployments[1]?.description ?? '', /^- · misslyckades$/)

  const monitors = groups[5]?.items ?? []
  assert.equal(monitors[0]?.to, 'https://dashboard.simonbrundin.com')
  assert.equal(monitors[0]?.target, '_blank')
  assert.equal(monitors[1]?.to, '/status')
  assert.equal(monitors[1]?.target, undefined)
})

test('tomma källor ger inga sökgrupper', () => {
  assert.deepEqual(buildSearchGroups({}), [])
  assert.deepEqual(buildSearchGroups({
    catalog: { services: [], repositories: [] },
    docs: [],
    delivery: { repositories: [], deployments: [] },
    monitors: [],
  }), [])
})

test('deployments begränsas till de senaste 30 träffarna', () => {
  const deployments = Array.from({ length: 40 }, (_, index) => ({
    app: 'app',
    repo: 'simonbrundin/app',
    branch: 'main',
    commit: String(index).padStart(40, '0'),
    success: true,
    prNumber: null,
    prTitle: null,
    prUrl: null,
  }))
  const groups = buildSearchGroups({ delivery: { repositories: [], deployments } })
  assert.equal(groups[0]?.items.length, 30)
  assert.equal(groups[0]?.items[0]?.id, `deployment:app:${'0'.repeat(40)}`)
})
