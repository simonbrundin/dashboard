import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildNavItems,
  buildPageMeta,
  parseFrontmatter,
  renderMarkdown,
  rewriteHref,
  rewriteImageSrc,
  slugFromPath,
  sortNavItems,
  sortPages,
} from '../server/utils/docsMarkdown.ts'

const context = {
  repo: 'plan',
  fullName: 'simonbrundin/plan',
  branch: 'main',
  path: 'docs/design/design.md',
}

test('parseFrontmatter skiljer metadata från brödtext', () => {
  const raw = [
    '---',
    'title: "Från dev till produktion"',
    'order: 8',
    'group: Pipeline',
    '---',
    '',
    '# Rubrik',
    '',
    'Text',
  ].join('\n')

  const { data, body } = parseFrontmatter(raw)
  assert.equal(data.title, 'Från dev till produktion')
  assert.equal(data.order, '8')
  assert.equal(data.group, 'Pipeline')
  assert.equal(body.trim(), '# Rubrik\n\nText')
})

test('parseFrontmatter lämnar dokument utan frontmatter orörda', () => {
  const raw = '# Bara markdown'
  const { data, body } = parseFrontmatter(raw)
  assert.deepEqual(data, {})
  assert.equal(body, raw)
})

test('slugFromPath ger URL-sluggen under /docs/<repo>/', () => {
  assert.equal(slugFromPath('docs/development.md'), 'development')
  assert.equal(slugFromPath('docs/design/design.md'), 'design/design')
  assert.equal(slugFromPath('docs/index.md'), '')
  assert.equal(slugFromPath('docs/design/index.mdx'), 'design')
})

test('buildPageMeta tar titel från frontmatter, annars H1, annars filnamn', () => {
  const withFrontmatter = buildPageMeta('docs/development.md', [
    '---',
    'title: Utveckling',
    'description: Så kör du lokalt',
    'order: 2',
    'updated: 2026-11-30',
    '---',
    '# Ignorerad rubrik',
  ].join('\n'))
  assert.equal(withFrontmatter.title, 'Utveckling')
  assert.equal(withFrontmatter.description, 'Så kör du lokalt')
  assert.equal(withFrontmatter.order, 2)
  assert.equal(withFrontmatter.updated, '2026-11-30')

  const withHeading = buildPageMeta('docs/agent-platform.md', '# Agentplattform\n\nText')
  assert.equal(withHeading.title, 'Agentplattform')
  assert.equal(withHeading.order, 99)

  const fallback = buildPageMeta('docs/backup-och-aterstallning.md', 'Ingen rubrik här')
  assert.equal(fallback.title, 'Backup och aterstallning')
})

test('buildPageMeta läser nav och navOrder ur frontmatter', () => {
  const navPage = buildPageMeta('docs/lagring.md', [
    '---',
    'title: Lagring',
    'nav: true',
    'navOrder: 5',
    'icon: i-lucide-hard-drive',
    '---',
    '# Lagring',
  ].join('\n'))
  assert.equal(navPage.nav, true)
  assert.equal(navPage.navOrder, 5)
  assert.equal(navPage.icon, 'i-lucide-hard-drive')

  const plain = buildPageMeta('docs/other.md', '# Annan')
  assert.equal(plain.nav, undefined)
  assert.equal(plain.navOrder, undefined)
})

test('buildNavItems tar bara med nav: true och sorterar på navOrder', () => {
  const pages = [
    buildPageMeta('docs/b.md', '---\ntitle: Beta\nnav: true\nnavOrder: 5\nicon: i-lucide-database\n---\n# Beta'),
    buildPageMeta('docs/a.md', '---\ntitle: Alfa\nnav: true\n---\n# Alfa'),
    buildPageMeta('docs/c.md', '# Charlie'),
  ]

  const items = buildNavItems('dashboard', pages)
  assert.deepEqual(items.map((item) => item.title), ['Beta', 'Alfa'])
  assert.equal(items[0].slug, 'b')
  assert.equal(items[0].repo, 'dashboard')
  assert.equal(items[0].order, 5)
  assert.equal(items[0].icon, 'i-lucide-database')
  assert.equal(items[1].order, 99)

  assert.deepEqual(
    sortNavItems([
      { repo: 'plan', slug: 'x', title: 'Beta', order: 5 },
      { repo: 'dashboard', slug: 'y', title: 'Alfa', order: 5 },
      { repo: 'dashboard', slug: 'z', title: 'Gamma', order: 1 },
    ]).map((item) => item.title),
    ['Gamma', 'Alfa', 'Beta'],
  )
})

