import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildPageMeta,
  isDocsMarkdownPath,
  isRootReadmePath,
  isSafeNonDocsAssetPath,
  rewriteHref,
  rewriteImageSrc,
  slugFromPath,
} from '../server/utils/docsMarkdown.ts'
import { repoDocsInfoFromTree } from '../server/utils/docs.ts'

const context = {
  repo: 'plan',
  fullName: 'simonbrundin/plan',
  branch: 'main',
  path: 'docs/design/design.md',
}

test('slugFromPath handles root README', () => {
  assert.equal(slugFromPath('README.md'), 'readme')
  assert.equal(slugFromPath('readme.mdx'), 'readme')
  assert.equal(slugFromPath('README.md', { rootReadmeIsIndex: true }), '')
})

test('root README is docs, nested README is not', () => {
  assert.equal(isRootReadmePath('README.md'), true)
  assert.equal(isRootReadmePath('src/nuxt/README.md'), false)
  assert.equal(isDocsMarkdownPath('README.md'), true)
  assert.equal(isDocsMarkdownPath('docs/guide.md'), true)
  assert.equal(isDocsMarkdownPath('docs/image.png'), false)
  assert.equal(isDocsMarkdownPath('src/nuxt/README.md'), false)
})

test('buildPageMeta gives root README order 0 and optional index slug', () => {
  const page = buildPageMeta('README.md', '# Project\n\nText')
  assert.equal(page.slug, 'readme')
  assert.equal(page.title, 'Project')
  assert.equal(page.order, 0)

  const index = buildPageMeta('README.md', '# Project', { rootReadmeIsIndex: true })
  assert.equal(index.slug, '')
  assert.equal(index.order, 0)
})

test('rewriteHref links between root README and docs pages', () => {
  const fromReadme = { ...context, path: 'README.md' }
  assert.equal(
    rewriteHref('docs/runbook.md#start', { ...fromReadme, knownSlugs: new Set(['', 'runbook']) }),
    '/docs/plan/runbook#start',
  )
  assert.equal(
    rewriteHref('docs/guide.md', { ...fromReadme, knownSlugs: new Set(['', 'guide']) }),
    '/docs/plan/guide',
  )
  assert.equal(
    rewriteHref('src/rust/README.md', { ...fromReadme, knownSlugs: new Set(['']) }),
    'https://github.com/simonbrundin/plan/blob/main/src/rust/README.md',
  )

  const fromDocs = { ...context, path: 'docs/guide.md' }
  assert.equal(
    rewriteHref('../README.md', { ...fromDocs, knownSlugs: new Set(['', 'readme']) }),
    '/docs/plan/readme',
  )
  assert.equal(
    rewriteHref('../README.md', { ...fromDocs, knownSlugs: new Set(['']) }),
    '/docs/plan',
  )
})

test('rewriteImageSrc proxies README assets outside docs when safe', () => {
  const readme = { ...context, path: 'README.md' }
  assert.equal(
    rewriteImageSrc('./assets/logo.png', readme),
    '/api/docs/plan/file?path=assets%2Flogo.png',
  )
  assert.equal(rewriteImageSrc('https://example.com/a.png', readme), 'https://example.com/a.png')
  assert.equal(rewriteImageSrc('./scripts/build.sh', readme), './scripts/build.sh')
  assert.equal(rewriteImageSrc('./.github/logo.png', readme), './.github/logo.png')
  assert.equal(isSafeNonDocsAssetPath('assets/logo.png'), true)
  assert.equal(isSafeNonDocsAssetPath('.github/logo.png'), false)
  assert.equal(isSafeNonDocsAssetPath('assets/script.sh'), false)
})

test('repoDocsInfoFromTree counts root README as docs', () => {
  const info = (paths: string[]) =>
    repoDocsInfoFromTree(paths.map((path) => ({ path, type: 'blob' })))

  assert.deepEqual(info(['README.md']), {
    hasDocs: true,
    hasRunbook: false,
    serviceRunbooks: [],
  })
  assert.deepEqual(info(['README.mdx', 'docs/runbook.md']), {
    hasDocs: true,
    hasRunbook: true,
    serviceRunbooks: [],
  })
  assert.deepEqual(info(['src/nuxt/README.md']), {
    hasDocs: false,
    hasRunbook: false,
    serviceRunbooks: [],
  })
})
