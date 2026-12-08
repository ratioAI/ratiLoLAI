import { describe, expect, it } from 'vitest'
import type { GameSummary, SummaryPlayer } from '@shared/summary'
import { monthName, monthRecap, recapLine, recapMonths, recapTitle, recapView, RECAP_RULES, type RecapKind } from '@shared/recap'

function player(over: Partial<SummaryPlayer> = {}): SummaryPlayer {
  return {
    puuid: 'me',
    riotId: 'Alex#EUW',
    championId: 1,
    ally: true,
    me: false,
    premade: false,
    kills: 5,
    deaths: 5,
    assists: 5,
    damage: 10000,
    tanked: 10000,
    support: 0,
    gold: 10000,
    level: 18,
    items: [],
    augments: [],
    score: 50,
    ...over
  }
}

let nextId = 1
interface GameOver extends Partial<Omit<GameSummary, 'players'>> {
  /** day of November 2026 (local time) */
  day?: number
  month?: number
  me?: Partial<SummaryPlayer>
  mate?: Partial<SummaryPlayer>
  stranger?: Partial<SummaryPlayer>
}
function game({ day = 1, month = 10, me, mate, stranger, ...over }: GameOver = {}): GameSummary {
  const id = nextId++
  return {
    gameId: id,
    createdAt: new Date(2026, month, day, 20, 0, id).getTime(),
    duration: 900,
    queueId: 2400,
    mode: 'KIWI',
    win: true,
    players: [
      player({ me: true, ...me }),
      player({ puuid: 'mate', riotId: 'Bene#EUW', premade: true, championId: 2, score: 55, ...mate }),
      // a stranger is at the bottom by default, so nobody of the group is the troll unless a test says so
      player({ puuid: 'stranger', riotId: 'Rando#EUW', championId: 3, score: 30, ...stranger }),
      player({ puuid: 'enemy', riotId: 'Foe#EUW', championId: 4, ally: false })
    ],
    curve: [],
    curveSource: 'none',
    kills: [],
    mvp: null,
    blame: null,
    highlights: [],
    ...over
  }
}
const kinds = (games: GameSummary[]): RecapKind[] => monthRecap(games, 2026, 11)?.moments.map((moment) => moment.kind) ?? []
const moment = (games: GameSummary[], kind: RecapKind) => monthRecap(games, 2026, 11)?.moments.find((m) => m.kind === kind)
const champName = (id: number): string => ({ 1: 'Annie', 2: 'Olaf', 3: 'Galio', 4: 'Twisted Fate' })[id] ?? `#${id}`

describe('recapMonths', () => {
  it('groups games by local month, newest first, without the admin test games', () => {
    const games = [
      game({ day: 30 }),
      game({ day: 1 }),
      game({ month: 9, day: 31 }),
      game({ month: 11, day: 1 }),
      { ...game({ month: 8 }), gameId: -5 }
    ]
    expect(recapMonths(games)).toEqual([
      { year: 2026, month: 12, games: 1 },
      { year: 2026, month: 11, games: 2 },
      { year: 2026, month: 10, games: 1 }
    ])
  })
})

