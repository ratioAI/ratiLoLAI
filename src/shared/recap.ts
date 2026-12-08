/**
 * Month recap: the moments of one month of your saved games – who fed, who was the troll again and
 * again, the comeback, the pentakill. Pure functions over the saved summaries; the app reads them
 * from the game database, the web demo from its made-up history.
 *
 * Only you and your premades are ever named, like on the leaderboard and in Discord.
 */
import { teamBlame, type GameSummary, type SummaryPlayer } from './summary'

export type RecapKind =
  | 'mostPlayed'
  | 'bestGame'
  | 'feeder'
  | 'serialTroll'
  | 'mvpKing'
  | 'winStreak'
  | 'lossStreak'
  | 'penta'
  | 'comeback'
  | 'thrown'
  | 'longest'

export interface RecapMoment {
  kind: RecapKind
  /** the number the moment is about: games, deaths, times, streak length, gold, seconds */
  value: number
  /** the game to open; missing for moments that span the month */
  gameId?: number
  riotId?: string
  me?: boolean
  championId?: number
  kda?: [number, number, number]
  /** a second number: wins on the champion, games the player was in */
  extra?: number
  /** every game the moment is about (a streak, the troll's games …), oldest first; used to find its clips */
  gameIds?: number[]
}

export interface RecapMonth {
  year: number
  /** 1 to 12, in local time */
  month: number
  games: number
}

export interface MonthRecap extends RecapMonth {
  wins: number
  /** every game of the month, oldest first */
  gameIds: number[]
  /** time played, in seconds */
  seconds: number
  moments: RecapMoment[]
}

export const RECAP_RULES = {
  /** deaths in one game that make a feeder */
  feederDeaths: 10,
  /** times someone has to be the troll or the MVP to own the month */
  repeat: 2,
  /** games in a row that make a streak */
  streak: 3,
  /** gold behind (in a win) or ahead (in a loss) that makes a comeback or a throw */
  swing: 3000
} as const

/** Games made up by the admin tool have negative ids and are not part of anybody's month. */
const real = (summaries: GameSummary[]): GameSummary[] => summaries.filter((summary) => summary.gameId >= 0)
const monthOf = (summary: GameSummary): { year: number; month: number } => {
  const date = new Date(summary.createdAt)
  return { year: date.getFullYear(), month: date.getMonth() + 1 }
}

/** The months that have games, newest first. */
export function recapMonths(summaries: GameSummary[]): RecapMonth[] {
  const months = new Map<string, RecapMonth>()
  for (const summary of real(summaries)) {
    const { year, month } = monthOf(summary)
    const key = `${year}-${month}`
    const entry = months.get(key) ?? { year, month, games: 0 }
    entry.games++
    months.set(key, entry)
  }
  return [...months.values()].sort((a, b) => b.year - a.year || b.month - a.month)
}

/** You and your premades: the only players a recap talks about. */
const group = (summary: GameSummary): SummaryPlayer[] => summary.players.filter((player) => player.ally && (player.me || player.premade))
const kdaOf = (player: SummaryPlayer): [number, number, number] => [player.kills, player.deaths, player.assists]

/** Who of the group did something most often (at least RECAP_RULES.repeat times), with the games they were in. */
function mostOften(
  games: GameSummary[],
  kind: 'serialTroll' | 'mvpKing',
  did: (summary: GameSummary) => string | null | undefined
): RecapMoment | null {
  const rows = new Map<string, { count: number; games: number; player: SummaryPlayer; gameIds: number[] }>()
  for (const summary of games) {
    const who = did(summary)
    for (const player of group(summary)) {
      const row = rows.get(player.puuid) ?? { count: 0, games: 0, player, gameIds: [] }
      row.games++
      if (who === player.puuid) {
        row.count++
        row.gameIds.push(summary.gameId)
      }
      // games come oldest first: the newest name and champion stay
      row.player = player
      rows.set(player.puuid, row)
    }
  }
  const top = [...rows.values()].sort((a, b) => b.count - a.count || a.games - b.games || a.player.riotId.localeCompare(b.player.riotId))[0]
  if (!top || top.count < RECAP_RULES.repeat) return null
  return {
    kind,
    value: top.count,
    extra: top.games,
    riotId: top.player.riotId,
    me: top.player.me,
    championId: top.player.championId,
    gameIds: top.gameIds
  }
}

