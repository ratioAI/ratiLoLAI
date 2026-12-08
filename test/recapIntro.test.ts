import { describe, expect, it } from 'vitest'
import {
  INTRO_DARK_S,
  INTRO_FALL_S,
  INTRO_S,
  INTRO_TESSERACT_S,
  introFrame,
  introMonthToPlay,
  parseRecapKey,
  recapKey
} from '@shared/recapIntro'

describe('introFrame', () => {
  it('starts far away, faded out, and keeps closing in until the horizon', () => {
    const start = introFrame(0)
    expect(start.radius).toBeCloseTo(40, 5)
    expect(start.fadeIn).toBe(0)
    expect(start.dark).toBe(0)
    expect(start.tesseract).toBe(0)
    let last = start.radius
    for (let t = 0.25; t <= INTRO_DARK_S; t += 0.25) {
      const { radius } = introFrame(t)
      expect(radius).toBeLessThan(last)
      last = radius
    }
    // the horizon is at radius 1: we are outside it until the fall, inside when the screen is black
    expect(introFrame(INTRO_FALL_S).radius).toBeGreaterThan(1.5)
    expect(introFrame(INTRO_DARK_S).radius).toBeLessThan(1)
  })

  it('goes black before the tesseract shows, and the tesseract is fully there at the end', () => {
    expect(introFrame(INTRO_DARK_S).dark).toBe(1)
    expect(introFrame(INTRO_TESSERACT_S).tesseract).toBe(0)
    expect(introFrame(INTRO_TESSERACT_S).dark).toBe(1)
    const end = introFrame(INTRO_S)
    expect(end.tesseract).toBe(1)
    expect(end.rush).toBeCloseTo(1, 5)
    // the rush into the tesseract only slows down
    expect(introFrame(INTRO_TESSERACT_S + 0.5).rush).toBeGreaterThan(introFrame(INTRO_S - 0.5).rush)
  })

  it('stays put for times outside the film', () => {
    expect(introFrame(-3)).toEqual(introFrame(0))
    expect(introFrame(INTRO_S + 60)).toEqual(introFrame(INTRO_S))
    expect(introFrame(Number.NaN)).toEqual(introFrame(0))
  })

  it('has only finite numbers at every moment', () => {
    for (let t = 0; t <= INTRO_S; t += 0.1) for (const value of Object.values(introFrame(t))) expect(Number.isFinite(value)).toBe(true)
  })
})

describe('introMonthToPlay', () => {
  const months = [
    { year: 2026, month: 11, games: 4 },
    { year: 2026, month: 10, games: 9 },
    { year: 2026, month: 8, games: 2 }
  ]
  const on = (year: number, month: number, day: number): number => new Date(year, month - 1, day, 12).getTime()

  it('plays the month that just ended, once', () => {
    expect(introMonthToPlay(months, null, on(2026, 11, 3))).toEqual(months[1])
    expect(introMonthToPlay(months, '2026-09', on(2026, 11, 3))).toEqual(months[1])
    expect(introMonthToPlay(months, '2026-10', on(2026, 11, 3))).toBeNull()
    // a newer key (clock set back) does not replay either
    expect(introMonthToPlay(months, '2026-11', on(2026, 11, 3))).toBeNull()
  })

  it('needs games in that month', () => {
    // September had none
    expect(introMonthToPlay(months, null, on(2026, 10, 1))).toBeNull()
    expect(introMonthToPlay([], null, on(2026, 11, 3))).toBeNull()
  })

  it('knows that December comes before January', () => {
    const december = [{ year: 2026, month: 12, games: 1 }]
    expect(introMonthToPlay(december, '2026-11', on(2027, 1, 2))).toEqual(december[0])
  })

  it('ignores a damaged marker', () => {
    expect(introMonthToPlay(months, 'yes', on(2026, 11, 3))).toEqual(months[1])
  })
})

describe('recapKey', () => {
  it('sorts as text and reads back', () => {
    expect(recapKey(2026, 9)).toBe('2026-09')
    expect(recapKey(2026, 9) < recapKey(2026, 10)).toBe(true)
    expect(parseRecapKey('2026-09')).toEqual({ year: 2026, month: 9 })
    expect(parseRecapKey('2026-13')).toBeNull()
    expect(parseRecapKey('nope')).toBeNull()
    expect(parseRecapKey(null)).toBeNull()
  })
})
