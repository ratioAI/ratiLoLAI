import { describe, expect, it } from 'vitest'
import type { PatchStats } from '@shared/types'
import { emptyRoleStats } from '../src/main/crawler/aggregator'
import { buildStatsPack, decideImport, parseStatsPack, statsPackFileName, STATS_PACK_FORMAT, type StatsPackEntry } from '@shared/statsPack'

function stats(over: Partial<PatchStats> = {}): PatchStats {
  return {
    patch: '16.23',
    mode: 'aram',
    matches: 12,
    updatedAt: 1_700_000_000_000,
    bans: { '1': 3 },
    champions: { '1:ARAM': { ...emptyRoleStats(1, 'ARAM'), g: 4, w: 3 } },
    ...over
  }
}
const entry = (over: Partial<PatchStats> = {}, processed = ['EUW1_1', 'EUW1_2']): StatsPackEntry => ({ stats: stats(over), processed })
const json = (value: unknown): string => JSON.stringify(value)

describe('buildStatsPack / parseStatsPack', () => {
  it('survives a round trip through JSON', () => {
    const pack = buildStatsPack([entry(), entry({ mode: 'ranked', patch: '16.22', matches: 7 })], '1.4.0', 42)
    expect(pack).toMatchObject({ format: STATS_PACK_FORMAT, version: 1, createdAt: 42, appVersion: '1.4.0' })
    expect(parseStatsPack(json(pack))).toEqual(pack)
  })

  it('leaves out patches without matches', () => {
    const pack = buildStatsPack([entry({ matches: 0 }), entry({ patch: '16.22' })], '1.4.0', 1)
    expect(pack.entries.map((e) => e.stats.patch)).toEqual(['16.22'])
  })

  it('defaults a missing mode to ranked (files from v0.1)', () => {
    const pack = buildStatsPack([entry()], '1.4.0', 1)
    delete pack.entries[0].stats.mode
    expect(parseStatsPack(json(pack)).entries[0].stats.mode).toBe('ranked')
  })

  it('says what is wrong with a file', () => {
    expect(() => parseStatsPack('not json')).toThrow('Not a ratioAI stats file')
    expect(() => parseStatsPack(json({ format: 'something', version: 1, entries: [] }))).toThrow('Not a ratioAI stats file')
    expect(() => parseStatsPack(json([1, 2]))).toThrow('Not a ratioAI stats file')
    const newer = { ...buildStatsPack([entry()], '9.0.0', 1), version: 2 }
    expect(() => parseStatsPack(json(newer))).toThrow('This file was made by a newer ratioAI – update the app first')
    expect(() => parseStatsPack(json(buildStatsPack([], '1.4.0', 1)))).toThrow('This stats file is empty')
  })

  it('rejects entries that are not statistics', () => {
    const broken = (change: (e: StatsPackEntry) => void): string => {
      const pack = buildStatsPack([entry()], '1.4.0', 1)
      change(pack.entries[0])
      return json(pack)
    }
    const bad = 'This stats file is damaged'
    expect(() => parseStatsPack(broken((e) => (e.stats.patch = '../x')))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => ((e.stats as { mode: string }).mode = 'urf')))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => (e.stats.matches = -1)))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => (e.stats.matches = 1.5)))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => ((e.stats as { champions: unknown }).champions = [])))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => (e.stats.champions['__proto__:X'] = e.stats.champions['1:ARAM'])))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => ((e.stats.champions['1:ARAM'] as unknown as { g: unknown }).g = 'many')))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => ((e.stats.champions['1:ARAM'] as unknown as { slots: unknown }).slots = null)))).toThrow(bad)
    expect(() =>
      parseStatsPack(broken((e) => delete (e.stats.champions['1:ARAM'] as Partial<PatchStats['champions'][string]>).runes))
    ).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => ((e as { processed: unknown }).processed = [1])))).toThrow(bad)
    expect(() => parseStatsPack(broken((e) => (e.processed = ['x'.repeat(41)])))).toThrow(bad)
  })
})

describe('decideImport', () => {
  it('adds what is missing, replaces only with more matches', () => {
    expect(decideImport(null, 5)).toBe('added')
    expect(decideImport(0, 5)).toBe('added')
    expect(decideImport(10, 25)).toBe('replaced')
    expect(decideImport(25, 25)).toBe('kept')
    expect(decideImport(30, 25)).toBe('kept')
  })
})

it('names the file by its date', () => {
  expect(statsPackFileName(new Date(2026, 10, 23, 12).getTime())).toBe('ratioAI-stats-2026-11-23.json')
})
