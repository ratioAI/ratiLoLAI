import { describe, expect, it } from 'vitest'
import { normalizeProject, projectDuration, timeline } from '../src/shared/editProject'
import type { HighlightMood, HighlightScore, HighlightTier, ReelClip } from '../src/shared/highlights'
import { MONTAGE_LINES, MONTAGE_OUTROS, buildMontage, montageOutput, type MontageContext } from '../src/shared/montage'
import { DEFAULT_MONTAGE, DEFAULT_RECORDER, mergeRecorderSettings, normalizeMontage } from '../src/shared/recorder'

/** A 30 s clip as the cutter gets it: its score, mood, jump cut and climax. */
function clip(id: number, score: number, patch: Partial<HighlightScore> = {}): ReelClip {
  const tier: HighlightTier = score >= 75 ? 'S' : score >= 58 ? 'A' : score >= 40 ? 'B' : 'C'
  return {
    score: {
      clipId: id,
      score,
      tier,
      label: 'Ace',
      reasons: [],
      parts: { action: 0.5, stakes: null, clutch: null, hype: null, intent: 0 },
      core: { in: 4, out: 26 },
      peak: 20,
      moments: { kills: [], assists: [], deaths: [] },
      mood: 'ace',
      health: null,
      cuts: [{ in: 14, out: 22 }],
      ...patch
    },
    recordingId: id,
    gameId: id,
    championId: 10,
    startMs: 0,
    endMs: 30_000,
    createdAt: id
  }
}

const context = (patch: Partial<MontageContext> = {}): MontageContext => ({
  kind: 'game',
  text: { title: 'JINX · 14/3/9 · VICTORY', subtitle: 'ARAM: MAYHEM' },
  settings: DEFAULT_MONTAGE,
  silent: false,
  win: true,
  seed: 7,
  ...patch
})

/** A triple with two stretches, the best clip (a quadra with its climax at 20 s) and an ace. */
const three = (): ReelClip[] => [
  clip(1, 66, {
    mood: 'triple',
    label: 'Triple kill',
    peak: 19,
    cuts: [
      { in: 6, out: 10 },
      { in: 15, out: 21 }
    ]
  }),
  clip(2, 90, { mood: 'quadra', label: 'Quadra kill', cuts: [{ in: 12, out: 23 }] }),
  clip(3, 60)
]