test('sortPages lägger index först och sorterar sedan på order och titel', () => {
  const pages = [
    buildPageMeta('docs/b.md', '# Beta'),
    buildPageMeta('docs/a.md', '---\norder: 1\n---\n# Alfa'),
    buildPageMeta('docs/index.md', '# Start'),
    buildPageMeta('docs/c.md', '---\norder: 1\n---\n# Charlie'),
  ]

  assert.deepEqual(
    sortPages(pages).map((page) => page.title),
    ['Start', 'Alfa', 'Charlie', 'Beta'],
  )
})

test('rewriteHref pekar relativa markdown-länkar mot /docs/<repo>/<slug>', () => {
  const ctx = { ...context, knownSlugs: new Set(['design/design', 'development']) }

  assert.equal(
    rewriteHref('../development.md', ctx),
    '/docs/plan/development',
  )
  assert.equal(
    rewriteHref('./design.md#färger', ctx),
    '/docs/plan/design/design#färger',
  )
  assert.equal(
    rewriteHref('../development.md', { ...ctx, knownSlugs: new Set(['design/design']) }),
    'https://github.com/simonbrundin/plan/blob/main/docs/development.md',
  )
})

test('rewriteHref/proxy för andra filer i docs och GitHub för resten', () => {
  assert.equal(
    rewriteHref('./design-option-a-cyberpunk.html', { ...context, knownSlugs: new Set() }),
    '/api/docs/plan/file?path=docs%2Fdesign%2Fdesign-option-a-cyberpunk.html',
  )
  assert.equal(
    rewriteHref('../../src/rust/README.md', { ...context, knownSlugs: new Set() }),
    'https://github.com/simonbrundin/plan/blob/main/src/rust/README.md',
  )
  assert.equal(rewriteHref('https://example.com/x', context), 'https://example.com/x')
  assert.equal(rewriteHref('#rubrik', context), '#rubrik')
})

test('rewriteImageSrc proxar bilder i docs och lämnar externa orörda', () => {
  assert.equal(
    rewriteImageSrc('./bild.png', context),
    '/api/docs/plan/file?path=docs%2Fdesign%2Fbild.png',
  )
  assert.equal(
    rewriteImageSrc('../assets/schema.svg', context),
    '/api/docs/plan/file?path=docs%2Fassets%2Fschema.svg',
  )
  assert.equal(rewriteImageSrc('https://example.com/bild.png', context), 'https://example.com/bild.png')
})

test('renderMarkdown ger rubriker id, escapar rå HTML och gör mermaid-block', () => {
  const { html, headings } = renderMarkdown([
    '# Rubrik',
    '',
    '## Ett avsnitt',
    '',
    '### Underavsnitt',
    '',
    '<script>alert(1)</script>',
    '',
    '```mermaid',
    'flowchart TD',
    '  A --> B',
    '```',
    '',
    'Se [utveckling](../development.md) och [extern](https://example.com).',
  ].join('\n'), {
    ...context,
    knownSlugs: new Set(['development']),
  })

  assert.ok(html.includes('<h2 id="ett-avsnitt">Ett avsnitt</h2>'))
  assert.ok(html.includes('<h3 id="underavsnitt">Underavsnitt</h3>'))
  assert.deepEqual(headings.map((heading) => heading.id), ['ett-avsnitt', 'underavsnitt'])
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(html.includes('<div class="mermaid">flowchart TD\n  A --&gt; B</div>'))
  assert.ok(html.includes('href="/docs/plan/development"'))
  assert.ok(html.includes('href="https://example.com"'))
})

test('renderMarkdown avbildar relativa bilder via filrouten', () => {
  const { html } = renderMarkdown('![Diagram](./bild.png)', context)
  assert.ok(html.includes('src="/api/docs/plan/file?path=docs%2Fdesign%2Fbild.png"'))
  assert.ok(html.includes('alt="Diagram"'))
})
