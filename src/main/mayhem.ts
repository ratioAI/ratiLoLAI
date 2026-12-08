import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { MayhemData, MayhemPersonal } from '@shared/types'
import { QUEUE_IDS } from '@shared/types'
import {
  buildMayhemData,
  type AmAugmentRow,
  type AmComboRow,
  type AmFile,
  type AugmentList,
  type CherryAugment,
  mayhemPool,
  mayhemPools
} from '@shared/mayhem'

const CDRAGON = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global'
const ARAM_MAYHEM = 'https://arammayhem.com/data/v1/latest'
const MAX_AGE_MS = 12 * 3600 * 1000
/** after a failed download the saved copy is used for this long before the next try */
const RETRY_MS = 10 * 60 * 1000

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': 'ratioAI (github.com/ratioAI/ratiLoLAI)' } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return (await res.json()) as T
}

/** Why a download failed. fetch() only says "fetch failed", the reason (DNS, timeout, refused) is in its cause. */
function failure(err: unknown): string {
  const error = err as Error & { cause?: { code?: string; message?: string } }
  const cause = error.cause?.code ?? error.cause?.message
  return cause ? `${error.message}: ${cause}` : error.message
}

const stamp = (data: MayhemData): string => new Date(data.fetchedAt).toISOString().slice(0, 16)

/**
 * ARAM: Mayhem augment data. Mayhem matches are private in the public API, and Riot's policy forbids
 * showing win rates of augments ("Products cannot display win rates for Augments"), so this only uses open data: the client augment list from CommunityDragon
 * and the CC BY 4.0 pick-rate / combo dataset of arammayhem.com.
 */
export class MayhemService {
  private data: MayhemData | null = null
  private loading: Promise<MayhemData> | null = null
  /** the saved copy stands in after a failed download until then */
  private retryAt = 0

  constructor(
    private readonly cacheFile: string,
    private language: string,
    private readonly log: (message: string) => void = () => undefined
  ) {}

  setLanguage(language: string): void {
    if (language !== this.language) {
      this.language = language
      this.data = null
      this.retryAt = 0
    }
  }

  get(): Promise<MayhemData> {
    if (this.data && (Date.now() - this.data.fetchedAt < MAX_AGE_MS || Date.now() < this.retryAt)) return Promise.resolve(this.data)
    // share one request between concurrent callers
    this.loading ??= this.load().finally(() => (this.loading = null))
    return this.loading
  }

  /** The saved copy if it has augments and is in the wanted language's file, otherwise null. */
  private async saved(): Promise<{ language?: string; data: MayhemData } | null> {
    try {
      const cached = JSON.parse(await readFile(this.cacheFile, 'utf8')) as { language?: string; data: MayhemData }
      return Object.keys(cached.data?.augments ?? {}).length ? cached : null
    } catch {
      return null
    }
  }

  private async load(): Promise<MayhemData> {
    // Right after the start a recent saved copy answers at once and the download follows in the
    // background: a slow or unreachable source used to hold up everything that needs the augment
    // names for as long as the request took to fail (18 s on 2026-11-21).
    if (!this.data) {
      const saved = await this.saved()
      if (saved && saved.language === this.language && Date.now() - saved.data.fetchedAt < MAX_AGE_MS) {
        const language = this.language
        this.data = saved.data
        // until the download is through, the saved copy counts as checked
        this.retryAt = Date.now() + RETRY_MS
        void this.download().then(
          (data) => {
            if (this.language !== language) return
            this.data = data
            this.retryAt = 0
          },
          (err) => this.log(`Mayhem data: download failed (${failure(err)}) – using the saved copy from ${stamp(saved.data)}`)
        )
        return saved.data
      }
    }
    try {
      const data = await this.download()
      this.data = data
      this.retryAt = 0
      return data
    } catch (err) {
      // offline or a bad answer: fall back to the last saved copy, however old it is, and try again later
      const reason = failure(err)
      const cached = await this.saved()
      if (!cached) {
        this.log(`Mayhem data unavailable: ${reason}; no saved copy with augments`)
        throw new Error(`Mayhem data unavailable: ${reason}`)
      }
      this.data = cached.data
      this.retryAt = Date.now() + RETRY_MS
      this.log(`Mayhem data: download failed (${reason}) – using the saved copy from ${stamp(cached.data)}`)
      return cached.data
    }
  }

