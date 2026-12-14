const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')
const { buildSync } = require('esbuild')

const { outputFiles } = buildSync({
  absWorkingDir: path.resolve(__dirname, '../..'),
  entryPoints: ['src/shared/tts.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false
})
const moduleMock = { exports: {} }
runInNewContext(outputFiles[0].text, { module: moduleMock })
const { chooseVoice } = moduleMock.exports

const voices = [
  { uri: 'compact-ru', lang: 'ru-RU', quality: 1, isDefault: false, novelty: false },
  { uri: 'enhanced-ru', lang: 'ru-RU', quality: 2, isDefault: true, novelty: false },
  { uri: 'novelty-ru', lang: 'ru-RU', quality: 3, isDefault: false, novelty: true },
  { uri: 'english', lang: 'en-US', quality: 2, isDefault: true, novelty: false }
]

test('automatic speech prefers a saved same-language voice and skips novelty voices', () => {
  assert.equal(
    chooseVoice(voices, 'ru', {
      voiceMode: 'auto',
      voicePreferences: { ru: 'compact-ru' },
      systemVoiceUri: 'english'
    }).uri,
    'compact-ru'
  )
  assert.equal(
    chooseVoice(voices, 'ru', {
      voiceMode: 'auto',
      voicePreferences: {},
      systemVoiceUri: 'english'
    }).uri,
    'enhanced-ru'
  )
})

test('manual speech falls back only to a voice in the chosen language', () => {
  assert.equal(
    chooseVoice(voices, 'ru', {
      voiceMode: 'manual',
      voicePreferences: {},
      systemVoiceUri: 'english'
    }).uri,
    'enhanced-ru'
  )
  assert.equal(
    chooseVoice(voices, 'ar', { voiceMode: 'auto', voicePreferences: {}, systemVoiceUri: null }),
    undefined
  )
})

test('manual selection does not override automatic ranking, legacy selection still works', () => {
  const config = { voiceMode: 'auto', voicePreferences: {}, systemVoiceUri: 'compact-ru' }
  assert.equal(chooseVoice(voices, 'ru', config).uri, 'compact-ru')
  assert.equal(chooseVoice(voices, 'ru', { ...config, voiceLanguage: 'ru' }).uri, 'enhanced-ru')
})
