/**
 * A stats pack: every patch you crawled in one file, to hand to friends. Whoever imports it has tier
 * lists and builds without a Riot API key and without crawling. Nothing is sent anywhere – the file
 * is saved where you choose and passed on by you.
 *
 * The pack carries the ids of the matches already counted, so someone who imports it and crawls
 * later never counts a match twice.
 */
import { GAME_MODES, type GameMode, type PatchStats } from './types'

export const STATS_PACK_FORMAT = 'ratioai-stats'
export const STATS_PACK_VERSION = 1
/** A pack holds a handful of patches per mode; anything beyond this is not one of ours. */
export const MAX_PACK_ENTRIES = 200

export interface StatsPackEntry {
  stats: PatchStats
  /** ids of the matches counted in `stats` */
  processed: string[]
}

export interface StatsPack {
  format: typeof STATS_PACK_FORMAT
  version: number
  createdAt: number
  appVersion: string
  entries: StatsPackEntry[]
}

export type ImportDecision = 'added' | 'replaced' | 'kept'

export interface StatsImportRow {
  patch: string
  mode: GameMode
  matches: number
  decision: ImportDecision
}

export function buildStatsPack(entries: StatsPackEntry[], appVersion: string, now: number): StatsPack {
  return {
    format: STATS_PACK_FORMAT,
    version: STATS_PACK_VERSION,
    createdAt: now,
    appVersion,
    entries: entries.filter((entry) => entry.stats.matches > 0)
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

/** The parts of a champion's statistics every view reads: counts, the tables and the six item slots. */
const ROLE_TABLES = ['runes', 'spells', 'starters', 'core', 'boots', 'skillMax', 'skillPath', 'matchups'] as const
const isRoleStats = (value: unknown): boolean =>
  isObject(value) &&
  isCount(value.g) &&
  isCount(value.w) &&
  ROLE_TABLES.every((table) => isObject(value[table])) &&
  // files from early versions have no slots yet, the build view copes with that
  (value.slots === undefined || (Array.isArray(value.slots) && value.slots.every(isObject)))

const NOT_OURS = 'Not a ratioAI stats file'
const DAMAGED = 'This stats file is damaged'

function checkedEntry(raw: unknown): StatsPackEntry {
  if (!isObject(raw) || !isObject(raw.stats) || !Array.isArray(raw.processed)) throw new Error(DAMAGED)
  const stats = raw.stats
  const mode = stats.mode ?? 'ranked'
  const fine =
    typeof stats.patch === 'string' &&
    /^\d{1,3}\.\d{1,3}$/.test(stats.patch) &&
    typeof mode === 'string' &&
    Object.hasOwn(GAME_MODES, mode) &&
    isCount(stats.matches) &&
    typeof stats.updatedAt === 'number' &&
    Number.isFinite(stats.updatedAt) &&
    isObject(stats.bans) &&
    isObject(stats.champions) &&
    Object.entries(stats.champions).every(([key, champion]) => /^\d+:[A-Z]+$/.test(key) && isRoleStats(champion)) &&
    raw.processed.every((id) => typeof id === 'string' && id.length <= 40)
  if (!fine) throw new Error(DAMAGED)
  return { stats: { ...(stats as unknown as PatchStats), mode: mode as GameMode }, processed: raw.processed as string[] }
}

/** Reads a pack from the text of a file. Throws an Error whose message can be shown as it is. */
export function parseStatsPack(text: string): StatsPack {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error(NOT_OURS)
  }
  if (!isObject(raw) || raw.format !== STATS_PACK_FORMAT || typeof raw.version !== 'number') throw new Error(NOT_OURS)
  if (raw.version > STATS_PACK_VERSION) throw new Error('This file was made by a newer ratioAI – update the app first')
  if (!Array.isArray(raw.entries) || raw.entries.length > MAX_PACK_ENTRIES) throw new Error(DAMAGED)
  if (!raw.entries.length) throw new Error('This stats file is empty')
  return {
    format: STATS_PACK_FORMAT,
    version: raw.version,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    appVersion: typeof raw.appVersion === 'string' ? raw.appVersion.slice(0, 20) : '',
    entries: raw.entries.map(checkedEntry)
  }
}

/** Your own data is never replaced by less: the side with more matches wins, a tie keeps yours. */
export function decideImport(localMatches: number | null, incomingMatches: number): ImportDecision {
  if (!localMatches) return 'added'
  return incomingMatches > localMatches ? 'replaced' : 'kept'
}

export function statsPackFileName(now: number): string {
  const date = new Date(now)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `ratioAI-stats-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.json`
}