/** The longest run of wins (or losses) and the game that ended it. */
function streak(games: GameSummary[], win: boolean): RecapMoment | null {
  let best: GameSummary[] = []
  let run: GameSummary[] = []
  for (const summary of games) {
    run = summary.win === win ? [...run, summary] : []
    if (run.length > best.length) best = run
  }
  if (best.length < RECAP_RULES.streak) return null
  return {
    kind: win ? 'winStreak' : 'lossStreak',
    value: best.length,
    gameId: best[best.length - 1].gameId,
    gameIds: best.map((summary) => summary.gameId)
  }
}

/** The moments of one month (1 to 12, local time), or null when no game was played in it. */
export function monthRecap(summaries: GameSummary[], year: number, month: number): MonthRecap | null {
  const games = real(summaries)
    .filter((summary) => {
      const at = monthOf(summary)
      return at.year === year && at.month === month
    })
    .sort((a, b) => a.createdAt - b.createdAt)
  if (!games.length) return null
  const moments: RecapMoment[] = []
  const mine = games.flatMap((summary) => {
    const me = summary.players.find((player) => player.me)
    return me ? [{ summary, me }] : []
  })

  // most played: your champion with the most games, more wins first on a tie
  const champions = new Map<number, { games: number; wins: number }>()
  for (const { summary, me } of mine) {
    const row = champions.get(me.championId) ?? { games: 0, wins: 0 }
    row.games++
    if (summary.win) row.wins++
    champions.set(me.championId, row)
  }
  const favourite = [...champions.entries()].sort((a, b) => b[1].games - a[1].games || b[1].wins - a[1].wins)[0]
  if (favourite)
    moments.push({
      kind: 'mostPlayed',
      championId: favourite[0],
      value: favourite[1].games,
      extra: favourite[1].wins,
      gameIds: mine.filter(({ me }) => me.championId === favourite[0]).map(({ summary }) => summary.gameId)
    })

  const best = [...mine].sort((a, b) => b.me.score - a.me.score)[0]
  if (best)
    moments.push({
      kind: 'bestGame',
      value: best.me.score,
      gameId: best.summary.gameId,
      championId: best.me.championId,
      kda: kdaOf(best.me)
    })

  const feeder = games
    .flatMap((summary) => group(summary).map((player) => ({ summary, player })))
    .filter(({ player }) => player.deaths >= RECAP_RULES.feederDeaths)
    .sort((a, b) => b.player.deaths - a.player.deaths || a.player.kills - b.player.kills)[0]
  if (feeder) {
    moments.push({
      kind: 'feeder',
      value: feeder.player.deaths,
      gameId: feeder.summary.gameId,
      riotId: feeder.player.riotId,
      me: feeder.player.me,
      championId: feeder.player.championId,
      kda: kdaOf(feeder.player)
    })
  }

  // the troll as on the leaderboard: lowest impact of the team, only when there is a team
  const troll = mostOften(games, 'serialTroll', (summary) =>
    summary.players.filter((player) => player.ally).length > 1 ? teamBlame(summary)?.puuid : null
  )
  if (troll) moments.push(troll)
  const mvp = mostOften(games, 'mvpKing', (summary) => summary.mvp)
  if (mvp) moments.push(mvp)

  for (const moment of [streak(games, true), streak(games, false)]) if (moment) moments.push(moment)

  // pentakills: all of the group's, shown with the newest one (games saved before 1.2 have no count)
  const pentas = games.flatMap((summary) => group(summary).flatMap((player) => (player.pentas ? [{ summary, player }] : [])))
  const lastPenta = pentas[pentas.length - 1]
  if (lastPenta) {
    moments.push({
      kind: 'penta',
      value: pentas.reduce((sum, { player }) => sum + (player.pentas ?? 0), 0),
      gameId: lastPenta.summary.gameId,
      riotId: lastPenta.player.riotId,
      me: lastPenta.player.me,
      championId: lastPenta.player.championId,
      gameIds: [...new Set(pentas.map(({ summary }) => summary.gameId))]
    })
  }

  // comeback and throw: the widest gold gap that was turned around (games without a curve have none)
  const swing = (win: boolean): { summary: GameSummary; gap: number } | undefined =>
    games
      .filter((summary) => summary.win === win && summary.curve.length)
      .map((summary) => ({ summary, gap: Math.max(...summary.curve.map((point) => (win ? -point.gold : point.gold))) }))
      .filter(({ gap }) => gap >= RECAP_RULES.swing)
      .sort((a, b) => b.gap - a.gap)[0]
  const myChampion = (summary: GameSummary): number | undefined => summary.players.find((player) => player.me)?.championId
  const comeback = swing(true)
  if (comeback)
    moments.push({ kind: 'comeback', value: comeback.gap, gameId: comeback.summary.gameId, championId: myChampion(comeback.summary) })
  const thrown = swing(false)
  if (thrown) moments.push({ kind: 'thrown', value: thrown.gap, gameId: thrown.summary.gameId, championId: myChampion(thrown.summary) })

  const longest = [...games].sort((a, b) => b.duration - a.duration)[0]
  moments.push({ kind: 'longest', value: longest.duration, gameId: longest.gameId, championId: myChampion(longest) })

  return {
    year,
    month,
    games: games.length,
    wins: games.filter((summary) => summary.win).length,
    gameIds: games.map((summary) => summary.gameId),
    seconds: games.reduce((sum, summary) => sum + summary.duration, 0),
    moments
  }
}

