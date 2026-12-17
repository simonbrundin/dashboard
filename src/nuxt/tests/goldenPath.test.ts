import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GoldenPathInput } from '../shared/types/goldenPath.ts'
import {
  appendInfrastructureApp,
  applyTemplateContent,
  buildInfrastructureFiles,
  buildOidcSecretManifest,
  defaultServiceDomain,
  enableBackupSecretInKustomization,
  enableSecretInKustomization,
  hasInfrastructureApp,
  OIDC_SECRET_FILE_NAME,
  oidcClientSecretName,
  parseGoldenPathInput,
  addBackupSecretRenamePatch,
  validateServiceDomain,
  validateServiceName,
} from '../shared/utils/goldenPath.ts'

function input(overrides: Partial<GoldenPathInput> = {}): GoldenPathInput {
  return {
    name: 'min-tjanst',
    description: 'En ny tjänst',
    domain: 'min-tjanst.simonbrundin.com',
    tier: 3,
    private: true,
    oidc: false,
    publicPaths: [],
    ...overrides,
  }
}

test('validateServiceName accepterar giltiga namn och avvisar ogiltiga', () => {
  assert.equal(validateServiceName('min-tjanst'), null)
  assert.equal(validateServiceName('ab'), null)
  assert.equal(validateServiceName('app123'), null)

  assert.match(validateServiceName('') ?? '', /krävs/)
  assert.match(validateServiceName('MinTjanst') ?? '', /gemener/)
  assert.match(validateServiceName('a') ?? '', /2-40/)
  assert.match(validateServiceName('ab-') ?? '', /bindestreck/)
  assert.match(validateServiceName('-ab') ?? '', /bindestreck/)
  assert.match(validateServiceName('ab_cd') ?? '', /bindestreck/)
  assert.match(validateServiceName('repo-template') ?? '', /reserverat/)
  assert.match(validateServiceName('flux-system') ?? '', /reserverat/)
  assert.match(validateServiceName('a'.repeat(41)) ?? '', /2-40/)
})

test('defaultServiceDomain och validateServiceDomain', () => {
  assert.equal(defaultServiceDomain('min-tjanst'), 'min-tjanst.simonbrundin.com')
  assert.equal(
    defaultServiceDomain('min-tjanst', 'example.com'),
    'min-tjanst.example.com',
  )
  assert.equal(validateServiceDomain('app.simonbrundin.com'), null)
  assert.equal(validateServiceDomain('App.SIMONBRUNDIN.nu'), null)
  assert.match(validateServiceDomain('single') ?? '', /minst två/)
  assert.match(validateServiceDomain('foo..bar') ?? '', /Ogiltig/)
  assert.match(validateServiceDomain('-foo.bar') ?? '', /Ogiltig/)
  assert.match(validateServiceDomain('') ?? '', /krävs/)
})

test('parseGoldenPathInput fyller i standardvärden och normaliserar', () => {
  const defaults = parseGoldenPathInput({ name: '  min-tjanst  ' })
  assert.equal(defaults.ok, true)
  if (!defaults.ok) return
  assert.deepEqual(defaults.input, {
    name: 'min-tjanst',
    description: '',
    domain: 'min-tjanst.simonbrundin.com',
    tier: 3,
    private: true,
    oidc: false,
    publicPaths: [],
  })

  const custom = parseGoldenPathInput({
    name: 'min-tjanst',
    description: '  En   tjänst\nmed radbrytning  ',
    domain: 'Custom.Example.com',
    tier: '1',
    private: false,
  })
  assert.equal(custom.ok, true)
  if (!custom.ok) return
  assert.equal(custom.input.description, 'En tjänst med radbrytning')
  assert.equal(custom.input.domain, 'custom.example.com')
  assert.equal(custom.input.tier, 1)
  assert.equal(custom.input.private, false)
})

