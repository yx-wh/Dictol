import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const CREDENTIALS_FILE_NAME = 'ai-credentials.json'

function readPlaintextApiKey(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  const apiKey = (value as Record<string, unknown>).apiKey
  return typeof apiKey === 'string' ? apiKey : ''
}

export class AiCredentialStore {
  constructor(
    private readonly credentialsPath = join(app.getPath('userData'), CREDENTIALS_FILE_NAME),
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  getApiKey(): string {
    try {
      if (!existsSync(this.credentialsPath)) return ''
      const stored = JSON.parse(readFileSync(this.credentialsPath, 'utf8')) as unknown
      if (typeof stored === 'string') {
        if (!stored || !safeStorage.isEncryptionAvailable()) return ''
        return safeStorage.decryptString(Buffer.from(stored, 'base64'))
      }
      return readPlaintextApiKey(stored)
    } catch (error) {
      console.warn('Failed to read AI credentials', error)
      return ''
    }
  }

  saveApiKey(apiKey: string): void {
    const value = apiKey.trim()
    if (!value) {
      if (existsSync(this.credentialsPath)) unlinkSync(this.credentialsPath)
      return
    }
    let contents: string
    if (this.platform === 'linux') {
      contents = `${JSON.stringify({ apiKey: value }, null, 2)}\n`
    } else {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统无法安全保存 API Key，请先启用系统密钥存储。')
      }
      contents = `${JSON.stringify(safeStorage.encryptString(value).toString('base64'))}\n`
    }
    mkdirSync(dirname(this.credentialsPath), { recursive: true })
    const temporaryPath = `${this.credentialsPath}.tmp`
    if (this.platform === 'linux') {
      writeFileSync(temporaryPath, contents, { encoding: 'utf8', mode: 0o600 })
    } else {
      writeFileSync(temporaryPath, contents, 'utf8')
    }
    renameSync(temporaryPath, this.credentialsPath)
  }
}
