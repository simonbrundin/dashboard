import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GoldenPathInput } from '../shared/types/goldenPath.ts'
import {
  appendInfrastructureApp,
  applyTemplateContent,
  buildInfrastructureFiles,
  defaultServiceDomain,
  enableBackupSecretInKustomization,
  hasInfrastructureApp,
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
