import { describe, expect, it } from 'vitest'
import {
  jumpCut,
  cutSeconds,
  ffmpegLoudnessArgs,
  loudnessBaseline,
  monthOf,
  monthRange,
  parseFeed,
  parseLoudness,
  pickHighlights,
  reelSeconds,
  scoreHighlight,
  REEL_GAME,
  REEL_MONTH,
  type AudioStats,
  type HighlightCandidate,
  type HighlightScore,
  type RecordingFeed,
  type ReelClip
} from '../src/shared/highlights'
import type { FeedEvent } from '../src/shared/recorder'

/** You (ORDER) against five enemies; the feed names players by Riot ID. */
const TEAMS: RecordingFeed['teams'] = {
  'Me#EUW': 'ORDER',
  'Ally#EUW': 'ORDER',
  'Ally2#EUW': 'ORDER',
  'E1#EUW': 'CHAOS',
  'E2#EUW': 'CHAOS',
  'E3#EUW': 'CHAOS',
  'E4#EUW': 'CHAOS',
  'E5#EUW': 'CHAOS'
}

let nextId = 1
const kill = (t: number, killer: string, victim: string, assisters: string[] = []): FeedEvent => ({
  EventID: nextId++,
  EventName: 'ChampionKill',
  EventTime: t,
  KillerName: killer,
  VictimName: victim,
  Assisters: assisters
})
const multi = (t: number, streak: number): FeedEvent => ({
  EventID: nextId++,
  EventName: 'Multikill',
  EventTime: t,
  KillerName: 'Me',
  KillStreak: streak
})

const feed = (events: FeedEvent[], health: [number, number][] = []): RecordingFeed => ({
  me: 'Me#EUW',
  myTeam: 'ORDER',
  teams: TEAMS,
  events,
  health
})

/** A 30 s clip that starts at game second 600. */
function candidate(patch: Partial<HighlightCandidate> = {}): HighlightCandidate {
  return {
    clipId: 1,
    kind: 'manual',
    durationMs: 30_000,
    favorite: false,
    shared: false,
    gameStart: 600,
    feed: null,
    game: null,
    audio: null,
    baseline: null,
    ...patch
  }
}

const audio = (envelope: number[]): AudioStats =>
  parseLoudness(envelope.map((value) => `lavfi.astats.Overall.RMS_level=${value}`).join('\n'))!

describe('sound', () => {
  it('reads one level per second from FFmpeg, silence included', () => {
    const output = [
      '[Parsed_ametadata_3 @ 0000] frame:0    pts:0       pts_time:0',
      '[Parsed_ametadata_3 @ 0000] lavfi.astats.Overall.RMS_level=-inf',
      '[Parsed_ametadata_3 @ 0000] frame:1    pts:48000   pts_time:1',
      '[Parsed_ametadata_3 @ 0000] lavfi.astats.Overall.RMS_level=-24.51',
      '[Parsed_ametadata_3 @ 0000] lavfi.astats.Overall.RMS_level=-12.2',
      '[Parsed_ametadata_3 @ 0000] lavfi.astats.Overall.RMS_level=-26'
    ].join('\n')
    expect(parseLoudness(output)).toEqual({ envelope: [-90, -24.5, -12.2, -26], median: -24.5, peak: -12.2, peakAt: 2.5 })
    expect(parseLoudness('no audio stream')).toBeNull()
  })

  it('measures the sound only, one-second frames', () => {
    const args = ffmpegLoudnessArgs('C:/clips/a.mp4')
    expect(args).toEqual(expect.arrayContaining(['-vn', '-i', 'C:/clips/a.mp4']))
    expect(args.join(' ')).toContain('asetnsamples=n=48000')
    expect(args.join(' ')).toContain('astats=metadata=1:reset=1')
  })

  it('takes the typical level of a game from the medians of its clips, ignoring silent ones', () => {
    expect(loudnessBaseline([audio([-30, -30, -30]), audio([-20, -20, -20]), audio([-25, -25]), audio([-90, -90]), null])).toBe(-25)
    expect(loudnessBaseline([null])).toBeNull()
  })
})

