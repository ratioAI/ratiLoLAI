import { describe, expect, it } from 'vitest'
import type { Clip } from '../src/shared/types'
import type { MonthRecap, RecapMoment } from '../src/shared/recap'
import { clipForMoment, momentFigure, momentGames, monthReceipt, monthTitle, storyClips, winsQuiz } from '../src/shared/wrapped'

let nextId = 1
function clip(gameId: number | null, patch: Partial<Clip> = {}): Clip {
  const id = nextId++
  return {
    id,
    gameId,
    recordingId: 1,
    createdAt: 1_000 + id,
    startMs: 0,
    endMs: 10_000,
    durationMs: 10_000,
    kind: 'manual',
    title: '',
    favorite: false,
    bytes: 1,
    url: `rcclip://clip/${id}`,
    thumbUrl: null,
    game: null,
    ...patch
  }
}
const scored = (score: number): Clip['highlight'] => ({ score, tier: score >= 80 ? 'S' : 'B', label: '' })

function recap(moments: RecapMoment[], patch: Partial<MonthRecap> = {}): MonthRecap {
  return {
    year: 2026,
    month: 11,
    games: 10,
    wins: 5,
    seconds: 18_000,
    gameIds: [1, 2, 3, 4, 5],
    results: [true, false, true, false, true],
    totals: { kills: 50, deaths: 40, assists: 70, damage: 180_000, gold: 95_000, pentas: 0, champions: 3, longest: 2400 },
    moments,
    ...patch
  }
}

describe('momentGames', () => {
  it('puts the moment’s own game first and drops repeats', () => {
    expect(momentGames({ kind: 'winStreak', value: 3, gameId: 3, gameIds: [1, 2, 3] })).toEqual([3, 1, 2])
    expect(momentGames({ kind: 'mostPlayed', value: 4 })).toEqual([])
  })
})

describe('clipForMoment', () => {
  it('prefers the fitting kind over a higher score', () => {
    const death = clip(1, { kind: 'auto:death', highlight: scored(20) })
    const penta = clip(1, { kind: 'auto:penta', highlight: scored(95) })
    expect(clipForMoment({ kind: 'feeder', value: 12, gameId: 1 }, [penta, death])?.id).toBe(death.id)
    expect(clipForMoment({ kind: 'penta', value: 1, gameId: 1 }, [death, penta])?.id).toBe(penta.id)
  })

  it('takes the best clip of the moment’s games and never one of another game', () => {
    const other = clip(9, { highlight: scored(99) })
    const low = clip(2, { highlight: scored(30) })
    const high = clip(3, { highlight: scored(70) })
    expect(clipForMoment({ kind: 'mostPlayed', value: 2, gameIds: [2, 3] }, [other, low, high])?.id).toBe(high.id)
    expect(clipForMoment({ kind: 'mostPlayed', value: 1, gameIds: [7] }, [other])).toBeNull()
  })

  it('prefers a clip not shown yet, but plays a shown one again rather than none', () => {
    const a = clip(1, { highlight: scored(90) })
    const b = clip(1, { highlight: scored(40) })
    expect(clipForMoment({ kind: 'bestGame', value: 80, gameId: 1 }, [a, b], new Set([a.id]))?.id).toBe(b.id)
    expect(clipForMoment({ kind: 'bestGame', value: 80, gameId: 1 }, [a], new Set([a.id]))?.id).toBe(a.id)
  })

  it('ignores exports', () => {
    expect(clipForMoment({ kind: 'bestGame', value: 80, gameId: 1 }, [clip(1, { kind: 'export' })])).toBeNull()
  })
})

describe('storyClips', () => {
  it('opens with the best clip of the month and gives the moments other clips where it can', () => {
    const best = clip(1, { highlight: scored(95) })
    const second = clip(1, { highlight: scored(60) })
    const notThisMonth = clip(42, { highlight: scored(100) })
    const story = storyClips(recap([{ kind: 'bestGame', value: 80, gameId: 1 }]), [notThisMonth, second, best])
    expect(story.opener?.id).toBe(best.id)
    expect(story.moments.map((entry) => entry?.id)).toEqual([second.id])
    expect(story.best.map((entry) => entry.id)).toEqual([best.id, second.id])
  })

  it('has no clips at all for a month without recordings', () => {
    const story = storyClips(recap([{ kind: 'longest', value: 2400, gameId: 1 }]), [])
    expect(story).toEqual({ opener: null, moments: [null], title: null, best: [] })
  })
})

describe('monthTitle', () => {
  it('rests on the strongest thing you did yourself', () => {
    expect(
      monthTitle(
        recap([
          { kind: 'penta', value: 1, me: true },
          { kind: 'comeback', value: 4000 }
        ])
      ).title
    ).toBe('The Pentakill Hunter')
    // a premade's pentakill is not yours
    expect(
      monthTitle(
        recap([
          { kind: 'penta', value: 1, me: false },
          { kind: 'comeback', value: 4000 }
        ])
      ).from
    ).toBe('comeback')
  })

  it('falls back on how much and how well you played', () => {
    expect(monthTitle(recap([], { games: 10, wins: 7 })).title).toBe('The Closer')
    expect(monthTitle(recap([], { games: 40, wins: 20 })).title).toBe('The Grinder')
    expect(monthTitle(recap([], { games: 2, wins: 1 })).title).toBe('The Regular')
  })
})

describe('winsQuiz', () => {
  it('offers the right answer and two others within the month', () => {
    const quiz = winsQuiz(recap([], { games: 20, wins: 12 }))!
    expect(quiz.options).toContain(12)
    expect(quiz.options).toHaveLength(3)
    expect(new Set(quiz.options).size).toBe(3)
    expect(quiz.options.every((n) => n >= 0 && n <= 20)).toBe(true)
    expect(quiz.options).toEqual([...quiz.options].sort((a, b) => a - b))
  })

  it('works at the edges and skips tiny months', () => {
    expect(winsQuiz(recap([], { games: 3, wins: 0 }))!.options).toEqual([0, 1, 2])
    expect(winsQuiz(recap([], { games: 3, wins: 3 }))!.options).toEqual([1, 2, 3])
    expect(winsQuiz(recap([], { games: 2, wins: 1 }))).toBeNull()
  })
})

describe('monthReceipt', () => {
  it('adds the month up, with the title as the total and the games as a barcode', () => {
    const receipt = monthReceipt(recap([{ kind: 'mvpKing', value: 3, me: true }]))
    const row = (label: string) => receipt.rows.find((entry) => entry.label === label)?.value
    expect(row('Won / lost')).toBe('5 / 5')
    expect(row('Time played')).toBe('5 h 0 min')
    expect(row('KDA')).toBe('3.00')
    expect(row('Damage dealt')).toBe('180k')
    expect(row('Longest game')).toBe('40:00')
    expect(row('Pentakills')).toBeUndefined()
    expect(receipt.total).toBe('The Carry')
    expect(receipt.barcode).toEqual([true, false, true, false, true])
  })
})

describe('momentFigure', () => {
  it('writes the nemesis as your record against it', () => {
    expect(momentFigure({ kind: 'nemesis', value: 4, extra: 5, championId: 4 })).toBe('1–4')
  })
})