describe('the cut', () => {
  it('opens with the climax of the best clip, then the title with a flash and a hit', () => {
    const project = buildMontage(three(), context())!
    expect(normalizeProject(project)).toEqual(project)
    // the hook: 1.3 s before the quadra's climax to half a second after it
    expect(project.clips[0]).toEqual({ clipId: 2, in: 18.7, out: 20.5, speed: 1, fx: { punch: 0.12 } })
    expect(project.transitions[0]).toBe('flash')
    const title = project.texts.find((text) => text.id === 'title')!
    expect(title).toMatchObject({ text: 'JINX · 14/3/9 · VICTORY', pop: true })
    expect(title.start).toBeGreaterThan(1.5)
    expect(title.start).toBeLessThan(1.8)
    expect(project.sfx![0]).toMatchObject({ kind: 'boom', at: title.start })
    // too few clips for a hook: the video just starts, with its title
    const two = buildMontage(three().slice(0, 2), context())!
    expect(two.clips[0].clipId).toBe(1)
    expect(two.texts.find((text) => text.id === 'title')!.start).toBe(0)
  })

  it('jump cuts each clip, closer on every other stretch, and never joins two clips the same way twice in a row', () => {
    const project = buildMontage(three(), context())!
    // the triple: two stretches, the second zoomed in and split for the punch-in on its last kill
    expect(project.clips.slice(1, 4)).toEqual([
      { clipId: 1, in: 6, out: 10, speed: 1 },
      { clipId: 1, in: 15, out: 18.9, speed: 1, fx: { zoom: 1.08 } },
      { clipId: 1, in: 18.9, out: 21, speed: 1, fx: { zoom: 1.08, punch: 0.1, shake: 0.008 } }
    ])
    // hook → flash → triple (cut, cut inside) → whip → quadra (cuts around the slow motion) → cut → ace
    expect(project.transitions).toEqual(['flash', 'cut', 'cut', 'whip', 'cut', 'cut', 'cut'])
    expect(project.sfx!.map((item) => item.kind)).toEqual(['boom', 'boom', 'whoosh', 'riser', 'boom'])
  })

  it('plays the best moment in half speed with a push-in, quieter, between a riser and a hit', () => {
    const project = buildMontage(three(), context())!
    const slow = project.clips.findIndex((part) => part.speed === 0.5)
    expect(project.clips[slow]).toEqual({ clipId: 2, in: 19.1, out: 20.4, speed: 0.5, fx: { push: 0.08 }, volume: 0.35 })
    expect(project.clips[slow - 1]).toMatchObject({ clipId: 2, in: 12, out: 19.1 })
    expect(project.clips[slow + 1]).toEqual({ clipId: 2, in: 20.4, out: 23, speed: 1, fx: { punch: 0.12, shake: 0.01 } })
    const placed = timeline(project)
    expect(project.sfx!.find((item) => item.kind === 'riser')!.at).toBeCloseTo(placed[slow].start, 2)
    expect(project.sfx![project.sfx!.length - 1]).toMatchObject({ kind: 'boom', at: Math.round(placed[slow + 1].start * 100) / 100 })
  })

  it('gives every clip one line that fits its mood, none twice, the first after the title', () => {
    const project = buildMontage(three(), context())!
    const lines = project.texts.filter((text) => text.id.startsWith('line-'))
    expect(lines).toHaveLength(3)
    expect(MONTAGE_LINES.triple).toContain(lines[0].text)
    expect(MONTAGE_LINES.quadra).toContain(lines[1].text)
    expect(MONTAGE_LINES.ace).toContain(lines[2].text)
    expect(lines[0].start).toBeGreaterThan(project.texts.find((text) => text.id === 'title')!.end!)
    expect(lines.every((line) => line.pop && line.end! - line.start <= 1.91)).toBe(true)
    // a quadra gets its emoji with the line
    expect(project.stickers).toEqual([expect.objectContaining({ src: 'emoji:1f525', start: lines[1].start, end: lines[1].end })])
    // seven aces: six lines, then the plain label rather than a line again
    const aces = buildMontage(
      Array.from({ length: 7 }, (_, i) => clip(i + 1, 60 + i)),
      context()
    )!
    const texts = aces.texts.filter((text) => text.id.startsWith('line-')).map((text) => text.text)
    expect(new Set(texts).size).toBe(7)
    expect(texts.filter((text) => text === 'ACE')).toHaveLength(1)
    // the same clips make the same video
    expect(buildMontage(three(), context())).toEqual(project)
    // a clutch names the health it was won on
    const clutch = buildMontage([clip(1, 80, { mood: 'clutch', health: 0.12 })], context({ seed: 0 }))!
    expect(MONTAGE_LINES.clutch.map((line) => line.replace('{hp}', '12'))).toContain(clutch.texts.find((text) => text.id === 'line-0')!.text)
  })

  it('a fail: the walk into it, a freeze frame in black and white, a line, a skull and a sad trombone', () => {
    const fail = clip(4, 15, { mood: 'fail', label: 'Team fight', peak: 15, cuts: [{ in: 11.4, out: 15.25 }] })
    const project = buildMontage([clip(1, 80), fail, clip(3, 70)], context())!
    const index = project.clips.findIndex((part) => part.clipId === 4)
    expect(project.clips[index]).toEqual({ clipId: 4, in: 11.4, out: 15.25, speed: 1, fx: { freeze: 1.5, freezeGray: true } })
    // cut in hard, left with a flash
    expect(project.transitions[index - 1]).toBe('cut')
    expect(project.transitions[index]).toBe('flash')
    const placed = timeline(project)[index]
    const frozen = Math.round((placed.end - 1.5) * 100) / 100
    const line = project.texts.find((text) => text.id === 'line-1')!
    expect(MONTAGE_LINES.fail).toContain(line.text)
    expect(line).toMatchObject({ start: frozen, color: '#f2c14e', pop: true })
    expect(project.sfx).toContainEqual(expect.objectContaining({ kind: 'fail', at: frozen }))
    expect(project.stickers).toContainEqual(expect.objectContaining({ src: 'emoji:1f480', start: frozen }))
    // a fail is never the hook or the slow motion
    expect(project.clips.filter((part) => part.speed === 0.5).every((part) => part.clipId === 1)).toBe(true)
  })

  it('ends on a freeze frame with a sign-off and a fade to black', () => {
    const project = buildMontage(three(), context())!
    const last = project.clips[project.clips.length - 1]
    expect(last.fx).toMatchObject({ freeze: 1.6, fadeOut: 0.5 })
    const outro = project.texts.find((text) => text.id === 'outro')!
    expect(MONTAGE_OUTROS.win).toContain(outro.text)
    expect(outro.end).toBeCloseTo(projectDuration(project), 1)
    expect(MONTAGE_OUTROS.loss).toContain(buildMontage(three(), context({ win: false }))!.texts.find((text) => text.id === 'outro')!.text)
    expect(MONTAGE_OUTROS.month).toContain(buildMontage(three(), context({ kind: 'month', win: null }))!.texts.find((text) => text.id === 'outro')!.text)
  })
})