test('parseGoldenPathInput avvisar ogiltiga fält', () => {
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [{}, /krävs/],
    [{ name: 'Bad' }, /gemener/],
    [{ name: 'min-tjanst', description: 'a'.repeat(241) }, /240/],
    [{ name: 'min-tjanst', domain: 'not-a-domain' }, /minst två/],
    [{ name: 'min-tjanst', tier: 0 }, /1 och 5/],
    [{ name: 'min-tjanst', tier: 6 }, /1 och 5/],
    [{ name: 'min-tjanst', tier: 'abc' }, /1 och 5/],
  ]

  for (const [raw, pattern] of cases) {
    const result = parseGoldenPathInput(raw)
    assert.equal(result.ok, false)
    if (!result.ok) assert.match(result.message, pattern)
  }
})

test('applyTemplateContent byter mallnamn och sätter domän i app.yaml', () => {
  const content = [
    'metadata:',
    '  name: repo-template',
    '  namespace: repo-template',
    'spec:',
    '  domain: repo-template.simonbrundin.com',
    '  images:',
    '    nuxt: ghcr.io/simonbrundin/repo-template-nuxt-app:main',
    '',
  ].join('\n')

  const rendered = applyTemplateContent(
    'environments/prod/app.yaml',
    content,
    { name: 'kaffe', domain: 'kaffe.example.com' },
  )
  assert.equal(
    rendered,
    [
      'metadata:',
      '  name: kaffe',
      '  namespace: kaffe',
      'spec:',
      '  domain: kaffe.example.com',
      '  images:',
      '    nuxt: ghcr.io/simonbrundin/kaffe-nuxt-app:main',
      '',
    ].join('\n'),
  )

  const other = applyTemplateContent(
    'README.md',
    '# repo-template\ndomain: repo-template.simonbrundin.com',
    { name: 'kaffe', domain: 'kaffe.example.com' },
  )
  assert.equal(
    other,
    '# kaffe\ndomain: kaffe.simonbrundin.com',
  )
  assert.equal(
    applyTemplateContent('src/rust/Cargo.toml', 'name = "annat"', {
      name: 'kaffe',
      domain: 'kaffe.example.com',
    }),
    'name = "annat"',
  )
})

test('parseGoldenPathInput hanterar OIDC-skydd och publika undantag', () => {
  assert.equal(oidcClientSecretName('kaffe'), 'kaffe-oidc-client')
  const oidc = parseGoldenPathInput({
    name: 'min-tjanst',
    oidc: true,
    publicPaths: '/publik/\n/om-oss, /_nuxt\n/publik',
  })
  assert.equal(oidc.ok, true)
  if (!oidc.ok) return
  assert.equal(oidc.input.oidc, true)
  assert.deepEqual(oidc.input.publicPaths, ['/publik', '/om-oss'])

  const arrayPaths = parseGoldenPathInput({
    name: 'min-tjanst',
    oidc: true,
    publicPaths: ['/publik', '/favicon.ico', '/publik'],
  })
  assert.equal(arrayPaths.ok, true)
  if (!arrayPaths.ok) return
  assert.deepEqual(arrayPaths.input.publicPaths, ['/publik'])

  const wholeDomain = parseGoldenPathInput({
    name: 'min-tjanst',
    oidc: true,
  })
  assert.equal(wholeDomain.ok, true)
  if (!wholeDomain.ok) return
  assert.deepEqual(wholeDomain.input.publicPaths, [])
})

test('parseGoldenPathInput avvisar ogiltiga OIDC-fält', () => {
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [
      { name: 'min-tjanst', oidc: true, publicPaths: 'publik' },
      /börjar med \//,
    ],
    [
      { name: 'min-tjanst', oidc: true, publicPaths: '/' },
      /gör hela domänen publik/,
    ],
    [
      { name: 'min-tjanst', oidc: false, publicPaths: '/publik' },
      /kräver att Zitadel-skydd är påslaget/,
    ],
    [
      { name: 'min-tjanst', oidc: true, publicPaths: '/a?b' },
      /Ogiltig sökväg/,
    ],
  ]

  for (const [raw, pattern] of cases) {
    const result = parseGoldenPathInput(raw)
    assert.equal(result.ok, false)
    if (!result.ok) assert.match(result.message, pattern)
  }
})

