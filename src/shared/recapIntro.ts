/**
 * The film in front of the month recap: a flight towards a huge black hole, the fall through its
 * horizon into the dark, and the tesseract that opens behind it, where the moments of the month
 * are clicked through. This file has the film's timeline and the rule for when it plays on its
 * own; components/recapIntroGl.ts draws it.
 */
import type { RecapMonth } from './recap'

/** Length of the film in seconds; after it the tesseract stays and the moments are shown. */
export const INTRO_S = 13.5
/** The slow approach ends here and the fall through the horizon begins. */
export const INTRO_FALL_S = 9
/** From here the screen is black: we are inside. */
export const INTRO_DARK_S = 10.6
/** The tesseract starts to show. */
export const INTRO_TESSERACT_S = 11.2

/** Distance from the hole at the start, in horizon radii (the horizon is at 1). */
const START_RADIUS = 40
/** Distance where the approach hands over to the fall: the hole fills most of the picture, the disk is still in sight. */
const FALL_RADIUS = 3.6
/** Where the fall ends, just inside the horizon. */
const END_RADIUS = 0.9

export interface IntroFrame {
  /** distance of the camera from the hole, in horizon radii */
  radius: number
  /** angle of the camera above the disk, in radians */
  elevation: number
  /** angle of the camera around the hole, in radians */
  azimuth: number
  /** how far the hole sits to the side of the picture's centre (1 at the start, 0 when we fall) */
  offset: number
  /** 0 to 1: fade from black at the very start */
  fadeIn: number
  /** 0 to 1: the dark closing in as we cross the horizon */
  dark: number
  /** 0 to 1: camera shake */
  shake: number
  /** 0 to 1: how much of the tesseract is there */
  tesseract: number
  /** speed through the tesseract, 1 is the calm drift it ends in */
  rush: number
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** What the film shows at second `seconds` (held at its first and last frame outside 0 to INTRO_S). */
export function introFrame(seconds: number): IntroFrame {
  const t = Number.isFinite(seconds) ? Math.min(INTRO_S, Math.max(0, seconds)) : 0
  // The approach shrinks the distance by the same factor every second, so the hole grows steadily
  // in the picture instead of sitting small for most of the film and jumping at the end.
  const approach = START_RADIUS * Math.pow(FALL_RADIUS / START_RADIUS, clamp01(t / INTRO_FALL_S))
  const fall = smoothstep(INTRO_FALL_S, INTRO_DARK_S, t)
  // inside the fall the pull takes over: quadratic, so it keeps getting faster
  const radius = t <= INTRO_FALL_S ? approach : FALL_RADIUS - (FALL_RADIUS - END_RADIUS) * fall * fall
  const near = smoothstep(0, INTRO_FALL_S, t)
  return {
    radius,
    elevation: 0.2 - 0.13 * near,
    azimuth: 0.55 * near,
    offset: 1 - smoothstep(2, INTRO_FALL_S, t),
    fadeIn: smoothstep(0, 1.4, t),
    dark: smoothstep(INTRO_FALL_S + 0.4, INTRO_DARK_S, t),
    shake: smoothstep(INTRO_FALL_S - 3, INTRO_DARK_S - 0.6, t) * (1 - smoothstep(INTRO_DARK_S, INTRO_TESSERACT_S, t)),
    tesseract: smoothstep(INTRO_TESSERACT_S, INTRO_S - 0.8, t),
    rush: 1 + 13 * (1 - smoothstep(INTRO_TESSERACT_S, INTRO_S, t))
  }
}

/** A month as text that sorts like the months themselves: "2026-09". */
export const recapKey = (year: number, month: number): string => `${year}-${String(month).padStart(2, '0')}`

export function parseRecapKey(key: string | null | undefined): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(key ?? '')
  if (!match) return null
  const month = Number(match[2])
  return month >= 1 && month <= 12 ? { year: Number(match[1]), month } : null
}

/**
 * The month whose film plays on its own at the start of the app: the calendar month that just
 * ended, when it has games and its film (or a newer one) has not been played yet. `seen` is the key
 * of the last month that was played.
 */
export function introMonthToPlay(months: RecapMonth[], seen: string | null, now: number): RecapMonth | null {
  const today = new Date(now)
  const ended = new Date(today.getFullYear(), today.getMonth() - 1, 1)
  const year = ended.getFullYear()
  const month = ended.getMonth() + 1
  if (parseRecapKey(seen) && (seen as string) >= recapKey(year, month)) return null
  return months.find((entry) => entry.year === year && entry.month === month && entry.games > 0) ?? null
}
