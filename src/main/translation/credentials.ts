import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

type CredentialMap = Record<string, Record<string, string>>

function isCredentialMap(value: unknown): value is CredentialMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.values(value).every(
    (fields) =>
      fields !== null &&
      typeof fields === 'object' &&
      !Array.isArray(fields) &&
      Object.values(fields).every((field) => typeof field === 'string')
  )
}

export class TranslationCredentialStore {
  constructor(
    private readonly path = join(app.getPath('userData'), 'translation-credentials.json'),
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  get(providerId: string): Record<string, string> {
    return { ...this.read()[providerId] }
  }

  save(providerId: string, fields: Record<string, string>, replace = false): void {
    const all = this.read()
    all[providerId] = { ...(replace ? {} : all[providerId]), ...fields }
    this.write(all)
  }

  delete(providerId: string): void {
    const all = this.read()
    if (!Object.hasOwn(all, providerId)) return
    delete all[providerId]
    this.write(all)
  }

  private read(): CredentialMap {
    if (!existsSync(this.path)) return {}
    try {
      const stored = JSON.parse(readFileSync(this.path, 'utf8')) as unknown
      let value: unknown = stored
      if (typeof stored === 'string') {
        if (!safeStorage.isEncryptionAvailable()) return {}
        value = JSON.parse(safeStorage.decryptString(Buffer.from(stored, 'base64'))) as unknown
      }
      return isCredentialMap(value) ? value : {}
    } catch (error) {
      console.warn('Failed to read translation credentials', error)
      return {}
    }
  }

  private write(value: CredentialMap): void {
    let contents: string
    if (this.platform === 'linux') {
      contents = `${JSON.stringify(value, null, 2)}\n`
    } else {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统无法安全保存翻译服务密钥。')
      }
      const encoded = safeStorage.encryptString(JSON.stringify(value)).toString('base64')
      contents = `${JSON.stringify(encoded)}\n`
    }
    mkdirSync(dirname(this.path), { recursive: true })
    const temporaryPath = `${this.path}.tmp`
    if (this.platform === 'linux') {
      writeFileSync(temporaryPath, contents, { encoding: 'utf8', mode: 0o600 })
    } else {
      writeFileSync(temporaryPath, contents, 'utf8')
    }
    renameSync(temporaryPath, this.path)
  }
}