describe('scoring a clip', () => {
  it('a pentakill is S tier, named, and its climax is the fifth kill', () => {
    const events = [
      kill(608, 'Me', 'E1#EUW'),
      kill(611, 'Me', 'E2#EUW', ['Ally#EUW']),
      kill(614, 'Me', 'E3#EUW'),
      multi(614, 3),
      kill(618, 'Me', 'E4#EUW'),
      multi(618, 4),
      kill(622, 'Me', 'E5#EUW'),
      multi(622, 5),
      { EventID: nextId++, EventName: 'Ace', EventTime: 622, Acer: 'Me', AcingTeam: 'ORDER' }
    ]
    const score = scoreHighlight(candidate({ kind: 'auto:penta', feed: feed(events) }))
    expect(score.label).toBe('Pentakill')
    expect(score.tier).toBe('S')
    expect(score.score).toBeGreaterThanOrEqual(85)
    expect(score.peak).toBe(22)
    // from 6 s before the first kill to 2.5 s (+1 for the ace) after the last
    expect(score.core).toEqual({ in: 2, out: 25.5 })
    expect(score.reasons[0]).toBe('5 kills')
    // for the cutter: when the kills fell, the mood, and the jump cut within an S clip's 15 seconds
    expect(score.moments.kills).toEqual([8, 11, 14, 18, 22])
    expect(score.mood).toBe('penta')
    expect(score.cuts[score.cuts.length - 1].out).toBe(24.5)
    expect(cutSeconds(score)).toBeLessThanOrEqual(15)
  })

  it('a jump cut keeps the seconds around each kill and drops the dead time between them', () => {
    const core = { in: 0, out: 30 }
    // two kills far apart: two stretches; the first with its lead, the last with the reaction
    expect(jumpCut({ duration: 30, beats: [8, 20], core, peak: 20, budget: 15 })).toEqual([
      { in: 3.6, out: 9.1 },
      { in: 17.6, out: 22.5 }
    ])
    // kills close together are one stretch: a cut that removes a second only stutters
    expect(jumpCut({ duration: 30, beats: [8, 10, 12.5], core, peak: 12.5, budget: 15 })).toEqual([{ in: 3.6, out: 15 }])
    // too long for the budget: the lead goes first, then the earliest kills
    expect(jumpCut({ duration: 30, beats: [5, 12, 19, 26], core, peak: 26, budget: 9 })).toEqual([
      { in: 16.6, out: 20.1 },
      { in: 23.6, out: 28.5 }
    ])
    // friends still shouting after the last kill: the reaction stays in
    const loud: AudioStats = { envelope: Array.from({ length: 30 }, (_, i) => (i >= 20 && i <= 24 ? -10 : -32)), median: -32, peak: -10, peakAt: 22.5 }
    expect(jumpCut({ duration: 30, beats: [20], core, peak: 20, budget: 15, audio: loud })[0].out).toBe(25)
    // no known kills: one short stretch that ends soon after the moment
    expect(jumpCut({ duration: 30, beats: [], core: { in: 3, out: 28 }, peak: 25, budget: 15 })).toEqual([{ in: 19.24, out: 27.24 }])
    expect(jumpCut({ duration: 30, beats: [], core: { in: 15, out: 30 }, peak: null, budget: 6 })).toEqual([{ in: 24, out: 30 }])
  })

  it('a death that was nothing but a death is a fail: the walk into it and the moment', () => {
    const score = scoreHighlight(candidate({ kind: 'auto:death', feed: feed([kill(615, 'E1#EUW', 'Me#EUW')]) }))
    expect(score.mood).toBe('fail')
    expect(score.cuts).toEqual([{ in: 11.4, out: 15.25 }])
    // a kill and then your own death right after it is a trade
    const traded = scoreHighlight(candidate({ feed: feed([kill(612, 'Me', 'E1#EUW'), kill(614, 'E2#EUW', 'Me#EUW')]) }))
    expect(traded.mood).toBe('traded')
  })

  it('a triple won on low health and survived is a clutch', () => {
    const events = [kill(610, 'Me', 'E1#EUW', ['Ally#EUW']), kill(613, 'Me', 'E2#EUW'), kill(616, 'Me', 'E3#EUW'), multi(616, 3)]
    const health: [number, number][] = [
      [606, 0.9],
      [610, 0.45],
      [614, 0.08],
      [618, 0.2]
    ]
    const clutch = scoreHighlight(candidate({ kind: 'auto:triple', feed: feed(events, health) }))
    const comfy = scoreHighlight(
      candidate({
        kind: 'auto:triple',
        feed: feed(
          events,
          health.map(([t]) => [t, 0.9])
        )
      })
    )
    expect(clutch.label).toBe('Clutch triple kill')
    expect(clutch.reasons).toContain('won it on 8 % health')
    expect(clutch.parts.clutch!).toBeGreaterThan(0.8)
    expect(clutch.score).toBeGreaterThan(comfy.score)
    expect(comfy.label).toBe('Triple kill')
  })

  it('dying without a kill or an assist is worth little – unless it got loud', () => {
    const events = [kill(610, 'Ally#EUW', 'E1#EUW'), kill(612, 'E2#EUW', 'Ally#EUW'), kill(614, 'E3#EUW', 'Me#EUW')]
    const quiet = scoreHighlight(candidate({ kind: 'auto:death', feed: feed(events), audio: audio(Array(30).fill(-28)), baseline: -28 }))
    const loud = scoreHighlight(
      candidate({
        kind: 'auto:death',
        feed: feed(events),
        audio: audio([...Array(20).fill(-28), -8, -9, -10, -12, -11, ...Array(5).fill(-28)]),
        baseline: -28
      })
    )
    expect(quiet.label).toBe('Team fight')
    expect(quiet.tier).toBe('C')
    expect(quiet.reasons).toContain('you went down in it')
    expect(loud.score).toBeGreaterThan(quiet.score + 10)
    expect(loud.reasons).toContain('it got loud')
    // the part to show ends shortly after your death
    expect(quiet.core.out).toBeCloseTo(16.5, 1)
  })

  it('a fight won far behind that turns the gold around is a comeback', () => {
    const events = [kill(605, 'Me', 'E1#EUW'), kill(607, 'Ally#EUW', 'E2#EUW', ['Me#EUW']), kill(609, 'Me', 'E3#EUW')]
    const curve = [
      { t: 540, gold: -5200, kills: -6 },
      { t: 600, gold: -5000, kills: -6 },
      { t: 660, gold: -2600, kills: -3 },
      { t: 720, gold: -1500, kills: -2 }
    ]
    const score = scoreHighlight(
      candidate({ kind: 'auto:triple', feed: feed(events), game: { duration: 1500, win: true, curve, timeline: true } })
    )
    expect(score.parts.stakes!).toBeGreaterThan(0.6)
    expect(score.reasons).toContain('won the fight 5.2k gold behind')
    expect(score.label).toBe('Comeback double kill')
  })

  it('the fight that ended a won game is the game-winning one', () => {
    const events = [
      kill(605, 'Me', 'E1#EUW'),
      kill(608, 'Me', 'E2#EUW'),
      multi(608, 2),
      { EventID: nextId++, EventName: 'GameEnd', EventTime: 628, Result: 'Win' }
    ]
    const score = scoreHighlight(
      candidate({ kind: 'auto:gameEnd', feed: feed(events), game: { duration: 630, win: true, curve: [], timeline: false } })
    )
    expect(score.label).toBe('Game-winning double kill')
    expect(score.reasons).toContain('the fight that ended the game')
  })

  it('without the game feed (older clips) the kind decides; a quadra still gets its floor', () => {
    const quadra = scoreHighlight(candidate({ kind: 'auto:quadra', durationMs: 25_000, gameStart: null }))
    expect(quadra.score).toBeGreaterThanOrEqual(70)
    expect(quadra.label).toBe('Quadra kill')
    // the moment of an automatic clip sits its lead-out (5 s) before the end
    expect(quadra.peak).toBe(20)
    expect(quadra.core).toEqual({ in: 8, out: 25 })
    const first = scoreHighlight(candidate({ kind: 'auto:firstBlood', durationMs: 16_000, gameStart: null }))
    expect(first.score).toBeLessThan(quadra.score)
  })

  it('what you did with a clip lifts it: clipped yourself < bookmarked < shared < favourite', () => {
    const scores = [
      candidate({ kind: 'manual' }),
      candidate({ kind: 'bookmark' }),
      candidate({ kind: 'manual', shared: true }),
      candidate({ kind: 'manual', favorite: true })
    ].map((entry) => scoreHighlight(entry).score)
    expect([...scores].sort((a, b) => a - b)).toEqual(scores)
    expect(scores[3]).toBeGreaterThan(scores[0] + 10)
  })

  it('a hotkey clip without known moments shows the stretch around its loudest second, or its end', () => {
    const loud = scoreHighlight(candidate({ gameStart: null, audio: audio([...Array(12).fill(-30), -10, ...Array(17).fill(-30)]) }))
    expect(loud.core).toEqual({ in: 3.5, out: 15.5 })
    expect(loud.peak).toBe(12.5)
    expect(scoreHighlight(candidate({ gameStart: null })).core).toEqual({ in: 15, out: 30 })
  })

  it('reads the feed back from the database and refuses anything else', () => {
    const stored = feed([kill(1, 'Me', 'E1#EUW')], [[1, 0.5]])
    expect(parseFeed(JSON.stringify(stored))).toEqual(stored)
    expect(parseFeed('{"events":"no"}')).toBeNull()
    expect(parseFeed('nope')).toBeNull()
    expect(parseFeed(null)).toBeNull()
  })
})