describe('monthRecap', () => {
  it('is null for a month without games', () => {
    expect(monthRecap([], 2026, 11)).toBeNull()
    expect(monthRecap([game({ month: 9 })], 2026, 11)).toBeNull()
    expect(monthRecap([{ ...game(), gameId: -1 }], 2026, 11)).toBeNull()
  })

  it('counts games, wins and time played', () => {
    const recap = monthRecap([game({ duration: 600 }), game({ win: false, duration: 1200 }), game({ month: 9 })], 2026, 11)
    expect(recap).toMatchObject({ year: 2026, month: 11, games: 2, wins: 1, seconds: 1800 })
  })

  it('always has most played, your best game and the longest game', () => {
    const games = [
      game({ me: { championId: 7, score: 40 } }),
      game({ me: { championId: 9, score: 91, kills: 20, deaths: 2, assists: 11 }, duration: 1500 }),
      game({ me: { championId: 7, score: 70 }, win: false })
    ]
    expect(kinds(games)).toEqual(['mostPlayed', 'bestGame', 'longest'])
    expect(moment(games, 'mostPlayed')).toMatchObject({ championId: 7, value: 2, extra: 1 })
    expect(moment(games, 'bestGame')).toMatchObject({ championId: 9, value: 91, kda: [20, 2, 11], gameId: games[1].gameId })
    expect(moment(games, 'longest')).toMatchObject({ value: 1500, gameId: games[1].gameId })
  })

  it('feeder: you or a premade with 10+ deaths, never a stranger', () => {
    expect(RECAP_RULES.feederDeaths).toBe(10)
    expect(kinds([game({ mate: { deaths: 9 }, stranger: { deaths: 20 } })])).not.toContain('feeder')
    const games = [game({ mate: { kills: 0, deaths: 10, assists: 4 } }), game({ me: { kills: 3, deaths: 10 } })]
    // same deaths: fewer kills is the worse game
    expect(moment(games, 'feeder')).toMatchObject({
      riotId: 'Bene#EUW',
      me: false,
      value: 10,
      kda: [0, 10, 4],
      championId: 2,
      gameId: games[0].gameId
    })
  })

  it('serial troll and MVP of the month need two games', () => {
    // lowest score of the team is the troll: the premade here
    const troll = (): GameSummary => game({ mate: { score: 10 } })
    expect(kinds([troll()])).not.toContain('serialTroll')
    expect(moment([troll(), troll(), game()], 'serialTroll')).toMatchObject({ riotId: 'Bene#EUW', value: 2, extra: 3 })
    // a stranger at the bottom is nobody's serial troll
    expect(kinds([game({ stranger: { score: 1 } }), game({ stranger: { score: 1 } })])).not.toContain('serialTroll')

    expect(kinds([game({ mvp: 'me' })])).not.toContain('mvpKing')
    expect(moment([game({ mvp: 'me' }), game({ mvp: 'me' }), game({ mvp: 'stranger' })], 'mvpKing')).toMatchObject({
      me: true,
      value: 2,
      extra: 3
    })
  })

  it('streaks of three or more, in the order the games were played', () => {
    const win = (day: number): GameSummary => game({ day })
    const loss = (day: number): GameSummary => game({ day, win: false })
    expect(kinds([win(1), win(2), loss(3), loss(4)])).not.toContain('winStreak')
    // passed in newest first, like the database hands them out
    const games = [loss(9), loss(8), loss(7), win(6), win(5), win(4), win(3), loss(2)]
    expect(moment(games, 'winStreak')).toMatchObject({ value: 4, gameId: games[3].gameId })
    expect(moment(games, 'lossStreak')).toMatchObject({ value: 3, gameId: games[0].gameId })
  })

  it('pentakills of you and your premades; old games without the field have none', () => {
    expect(kinds([game()])).not.toContain('penta')
    expect(kinds([game({ stranger: { pentas: 2 } })])).not.toContain('penta')
    const games = [game({ day: 2, me: { pentas: 1 } }), game({ day: 5, mate: { pentas: 2 } })]
    expect(moment(games, 'penta')).toMatchObject({ value: 3, riotId: 'Bene#EUW', championId: 2, gameId: games[1].gameId })
  })

  it('comeback and throw from the gold curve, 3000 gold or more', () => {
    const curve = (...gold: number[]) => gold.map((value, i) => ({ t: i * 60, gold: value, kills: 0 }))
    expect(kinds([game({ curve: curve(0, -2999, 500) }), game({ win: false, curve: curve(0, 2999, -500) })])).toEqual([
      'mostPlayed',
      'bestGame',
      'longest'
    ])
    // a lead you kept or a deficit you lost with is neither
    expect(kinds([game({ curve: curve(0, 5000) }), game({ win: false, curve: curve(0, -5000) })])).toEqual([
      'mostPlayed',
      'bestGame',
      'longest'
    ])
    const games = [
      game({ curve: curve(0, -3000, 800) }),
      game({ curve: curve(0, -4200, 100) }),
      game({ win: false, curve: curve(0, 3600, -900) })
    ]
    expect(moment(games, 'comeback')).toMatchObject({ value: 4200, gameId: games[1].gameId })
    expect(moment(games, 'thrown')).toMatchObject({ value: 3600, gameId: games[2].gameId })
  })

  it('keeps the order of the kinds', () => {
    const curve = [{ t: 0, gold: -5000, kills: 0 }]
    const games = [
      game({ day: 1, mvp: 'me', me: { pentas: 1 }, mate: { deaths: 12, score: 5 }, curve }),
      game({ day: 2, mvp: 'me', mate: { score: 5 } }),
      game({ day: 3 }),
      game({ day: 4, win: false, curve: [{ t: 0, gold: 4000, kills: 0 }] }),
      game({ day: 5, win: false }),
      game({ day: 6, win: false })
    ]
    expect(kinds(games)).toEqual([
      'mostPlayed',
      'bestGame',
      'feeder',
      'serialTroll',
      'mvpKing',
      'winStreak',
      'lossStreak',
      'penta',
      'comeback',
      'thrown',
      'longest'
    ])
  })
})

