import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EditableSettings, Platform } from '../src/shared/types'

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(`sealed:${text}`),
    decryptString: (sealed: Buffer) => sealed.toString().slice('sealed:'.length)
  }
}))

const { SettingsStore } = await import('../src/main/settings')

const newStore = () => new SettingsStore(join(mkdtempSync(join(tmpdir(), 'rc-settings-')), 'settings.json'))

describe('SettingsStore.update with what the window sends', () => {
  it('takes the region only from the list: it becomes the host the API key is sent to', () => {
    const store = newStore()
    expect(() => store.update({ platform: 'evil.example/#' as Platform })).toThrow('Unknown region')
    expect(store.get().platform).toBe('euw1')
    expect(store.update({ platform: 'kr' }).platform).toBe('kr')
  })

  it('drops extra crawl regions that are not on the list', () => {
    const store = newStore()
    const crawler = { ...store.get().crawler, extraPlatforms: ['na1', 'evil.example/#'] as Platform[] }
    expect(store.update({ crawler }).crawler.extraPlatforms).toEqual(['na1'])
  })

  it('takes only a Data Dragon locale as language, since it becomes part of a cache file name', () => {
    const store = newStore()
    expect(() => store.update({ language: '../../evil' })).toThrow('Unknown language')
    expect(store.update({ language: 'de_DE' }).language).toBe('de_DE')
  })

  it('never lets the window replace the API key or the webhook, which have their own checked calls', () => {
    const store = newStore()
    store.setDiscordWebhook('https://discord.com/api/webhooks/1/token')
    const sneaky = {
      apiKeyPlain: 'RGAPI-from-the-window',
      discordWebhookEnc: undefined,
      discordWebhookPlain: 'https://evil.example/hook',
      schema: 0
    } as unknown as Partial<EditableSettings>
    store.update(sneaky)
    expect(store.getDiscordWebhook()).toBe('https://discord.com/api/webhooks/1/token')
    expect(store.getApiKey()).toBeNull()
    expect(store.get()).not.toHaveProperty('apiKeyPlain')
  })

  it('keeps a block as it is when the window sends something that is not an object', () => {
    const store = newStore()
    const before = store.get().overlay
    store.update({ overlay: 'off' as unknown as EditableSettings['overlay'], leaguePath: 42 as unknown as string })
    expect(store.get().overlay).toEqual(before)
    expect(store.get().leaguePath).toBe('')
  })
})