test('applyTemplateContent lägger till spec.oidc med publicPaths i app.yaml', () => {
  const template = [
    'metadata:',
    '  name: repo-template',
    '  namespace: repo-template',
    'spec:',
    '  domain: repo-template.simonbrundin.com',
    '  images:',
    '    nuxt: ghcr.io/simonbrundin/repo-template-nuxt-app:main',
    '    api: ghcr.io/simonbrundin/repo-template-rust-api:main',
    '',
  ].join('\n')

  const rendered = applyTemplateContent('environments/prod/app.yaml', template, {
    name: 'kaffe',
    domain: 'kaffe.example.com',
    oidc: true,
    oidcClientId: '404080202956671959',
    publicPaths: ['/publik'],
  })
  assert.match(rendered, /name: kaffe/)
  assert.match(rendered, /domain: kaffe\.example\.com/)
  assert.match(rendered, /\n {2}oidc:\n/)
  assert.match(rendered, /clientID: "404080202956671959"/)
  assert.match(rendered, /clientSecretName: kaffe-oidc-client/)
  assert.match(rendered, /publicPaths:\n {6}- "\/publik"/)
  assert.equal(rendered.includes('repo-template'), false)

  const withoutExceptions = applyTemplateContent('environments/prod/app.yaml', template, {
    name: 'kaffe',
    domain: 'kaffe.example.com',
    oidc: true,
    oidcClientId: '123456',
    publicPaths: [],
  })
  assert.match(withoutExceptions, /clientID: "123456"/)
  assert.equal(withoutExceptions.includes('publicPaths'), false)

  const publicTemplate = applyTemplateContent('environments/prod/app.yaml', template, {
    name: 'kaffe',
    domain: 'kaffe.example.com',
  })
  assert.equal(publicTemplate.includes('oidc'), false)
})

test('buildInfrastructureFiles bygger gitrepository, kustomization och app-kustomization', () => {
  const files = buildInfrastructureFiles({
    owner: 'simonbrundin',
    input: input({ description: 'En "ny" tjänst', tier: 2 }),
  })

  assert.deepEqual(
    files.map(file => file.path),
    [
      'infrastructure-flux/apps/min-tjanst/gitrepository.yaml',
      'infrastructure-flux/apps/min-tjanst/flux-kustomization.yaml',
      'infrastructure-flux/apps/min-tjanst/kustomization.yaml',
    ],
  )
  assert.equal(files.every(file => file.action === 'create'), true)

  const gitRepo = files[0]!.content
  assert.match(gitRepo, /name: min-tjanst/)
  assert.match(gitRepo, /namespace: flux-system/)
  assert.match(gitRepo, /url: ssh:\/\/git@github\.com\/simonbrundin\/min-tjanst/)
  assert.match(gitRepo, /name: flux-git-ssh-key/)

  const flux = files[1]!.content
  assert.match(flux, /name: min-tjanst/)
  assert.match(flux, /path: environments\/prod/)
  assert.match(flux, /targetNamespace: min-tjanst/)
  assert.match(flux, /idp\.simonbrundin\.com\/description: "En \\"ny\\" tjänst"/)
  assert.match(flux, /idp\.simonbrundin\.com\/tier: "2"/)
  assert.match(flux, /provider: sops/)
  assert.match(flux, /name: sops-age/)

  assert.match(files[2]!.content, /- gitrepository.yaml/)
  assert.match(files[2]!.content, /- flux-kustomization.yaml/)

  const withoutDescription = buildInfrastructureFiles({
    owner: 'simonbrundin',
    input: input({ description: '' }),
  })
  assert.equal(
    withoutDescription[1]!.content.includes('idp.simonbrundin.com/description'),
    false,
  )
})