  /** Downloads the data and saves it. Throws when a source is down or the answer has no augments. */
  private async download(): Promise<MayhemData> {
    const locale = this.language.toLowerCase()
    // only the English list is required, everything else degrades gracefully
    const [english, localized, augments, combos, augmentLists] = await Promise.all([
      fetchJson<CherryAugment[]>(`${CDRAGON}/default/v1/cherry-augments.json`),
      locale === 'en_us'
        ? Promise.resolve(null)
        : fetchJson<CherryAugment[]>(`${CDRAGON}/${locale}/v1/cherry-augments.json`).catch(() => null),
      fetchJson<AmFile<AmAugmentRow>>(`${ARAM_MAYHEM}/augments.json`).catch(() => null),
      fetchJson<AmFile<AmComboRow>>(`${ARAM_MAYHEM}/combos.json`).catch(() => null),
      fetchJson<AugmentList[]>(`${CDRAGON}/default/v1/augment-lists.json`).catch(() => null)
    ])
    // KIWI plus the pools of single map skins (KIWI_JADE), so their extra augments are known too
    const data = buildMayhemData(
      english,
      localized ?? english,
      augments,
      combos,
      Date.now(),
      mayhemPool(augmentLists),
      augmentLists ? mayhemPools(augmentLists) : undefined
    )
    const count = Object.keys(data.augments).length
    // A source that is down or half updated can give a list without augments. That is a failed
    // download: it must not replace a good saved copy (the card recognition matches titles against it)
    if (!count)
      throw new Error(
        `no augments in the answer (client list ${english.length}, Mayhem pool ${augmentLists ? 'ok' : 'missing'}, pick rates ${augments ? 'ok' : 'missing'})`
      )
    await mkdir(dirname(this.cacheFile), { recursive: true })
    await writeFile(this.cacheFile, JSON.stringify({ language: this.language, data }))
    const mapPools = Object.keys(mayhemPools(augmentLists)).filter((name) => name !== 'KIWI')
    this.log(`Mayhem data: ${count} augments${augments ? '' : ' (no pick rates)'}${mapPools.length ? `, map pools: ${mapPools.join(', ')}` : ''}`)
    return data
  }
}

// Personal Mayhem stats, read from the local League client's match history

interface LcuHistoryGame {
  gameId: number
  queueId: number
  gameMode: string
  gameCreation: number
  participants: { participantId: number; championId: number; stats: Record<string, unknown> }[]
  participantIdentities?: { participantId: number; player?: { puuid?: string } }[]
}

export interface LcuHistory {
  games?: { games?: LcuHistoryGame[] }
}

// KIWI is the internal game mode name of ARAM: Mayhem
export function isMayhemGame(game: { queueId: number; gameMode: string }): boolean {
  return (QUEUE_IDS.mayhem as readonly number[]).includes(game.queueId) || game.gameMode === 'KIWI'
}

/** Aggregates the player's own Mayhem games (augments are the playerAugmentN fields). */
export function personalMayhemStats(history: LcuHistory, puuid: string | null): MayhemPersonal {
  const result: MayhemPersonal = { games: 0, wins: 0, augments: [], champions: [], recent: [] }
  // picks only: Riot's policy forbids showing win rates of augments ("Products cannot display win rates for Augments")
  const augmentStats = new Map<number, number>()
  const championStats = new Map<number, { games: number; wins: number }>()

  for (const game of history.games?.games ?? []) {
    if (!isMayhemGame(game)) continue
    const participantId = puuid
      ? game.participantIdentities?.find((identity) => identity.player?.puuid === puuid)?.participantId
      : undefined
    // the client's own history sometimes only contains the local player, so take the single entry then
    const me =
      game.participants.find((participant) => participant.participantId === participantId) ??
      (game.participants.length === 1 ? game.participants[0] : undefined)
    if (!me) continue
    const win = me.stats.win === true
    // playerAugment1..N, sorted numerically so playerAugment10 comes after playerAugment9
    const augments = Object.entries(me.stats)
      .filter(([key, value]) => /^playerAugment\d+$/.test(key) && typeof value === 'number' && value > 0)
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([, value]) => value as number)

    result.games++
    if (win) result.wins++
    for (const id of augments) augmentStats.set(id, (augmentStats.get(id) ?? 0) + 1)
    const championRecord = championStats.get(me.championId) ?? { games: 0, wins: 0 }
    championRecord.games++
    if (win) championRecord.wins++
    championStats.set(me.championId, championRecord)
    result.recent.push({ gameId: game.gameId, championId: me.championId, win, augments, createdAt: game.gameCreation })
  }

  result.augments = [...augmentStats.entries()].map(([id, games]) => ({ id, games })).sort((a, b) => b.games - a.games)
  result.champions = [...championStats.entries()]
    .map(([championId, record]) => ({ championId, ...record }))
    .sort((a, b) => b.games - a.games)
  result.recent.sort((a, b) => b.createdAt - a.createdAt)
  return result
}

/** One player's results in a mode from their client match history (gameId → won). */
export function modeResults(history: LcuHistory, puuid: string, mode: 'mayhem' | 'aram'): Map<number, boolean> {
  const results = new Map<number, boolean>()
  for (const game of history.games?.games ?? []) {
    const match =
      mode === 'mayhem' ? isMayhemGame(game) : (QUEUE_IDS.aram as readonly number[]).includes(game.queueId) || game.gameMode === 'ARAM'
    if (!match) continue
    const participantId = game.participantIdentities?.find((identity) => identity.player?.puuid === puuid)?.participantId
    const me =
      game.participants.find((participant) => participant.participantId === participantId) ??
      (game.participants.length === 1 ? game.participants[0] : undefined)
    if (!me) continue
    results.set(game.gameId, me.stats.win === true)
  }
  return results
}

/** Games and wins of one player in a mode, taken from that player's client match history. */
export function modeRecord(history: LcuHistory, puuid: string, mode: 'mayhem' | 'aram'): { games: number; wins: number } {
  const results = modeResults(history, puuid, mode)
  return { games: results.size, wins: [...results.values()].filter(Boolean).length }
}
