import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GameMode } from '@shared/types'
import { buildStatsPack } from '@shared/statsPack'
import { StatsStore } from '../src/main/crawler/statsStore'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ratio-stats-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** A store with `matches` counted matches for a patch and mode, written to disk. */
async function filled(folder: string, entries: { patch: string; mode: GameMode; matches: number }[]): Promise<StatsStore> {
  const store = new StatsStore(folder)
  for (const { patch, mode, matches } of entries) {
    const stored = await store.load(patch, mode)
    stored.stats.matches = matches
    stored.stats.updatedAt = 1000 + matches
    for (let i = 0; i < matches; i++) stored.processed.add(`${mode}_${patch}_${i}`)
    store.markDirty(patch, mode)
  }
  await store.flush()
  return store
}

describe('StatsStore export / import', () => {
  it('exports every patch of every mode with its counted match ids', async () => {
    const store = await filled(dir, [
      { patch: '16.23', mode: 'ranked', matches: 3 },
      { patch: '16.23', mode: 'aram', matches: 2 },
      { patch: '16.22', mode: 'aram', matches: 1 }
    ])
    const entries = await store.exportAll()
    expect(
      entries.map((entry) => `${entry.stats.mode}:${entry.stats.patch}:${entry.stats.matches}:${entry.processed.length}`).sort()
    ).toEqual(['aram:16.22:1:1', 'aram:16.23:2:2', 'ranked:16.23:3:3'])
  })

  it('imports into an empty store, readable by a fresh store on the same folder', async () => {
    const source = await filled(join(dir, 'a'), [{ patch: '16.23', mode: 'aram', matches: 4 }])
    const pack = buildStatsPack(await source.exportAll(), '1.4.0', 1)
    const target = new StatsStore(join(dir, 'b'))
    expect(await target.importPack(pack)).toEqual([{ patch: '16.23', mode: 'aram', matches: 4, decision: 'added' }])
    const reopened = await new StatsStore(join(dir, 'b')).load('16.23', 'aram')
    expect(reopened.stats.matches).toBe(4)
    expect(reopened.processed.size).toBe(4)
    expect((await new StatsStore(join(dir, 'b')).patches('aram')).map((entry) => entry.patch)).toEqual(['16.23'])
  })

  it('keeps your own data when the file has no more matches, replaces it when it has more', async () => {
    const small = buildStatsPack(
      await (await filled(join(dir, 'small'), [{ patch: '16.23', mode: 'ranked', matches: 2 }])).exportAll(),
      '1.4.0',
      1
    )
    const big = buildStatsPack(
      await (await filled(join(dir, 'big'), [{ patch: '16.23', mode: 'ranked', matches: 9 }])).exportAll(),
      '1.4.0',
      1
    )
    const mine = await filled(join(dir, 'mine'), [{ patch: '16.23', mode: 'ranked', matches: 5 }])

    expect((await mine.importPack(small))[0].decision).toBe('kept')
    expect((await mine.load('16.23', 'ranked')).stats.matches).toBe(5)

    expect((await mine.importPack(big))[0].decision).toBe('replaced')
    const now = await mine.load('16.23', 'ranked')
    expect(now.stats.matches).toBe(9)
    expect(now.processed.has('ranked_16.23_8')).toBe(true)
    expect((await new StatsStore(join(dir, 'mine')).load('16.23', 'ranked')).processed.size).toBe(9)
  })
})