describe('nemesis and totals', () => {
  it('names the enemy champion that beat you more often than not', () => {
    const games = [game({ win: false }), game({ win: true }), game({ win: false }), game({ win: false })]
    expect(moment(games, 'nemesis')).toMatchObject({ championId: 4, value: 3, extra: 4, gameId: games[3].gameId })
    expect(recapLine(moment(games, 'nemesis')!, champName)).toBe('Twisted Fate beat you 3 times in 4 games')
  })

  it('has no nemesis when you won at least half of the games against it', () => {
    expect(kinds([game({ win: false }), game({ win: true }), game({ win: false }), game({ win: true })])).not.toContain('nemesis')
  })

  it('adds up your own numbers of the month', () => {
    const recap = monthRecap(
      [game({ me: { kills: 10, pentas: 1 } }), game({ win: false, duration: 1800, me: { championId: 7 } })],
      2026,
      11
    )!
    expect(recap.results).toEqual([true, false])
    expect(recap.totals).toEqual({ kills: 15, deaths: 10, assists: 10, damage: 20000, gold: 20000, pentas: 1, champions: 2, longest: 1800 })
  })
})

describe('recapView', () => {
  it('opens the newest month unless another one with games is asked for', () => {
    const games = [game({ month: 9 }), game({ month: 10 }), game({ month: 10 })]
    expect(recapView(games).recap).toMatchObject({ month: 11, games: 2 })
    expect(recapView(games, 2026, 10).recap).toMatchObject({ month: 10, games: 1 })
    // a month without games (or nonsense from the page) falls back to the newest
    expect(recapView(games, 2026, 3).recap).toMatchObject({ month: 11 })
    expect(recapView(games, Number.NaN, 99).recap).toMatchObject({ month: 11 })
    expect(recapView(games).months).toHaveLength(2)
    expect(recapView([])).toEqual({ months: [], recap: null })
  })
})

describe('texts', () => {
  it('writes one line per moment', () => {
    const games = [game({ mate: { kills: 0, deaths: 10, assists: 4 }, me: { deaths: 11, kills: 1, assists: 2 }, duration: 1325 })]
    expect(recapLine(moment(games, 'feeder')!, champName)).toBe('You went 1/11/2 on Annie')
    expect(recapLine(moment([game({ mate: { kills: 0, deaths: 10, assists: 4 } })], 'feeder')!, champName)).toBe('Bene went 0/10/4 on Olaf')
    expect(recapLine(moment(games, 'longest')!, champName)).toBe('22:05 on Annie')
    expect(recapLine(moment(games, 'mostPlayed')!, champName)).toBe('Annie – 1 game, 1 win')
    expect(recapLine({ kind: 'comeback', value: 4200, gameId: 1, championId: 1 }, champName)).toBe('Won from 4.2k gold behind')
    expect(recapLine({ kind: 'serialTroll', value: 3, extra: 8, riotId: 'Bene#EUW', me: false }, champName)).toBe(
      'Bene was the troll 3× in 8 games'
    )
    expect(recapLine({ kind: 'mvpKing', value: 3, extra: 8, riotId: 'Alex#EUW', me: true }, champName)).toBe('You were MVP 3× in 8 games')
    expect(recapTitle('feeder')).toBe('Feeder of the month')
  })

  it('names a month', () => {
    expect(monthName(2026, 11)).toBe('November 2026')
  })
})