test('infrastructure-applistan kan kontrolleras och utökas idempotent', () => {
  const list = [
    'apiVersion: kustomize.config.k8s.io/v1beta1',
    'kind: Kustomization',
    'resources:',
    '  - bootstrap',
    '  - foodflow',
    '',
  ].join('\n')

  assert.equal(hasInfrastructureApp(list, 'foodflow'), true)
  assert.equal(hasInfrastructureApp(list, 'mixmaker'), false)
  assert.equal(hasInfrastructureApp(list, 'food'), false)
  assert.equal(hasInfrastructureApp(list, 'mixmaker-tjanst'), false)

  const updated = appendInfrastructureApp(list, 'mixmaker')
  assert.equal(
    updated,
    'apiVersion: kustomize.config.k8s.io/v1beta1\n'
      + 'kind: Kustomization\n'
      + 'resources:\n'
      + '  - bootstrap\n'
      + '  - foodflow\n'
      + '  - mixmaker\n',
  )
  assert.equal(appendInfrastructureApp(updated, 'mixmaker'), updated)
})

test('buildOidcSecretManifest och enableSecretInKustomization lägger till oidc.enc.yaml', () => {
  const manifest = buildOidcSecretManifest('kaffe', 'hemlig-klient-hemlighet')
  assert.match(manifest, /name: kaffe-oidc-client/)
  assert.match(manifest, /namespace: kaffe/)
  assert.match(manifest, /type: Opaque/)
  assert.match(manifest, /client-secret: "hemlig-klient-hemlighet"/)

  const templateSecrets = [
    'apiVersion: kustomize.config.k8s.io/v1beta1',
    'kind: Kustomization',
    'resources: []',
    '',
  ].join('\n')
  const updated = enableSecretInKustomization(templateSecrets, OIDC_SECRET_FILE_NAME)
  assert.match(updated, /\nresources:\n {2}- oidc\.enc\.yaml\n/)
  assert.equal(enableSecretInKustomization(updated, OIDC_SECRET_FILE_NAME), updated)

  const both = enableSecretInKustomization(updated, 'db-backup.enc.yaml')
  assert.match(both, /- oidc\.enc\.yaml\n {2}- db-backup\.enc\.yaml\n/)
})

test('enableBackupSecretInKustomization lägger till db-backup.enc.yaml', () => {
  const templateSecrets = [
    '# Produktionshemligheter, krypterade med SOPS + age.',
    '',
    'apiVersion: kustomize.config.k8s.io/v1beta1',
    'kind: Kustomization',
    '',
    'resources: []',
    '',
  ].join('\n')

  const updated = enableBackupSecretInKustomization(templateSecrets)
  assert.match(updated, /\nresources:\n {2}- db-backup\.enc\.yaml\n/)
  assert.equal(enableBackupSecretInKustomization(updated), updated)

  const nonEmpty = 'apiVersion: v1\nkind: Kustomization\nresources:\n  - annan.yaml\n'
  assert.equal(
    enableBackupSecretInKustomization(nonEmpty),
    'apiVersion: v1\nkind: Kustomization\nresources:\n  - annan.yaml\n  - db-backup.enc.yaml\n',
  )

  assert.throws(
    () => enableBackupSecretInKustomization('apiVersion: v1\nkind: Kustomization\n'),
    /resources-lista/,
  )
})

test('addBackupSecretRenamePatch lägger till kustomize-patch för namn och namespace', () => {
  const prodKustomization = [
    'apiVersion: kustomize.config.k8s.io/v1beta1',
    'kind: Kustomization',
    'namespace: kaffe',
    'resources:',
    '  - namespace.yaml',
    '  - app.yaml',
    '  - ./db',
    '  - ./secrets',
    '',
  ].join('\n')

  const patched = addBackupSecretRenamePatch(prodKustomization, 'kaffe')
  assert.match(patched, /\npatches:\n {2}- target:\n {6}version: v1/)
  assert.match(patched, /name: dashboard-db-backup/)
  assert.match(patched, /path: \/metadata\/name/)
  assert.match(patched, /value: kaffe-db-backup/)
  assert.match(patched, /path: \/metadata\/namespace/)
  assert.match(patched, /value: kaffe/)
  assert.match(patched, /patch: \|-/)
  assert.equal(addBackupSecretRenamePatch(patched, 'kaffe'), patched)
})
