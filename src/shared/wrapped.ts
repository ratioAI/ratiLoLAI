/**
 * The month recap as a story to scroll through, like a year-end wrap-up: the month in numbers, a
 * guess, every moment with a clip of it playing behind, who you were this month, and the month's
 * video to share. Pure functions: which clip goes behind which slide, the title of the month and
 * the guess. The window (components/RecapStory.tsx) only draws them.
 */
import type { Clip } from './types'
import type { MonthRecap, RecapKind, RecapMoment } from './recap'

/** Clip kinds that fit a moment best, best first. Anything else is ranked by its highlight score. */
const FITTING: Partial<Record<RecapKind, string[]>> = {
  penta: ['auto:penta'],
  feeder: ['auto:death'],
  serialTroll: ['auto:death'],
  lossStreak: ['auto:death'],
  nemesis: ['auto:death'],
  thrown: ['auto:death', 'auto:gameEnd'],
  comeback: ['auto:ace', 'auto:gameEnd', 'auto:penta', 'auto:quadra'],
  winStreak: ['auto:ace', 'auto:penta', 'auto:quadra', 'auto:triple'],
  longest: ['auto:gameEnd', 'auto:ace']
}

/** Clips of a game of the month that can play behind a slide (exports are edits, not moments). */
function monthClips(recap: MonthRecap, clips: readonly Clip[]): Clip[] {
  const games = new Set(recap.gameIds)
  return clips.filter((clip) => clip.kind !== 'export' && clip.gameId !== null && games.has(clip.gameId))
}

/** Better clips first: highlight score, then favourites, then the newer one. */
function byWorth(a: Clip, b: Clip): number {
  return (b.highlight?.score ?? -1) - (a.highlight?.score ?? -1) || Number(b.favorite) - Number(a.favorite) || b.createdAt - a.createdAt
}

/** The games a moment is about: its own game first, then the others. */
export function momentGames(moment: RecapMoment): number[] {
  const ids = [...(moment.gameId !== undefined ? [moment.gameId] : []), ...(moment.gameIds ?? [])]
  return [...new Set(ids)]
}

/**
 * The best clip for one moment: a clip of the moment's own game or games, of a fitting kind if
 * there is one (the pentakill itself, a death for the feeder), else the one most worth watching.
 * A clip not shown yet is preferred; when only shown ones are left, the best of them plays again.
 */
export function clipForMoment(moment: RecapMoment, clips: readonly Clip[], used: ReadonlySet<number> = new Set()): Clip | null {
  const games = momentGames(moment)
  if (!games.length) return null
  const ofMoment = new Set(games)
  const fitting = FITTING[moment.kind] ?? []
  const rank = (clip: Clip): number => {
    const kind = fitting.indexOf(clip.kind)
    return kind === -1 ? fitting.length : kind
  }
  const candidates = clips
    .filter((clip) => clip.kind !== 'export' && clip.gameId !== null && ofMoment.has(clip.gameId))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        // the moment's own game before the rest of its games (the game that ended the streak, the last penta)
        Number(a.gameId !== moment.gameId) - Number(b.gameId !== moment.gameId) ||
        byWorth(a, b)
    )
  return candidates.find((clip) => !used.has(clip.id)) ?? candidates[0] ?? null
}

/** Who you were this month, as one title and a line under it. `from` is the moment it rests on. */
export interface MonthTitle {
  title: string
  line: string
  from: RecapKind | null
}

/**
 * The title of the month, from the strongest thing that happened to you (not to a premade): a
 * pentakill beats a comeback beats a streak … The fallback depends on how much you played.
 */
export function monthTitle(recap: MonthRecap): MonthTitle {
  const mine = (kind: RecapKind): RecapMoment | undefined =>
    recap.moments.find((moment) => moment.kind === kind && (moment.me === undefined || moment.me))
  const rate = recap.games ? recap.wins / recap.games : 0
  const penta = mine('penta')
  if (penta) return { title: 'The Pentakill Hunter', line: 'Five kills, one fight, no witnesses left.', from: 'penta' }
  const mvp = mine('mvpKing')
  if (mvp) return { title: 'The Carry', line: `MVP ${mvp.value}× – your team had it easy.`, from: 'mvpKing' }
  if (mine('comeback')) return { title: 'The Comeback King', line: 'Down and out is just the start for you.', from: 'comeback' }
  const streak = mine('winStreak')
  if (streak && streak.value >= 5) return { title: 'Unstoppable', line: `${streak.value} wins in a row.`, from: 'winStreak' }
  const feeder = mine('feeder')
  if (feeder) return { title: 'The Grey-Screen Enjoyer', line: `${feeder.value} deaths in one game. Respect.`, from: 'feeder' }
  if (recap.games >= 3 && rate >= 0.6)
    return { title: 'The Closer', line: `You won ${Math.round(rate * 100)} % of your games.`, from: 'bestGame' }
  if (mine('lossStreak')) return { title: 'The Stubborn One', line: 'Lost a few in a row and queued again anyway.', from: 'lossStreak' }
  if (recap.games >= 30) return { title: 'The Grinder', line: `${recap.games} games in one month.`, from: 'mostPlayed' }
  return { title: 'The Regular', line: 'Showed up, played, had fun.', from: 'mostPlayed' }
}

