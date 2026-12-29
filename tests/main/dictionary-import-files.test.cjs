const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const esbuild = require('esbuild')

const root = path.resolve(__dirname, '../..')
const importFilesCode = esbuild.buildSync({
  entryPoints: [path.join(root, 'src/main/dictionary-import-files.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false
}).outputFiles[0].text
const importFilesModule = new Module(path.join(root, 'src/main/dictionary-import-files.ts'))
importFilesModule.filename = path.join(root, 'src/main/dictionary-import-files.ts')
importFilesModule._compile(importFilesCode, importFilesModule.filename)
const {
  createDictionaryFolderImportPreview,
  createDictionaryImportPreview,
  resolveDictionaryImportFolder
} = importFilesModule.exports

function createFixture(t) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dictol-dictionary-import-'))
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }))
  const dictionaryDir = path.join(rootDir, 'Japanese')
  fs.mkdirSync(path.join(dictionaryDir, 'images'), { recursive: true })

  const files = [
    'foo.mdx',
    'foo.mdd',
    'foo.1.mdd',
    'foo.css',
    'foo.png',
    'bar.mdx',
    'bar.mdd',
    'bar.css',
    'bar.png',
    'shared.css',
    'orphan.mdd',
    'images/background.png'
  ]
  for (const file of files) {
    fs.writeFileSync(path.join(dictionaryDir, file), file)
  }

  return {
    rootDir,
    dictionaryDir,
    fooMdx: path.join(dictionaryDir, 'foo.mdx'),
    barMdx: path.join(dictionaryDir, 'bar.mdx')
  }
}

test('folder import allows multiple MDX files in one directory and attributes companion files', async (t) => {
  const fixture = createFixture(t)
  const plans = await resolveDictionaryImportFolder(fixture.rootDir)
  assert.deepEqual(
    plans.map((plan) => path.basename(plan.mdxPath)),
    ['bar.mdx', 'foo.mdx']
  )

  const fooPlan = plans.find((plan) => plan.mdxPath === fixture.fooMdx)
  const barPlan = plans.find((plan) => plan.mdxPath === fixture.barMdx)
  assert.ok(fooPlan)
  assert.ok(barPlan)

  const fooFiles = fooPlan.sourceFiles.map((file) => file.relativePath)
  assert.deepEqual(fooFiles.sort(), [
    'foo.1.mdd',
    'foo.css',
    'foo.mdd',
    'foo.mdx',
    'foo.png',
    'shared.css'
  ])

  const barFiles = barPlan.sourceFiles.map((file) => file.relativePath)
  assert.deepEqual(barFiles.sort(), ['bar.css', 'bar.mdd', 'bar.mdx', 'bar.png', 'shared.css'])

  const preview = await createDictionaryFolderImportPreview(fixture.rootDir)
  assert.equal(preview.dictionaries.length, 2)
  assert.equal(
    preview.dictionaries.find((item) => item.mdxPath === fixture.barMdx)?.resourceFileCount,
    5
  )
})

test('single dictionary import excludes another same-directory MDX resources but keeps shared files', async (t) => {
  const fixture = createFixture(t)
  const preview = await createDictionaryImportPreview(fixture.fooMdx)
  const relativePaths = preview.files.map((file) => file.relativePath).sort()

  assert.deepEqual(relativePaths, [
    'foo.1.mdd',
    'foo.css',
    'foo.mdd',
    'foo.mdx',
    'foo.png',
    'images/background.png',
    'shared.css'
  ])
  assert.equal(preview.icon?.relativePath, 'foo.png')
  assert.equal(preview.files.find((file) => file.relativePath === 'foo.png')?.required, true)
  assert.equal(
    preview.files.some((file) => file.relativePath.startsWith('bar.')),
    false
  )
})

test('folder scan excludes only already imported MDX files, not their directory siblings', async (t) => {
  const fixture = createFixture(t)

  const remaining = await resolveDictionaryImportFolder(fixture.rootDir, [fixture.fooMdx])
  assert.deepEqual(
    remaining.map((plan) => plan.mdxPath),
    [fixture.barMdx]
  )

  const preview = await createDictionaryFolderImportPreview(fixture.rootDir, [fixture.fooMdx])
  assert.deepEqual(
    preview.dictionaries.map((item) => item.mdxPath),
    [fixture.barMdx]
  )
})