const TITLES: Record<RecapKind, string> = {
  mostPlayed: 'Most played',
  bestGame: 'Your best game',
  feeder: 'Feeder of the month',
  serialTroll: 'Serial troll',
  mvpKing: 'MVP of the month',
  winStreak: 'Hot streak',
  lossStreak: 'Cold streak',
  penta: 'Pentakill',
  comeback: 'Biggest comeback',
  thrown: 'Biggest throw',
  longest: 'Longest game'
}
export const recapTitle = (kind: RecapKind): string => TITLES[kind]

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
const gold = (value: number): string => `${(value / 1000).toFixed(1)}k`
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** One line under a moment's title. `champName` turns a champion id into its name. */
export function recapLine(moment: RecapMoment, champName: (championId: number) => string): string {
  const who = moment.me ? 'You' : (moment.riotId ?? '').split('#')[0] || 'Someone'
  const was = moment.me ? 'were' : 'was'
  const champion = moment.championId !== undefined ? champName(moment.championId) : ''
  const on = champion ? ` on ${champion}` : ''
  const kda = moment.kda ? moment.kda.join('/') : ''
  switch (moment.kind) {
    case 'mostPlayed':
      return `${champion} – ${plural(moment.value, 'game')}, ${plural(moment.extra ?? 0, 'win')}`
    case 'bestGame':
      return `${kda}${on}, impact ${moment.value}`
    case 'feeder':
      return `${who} went ${kda}${on}`
    case 'serialTroll':
      return `${who} ${was} the troll ${moment.value}× in ${plural(moment.extra ?? 0, 'game')}`
    case 'mvpKing':
      return `${who} ${was} MVP ${moment.value}× in ${plural(moment.extra ?? 0, 'game')}`
    case 'winStreak':
      return `${moment.value} wins in a row`
    case 'lossStreak':
      return `${moment.value} losses in a row`
    case 'penta':
      return moment.value === 1 ? `${who}${on}` : `${moment.value} of them – the last one by ${moment.me ? 'you' : who}${on}`
    case 'comeback':
      return `Won from ${gold(moment.value)} gold behind`
    case 'thrown':
      return `Lost a ${gold(moment.value)} gold lead`
    case 'longest':
      return `${clock(moment.value)}${on}`
  }
}

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' })
export const monthName = (year: number, month: number): string => MONTH.format(new Date(year, month - 1, 1))

export interface RecapView {
  /** the months that have games, newest first */
  months: RecapMonth[]
  /** the asked month, or the newest one with games when none (or one without games) was asked for */
  recap: MonthRecap | null
}

/** What the recap page shows: every month to page through and the moments of one of them. */
export function recapView(summaries: GameSummary[], year?: number, month?: number): RecapView {
  const months = recapMonths(summaries)
  const asked = months.find((entry) => entry.year === year && entry.month === month) ?? months[0]
  return { months, recap: asked ? monthRecap(summaries, asked.year, asked.month) : null }
}