/** A guess before the answer: how many games you won, with two wrong numbers next to the right one. */
export interface RecapQuiz {
  question: string
  options: number[]
  answer: number
}

/** null when the month is too small to guess (fewer than three games). */
export function winsQuiz(recap: MonthRecap): RecapQuiz | null {
  if (recap.games < 3) return null
  const answer = recap.wins
  const step = Math.max(1, Math.round(recap.games * 0.15))
  const picks = new Set<number>([answer])
  // wrong numbers close to the right one, on both sides where there is room
  for (const offset of [step, -step, 2 * step, -2 * step, 1, -1, 2, -2]) {
    if (picks.size === 3) break
    const value = answer + offset
    if (value >= 0 && value <= recap.games) picks.add(value)
  }
  if (picks.size < 3) return null
  return {
    question: `You played ${recap.games} games. How many did you win?`,
    options: [...picks].sort((a, b) => a - b),
    answer
  }
}

/** What plays behind each slide, worked out once for the whole story. */
export interface StoryClips {
  /** the month in numbers: the best clip of the month */
  opener: Clip | null
  /** one per moment, in the order of recap.moments */
  moments: (Clip | null)[]
  /** behind the title of the month */
  title: Clip | null
  /** the end: the three best clips of the month */
  best: Clip[]
}

export function storyClips(recap: MonthRecap, clips: readonly Clip[]): StoryClips {
  const pool = monthClips(recap, clips)
  const ranked = [...pool].sort(byWorth)
  const opener = ranked[0] ?? null
  const used = new Set<number>(opener ? [opener.id] : [])
  const moments = recap.moments.map((moment) => {
    const clip = clipForMoment(moment, pool, used)
    if (clip) used.add(clip.id)
    return clip
  })
  const from = monthTitle(recap).from
  const index = from ? recap.moments.findIndex((moment) => moment.kind === from) : -1
  const title = (index >= 0 ? moments[index] : null) ?? opener
  return { opener, moments, title, best: ranked.slice(0, 3) }
}

const gold = (value: number): string => `${(value / 1000).toFixed(1)}k`
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** The one big number of a moment's slide, as it is written there. */
export function momentFigure(moment: RecapMoment): string {
  switch (moment.kind) {
    case 'bestGame':
      return moment.kda ? moment.kda.join('/') : String(moment.value)
    case 'serialTroll':
    case 'mvpKing':
      return `${moment.value}×`
    case 'comeback':
    case 'thrown':
      return gold(moment.value)
    case 'longest':
      return clock(moment.value)
    case 'nemesis':
      // your record against it, wins first
      return `${(moment.extra ?? 0) - moment.value}–${moment.value}`
    default:
      return String(moment.value)
  }
}

/** One line of the month's receipt. */
export interface ReceiptRow {
  label: string
  value: string
}

/** The month as a till receipt: every number added up, the title as the total, the games as a barcode. */
export interface Receipt {
  rows: ReceiptRow[]
  total: string
  /** one bar per game, oldest first: true for a win (a wide bar), false for a loss */
  barcode: boolean[]
}

const thousands = (value: number): string => (value >= 10_000 ? `${Math.round(value / 1000)}k` : value.toLocaleString('en-GB'))
const hours = (seconds: number): string => {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}

export function monthReceipt(recap: MonthRecap): Receipt {
  const { totals } = recap
  const kda = (totals.kills + totals.assists) / Math.max(1, totals.deaths)
  const rows: ReceiptRow[] = [
    { label: 'Games', value: String(recap.games) },
    { label: 'Won / lost', value: `${recap.wins} / ${recap.games - recap.wins}` },
    { label: 'Time played', value: hours(recap.seconds) },
    { label: 'Champions', value: String(totals.champions) },
    { label: 'K / D / A', value: `${totals.kills} / ${totals.deaths} / ${totals.assists}` },
    { label: 'KDA', value: kda.toFixed(2) },
    { label: 'Damage dealt', value: thousands(totals.damage) },
    { label: 'Gold earned', value: thousands(totals.gold) },
    ...(totals.pentas ? [{ label: 'Pentakills', value: String(totals.pentas) }] : []),
    { label: 'Longest game', value: clock(totals.longest) }
  ]
  return { rows, total: monthTitle(recap).title, barcode: recap.results }
}