describe('sound', () => {
  it('music is a quiet sting under the title and the end card that gives way to the clips', () => {
    const project = buildMontage(three(), context())!
    const title = project.texts.find((text) => text.id === 'title')!
    expect(project.music).toMatchObject({ file: 'builtin:victory-lap', volume: 0.2, under: true, duck: false })
    const [intro, outro] = project.music!.windows!
    expect(intro).toEqual([0, Math.round((title.end! + 0.6) * 100) / 100])
    expect(outro[1]).toBeCloseTo(projectDuration(project), 1)
    expect(outro[0]).toBeGreaterThan(projectDuration(project) - 3.5)
    // most of the video has no music at all
    const withMusic = intro[1] - intro[0] + outro[1] - outro[0]
    expect(withMusic).toBeLessThan(projectDuration(project) / 3)
    expect(project.mix).toEqual({ normalize: true })
    // a lost game and a recap have their own track
    expect(buildMontage(three(), context({ win: false }))!.music!.file).toBe('builtin:nebula-drift')
    expect(buildMontage(three(), context({ kind: 'month', win: null }))!.music!.file).toBe('builtin:pentakill-rush')
  })

  it('runs through only when no clip has any sound, and can be switched off', () => {
    const silent = buildMontage(three(), context({ silent: true }))!
    expect(silent.music).toMatchObject({ volume: 0.4 })
    expect(silent.music!.windows).toBeUndefined()
    expect(silent.music!.under).toBeUndefined()
    expect(buildMontage(three(), context({ settings: { ...DEFAULT_MONTAGE, music: 'off' } }))!.music).toBeNull()
  })
})

describe('style, format and quality', () => {
  it('a clean cut keeps the jump cuts and the slow motion and leaves the jokes out', () => {
    const project = buildMontage(three(), context({ settings: { ...DEFAULT_MONTAGE, style: 'clean' } }))!
    expect(project.clips[0]).toEqual({ clipId: 1, in: 6, out: 10, speed: 1 })
    expect(project.transitions.filter((join) => join !== 'cut')).toEqual(['fade', 'fade'])
    expect(project.clips.filter((part) => part.speed === 0.5)).toHaveLength(1)
    expect(project.sfx).toBeUndefined()
    expect(project.stickers).toEqual([])
    expect(project.texts.map((text) => text.text)).toEqual(['JINX · 14/3/9 · VICTORY', 'ARAM: MAYHEM', 'TRIPLE KILL', 'QUADRA KILL', 'ACE'])
    expect(project.texts.some((text) => text.pop)).toBe(false)
    expect(project.clips[project.clips.length - 1].fx).toEqual({ fadeOut: 0.5 })
  })

  it('vertical: the middle of the picture, smaller texts, larger stickers', () => {
    const wide = buildMontage(three(), context())!
    const tall = buildMontage(three(), context({ settings: { ...DEFAULT_MONTAGE, format: '9:16' } }))!
    expect(tall.crop).toEqual({ aspect: '9:16', x: 0.5, y: 0.5 })
    expect(tall.texts[0].size).toBeCloseTo(wide.texts[0].size * 0.6, 5)
    expect(tall.stickers[0].scale).toBeGreaterThan(wide.stickers[0].scale)
  })

  it('the quality decides the export: a 480p draft to look at the cut, up to 1440p, or what fits Discord', () => {
    expect(montageOutput('draft')).toMatchObject({ preset: 'hq', height: 480, compat: true })
    expect(montageOutput('720p')).toMatchObject({ preset: 'hq', height: 720 })
    expect(montageOutput('1080p')).toMatchObject({ preset: 'hq', height: 1080 })
    expect(montageOutput('1440p')).toMatchObject({ preset: 'hq', height: 1440 })
    expect(montageOutput('discord', 50)).toMatchObject({ preset: 'discord', targetMb: 50 })
    expect(buildMontage(three(), context({ settings: { ...DEFAULT_MONTAGE, quality: 'draft' } }))!.output.height).toBe(480)
    expect(buildMontage([], context())).toBeNull()
  })

  it('settings: every field one of its values, kept across saves', () => {
    expect(normalizeMontage({ quality: 'draft', format: '9:16', music: 'off', style: 'clean' })).toEqual({ quality: 'draft', format: '9:16', music: 'off', style: 'clean' })
    expect(normalizeMontage({ quality: '8k' as never, style: 'loud' as never })).toEqual(DEFAULT_MONTAGE)
    // settings from before the montage options get the defaults
    const old = { ...DEFAULT_RECORDER } as Partial<typeof DEFAULT_RECORDER>
    delete old.montage
    expect(mergeRecorderSettings(old as typeof DEFAULT_RECORDER, { enabled: true }).montage).toEqual(DEFAULT_MONTAGE)
    const saved = mergeRecorderSettings(DEFAULT_RECORDER, { montage: { quality: 'draft' } })
    expect(saved.montage).toEqual({ ...DEFAULT_MONTAGE, quality: 'draft' })
    expect(mergeRecorderSettings(saved, { enabled: true }).montage.quality).toBe('draft')
  })

  it('has a line for every mood but a plain clip, short enough to read in two seconds', () => {
    for (const [mood, lines] of Object.entries(MONTAGE_LINES) as [HighlightMood, string[]][]) {
      expect(lines.length, mood).toBeGreaterThanOrEqual(mood === 'clip' ? 0 : 2)
      for (const line of lines) expect(line.length, line).toBeLessThanOrEqual(34)
    }
  })
})