/** A clip for picking, with only what picking looks at. */
function reel(id: number, score: number, patch: Partial<ReelClip> = {}, core = { in: 0, out: 12 }): ReelClip {
  const tier = score >= 75 ? 'S' : score >= 58 ? 'A' : score >= 40 ? 'B' : 'C'
  const highlight: HighlightScore = {
    clipId: id,
    score,
    tier,
    label: `Clip ${id}`,
    reasons: [],
    parts: { action: 0.5, stakes: null, clutch: null, hype: null, intent: 0 },
    core,
    peak: core.out - 3,
    moments: { kills: [], assists: [], deaths: [] },
    mood: 'clip',
    health: null,
    cuts: [core]
  }
  return {
    score: highlight,
    recordingId: 1,
    gameId: 1,
    championId: 10,
    startMs: id * 100_000,
    endMs: id * 100_000 + 20_000,
    createdAt: id,
    ...patch
  }
}

describe('picking the clips', () => {
  it('a game: one clip per moment, best first within the length, then in the order it happened', () => {
    const clips = [
      reel(1, 45),
      reel(2, 90),
      // the same fight as clip 2 (a hotkey clip over the automatic one): only the better one stays
      reel(3, 60, { startMs: 205_000, endMs: 225_000 }),
      reel(4, 70),
      reel(5, 30),
      reel(6, 55)
    ]
    const picked = pickHighlights(clips, REEL_GAME)
    expect(picked.map((clip) => clip.score.clipId)).toEqual([1, 2, 4, 6])
    expect(reelSeconds(picked)).toBe(48)
  })

  it('stops at the length of the video', () => {
    const clips = Array.from({ length: 6 }, (_, i) => reel(i + 1, 80 - i, {}, { in: 0, out: 20 }))
    const picked = pickHighlights(clips, REEL_GAME)
    expect(picked).toHaveLength(2)
    expect(reelSeconds(picked)).toBeLessThanOrEqual(REEL_GAME.maxSeconds)
  })

  it('lets a fail join the good clips for a laugh: the loudest one, where it happened', () => {
    const fail = (id: number, hype: number): ReelClip => {
      const clip = reel(id, 15)
      clip.score = { ...clip.score, mood: 'fail', parts: { ...clip.score.parts, hype } }
      return clip
    }
    const picked = pickHighlights([reel(1, 80), fail(2, 0.2), fail(3, 0.9), reel(4, 70)], REEL_GAME)
    expect(picked.map((clip) => clip.score.clipId)).toEqual([1, 3, 4])
    // not without a video around it
    expect(pickHighlights([reel(1, 80), fail(2, 0.9)], REEL_GAME).map((clip) => clip.score.clipId)).toEqual([1])
    // a recap puts its fails in the middle: never the opener, never the finale
    const month = pickHighlights(
      [reel(1, 95, { gameId: 1 }), reel(2, 90, { gameId: 2 }), reel(3, 85, { gameId: 3 }), { ...fail(4, 0.5), gameId: 4 }, { ...fail(5, 0.8), gameId: 5 }],
      REEL_MONTH
    ).map((clip) => clip.score.clipId)
    expect(month).toHaveLength(5)
    expect(month[0]).toBe(2)
    expect(month[month.length - 1]).toBe(1)
  })

  it('keeps the best clip even when it is weak, but not a dull one', () => {
    expect(pickHighlights([reel(1, 25), reel(2, 22)], REEL_GAME).map((clip) => clip.score.clipId)).toEqual([1])
    expect(pickHighlights([reel(1, 12)], REEL_GAME)).toEqual([])
  })

  it('a month: at most two clips per game, variety of champions, opened by the second best and ending on the best', () => {
    const clips = [
      reel(1, 95, { gameId: 1, recordingId: 1 }),
      reel(2, 90, { gameId: 1, recordingId: 1 }),
      reel(3, 85, { gameId: 1, recordingId: 1 }),
      reel(4, 80, { gameId: 2, recordingId: 2, championId: 10 }),
      reel(5, 78, { gameId: 3, recordingId: 3, championId: 20 }),
      reel(6, 40, { gameId: 4, recordingId: 4, championId: 30 })
    ]
    const picked = pickHighlights(clips, REEL_MONTH)
    const ids = picked.map((clip) => clip.score.clipId)
    expect(ids).not.toContain(3)
    expect(ids).not.toContain(6)
    expect(ids[0]).toBe(2)
    expect(ids[ids.length - 1]).toBe(1)
    expect(new Set(ids)).toEqual(new Set([1, 2, 4, 5]))
  })
})

describe('months', () => {
  it('turns "2026-11" into its range and back (local time)', () => {
    const range = monthRange('2026-11')!
    expect(new Date(range.from).getDate()).toBe(1)
    expect(new Date(range.to).getMonth()).toBe(11)
    expect(monthOf(range.from)).toBe('2026-11')
    expect(monthOf(range.to - 1)).toBe('2026-11')
    expect(monthRange('2026-13')).toBeNull()
    expect(monthRange('november')).toBeNull()
  })
})
