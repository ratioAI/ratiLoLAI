/**
 * The cutter: turns the picked clips of a game or a month (see @shared/highlights) into a video
 * the way an editor of short videos would.
 *
 *   hook      the climax of the best clip first, two seconds, before anything is explained –
 *             whoever sees the first second stays for the rest
 *   title     smashed in over the first clip with a flash, gone in two seconds
 *   body      every clip as its jump cut: only the seconds around each kill, the dead time
 *             between them is gone. Every other stretch is zoomed in a little, so a cut inside
 *             one fight reads as meant. Between clips a whip, a zoom, a flash or a hard cut,
 *             never the same twice in a row
 *   climax    the best moment in half speed with a slow push-in, a riser before it and a hit
 *             after it; other multikills get a punch-in on the last kill
 *   fail      a death that was nothing but a death: the walk into it, then a freeze frame in
 *             black and white with a line and a sad trombone
 *   captions  one line per clip, large, popping in – what the moment was, with a wink
 *   end card  the last picture stands still, a sign-off, fade to black
 *
 * Sound: the clips' own sound (the game, your friends) is the star. Music is only a sting under
 * the hook and the title and under the end card, quiet, and it gives way whenever a clip is audible;
 * only when no clip has any sound at all does it run through. The finished mix is brought to one
 * loudness, so clips of different games sound alike.
 *
 * Pure and deterministic: the same clips make the same video. `style: 'clean'` leaves out the
 * jokes: jump cuts, fades, plain labels, the slow motion – nothing else.
 */
import {
  timeline,
  type Aspect,
  type EditProject,
  type ExportOptions,
  type PartFx,
  type ProjectClip,
  type ProjectMusic,
  type SfxItem,
  type SfxKind,
  type StickerItem,
  type TextItem,
  type Transition
} from './editProject'
import type { HighlightMood, ReelClip, ReelKind } from './highlights'
import type { MontageQuality, MontageSettings } from './recorder'

export interface MontageText {
  /** big line at the start, e.g. "JINX · 14/3/9 · VICTORY" or "NOVEMBER 2026" */
  title: string
  /** smaller line under it */
  subtitle?: string
}

export interface MontageContext {
  kind: ReelKind
  text: MontageText
  settings: MontageSettings
  /** none of the clips has a sound track (then the music may run through) */
  silent: boolean
  /** how the game ended; null for a recap or when unknown */
  win: boolean | null
  /** picks the lines; the same seed picks the same ones */
  seed: number
  /** Discord quality: stay below this size */
  targetMb?: number
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

/** One line per mood is shown over the clip. `{hp}` is the health a clutch was won on. Friendly, never personal. */
export const MONTAGE_LINES: Record<HighlightMood, string[]> = {
  penta: ['FIVE. ALL OF THEM.', 'PENTAKILL. NO NOTES.', 'THE WHOLE TEAM. PERSONALLY.', 'SAVE SOME FOR THE OTHERS'],
  quadra: ['FOUR DOWN. ONE GOT LUCKY.', 'SO CLOSE TO FIVE', 'QUADRA. THE FIFTH ONE RAN.'],
  triple: ['THREE FOR THE PRICE OF ONE', 'TRIPLE. CASUAL.', 'BUY ONE, GET TWO FREE', 'AND ANOTHER ONE. AND ANOTHER ONE.'],
  double: ['TWO BIRDS, ONE COMBO', 'DOUBLE TROUBLE', 'A TWO-FOR-ONE DEAL'],
  clutch: ['{hp} % HP? PLENTY.', 'HEALTH BAR: OPTIONAL', '{hp} % HP AND A DREAM', 'CALCULATED. PROBABLY.'],
  winner: ['AND THAT WAS THE GAME', 'GAME. SET. NEXUS.', 'THE FIGHT THAT ENDED IT'],
  comeback: ['DOWN IN GOLD, NOT IN SPIRIT', 'NEVER SURRENDER', 'THE COMEBACK STARTS HERE'],
  traded: ['WORTH IT.', 'A FAIR TRADE', 'TOOK ONE WITH ME'],
  ace: ['NOBODY LEFT', 'ACE. EVERYBODY HOME.', 'FIVE GREY SCREENS', 'CLEAN SWEEP', 'ALL FIVE. SEE YOU IN 40 SECONDS.', 'THE MAP IS OURS NOW'],
  firstBlood: ['FIRST BLOOD. GOOD MORNING.', 'SETTING THE TONE EARLY'],
  solo: ['NO HELP NEEDED', '1 V 1. AS REQUESTED.', 'ALL BY MYSELF'],
  kill: ['DELIVERED', 'ONE MORE FOR THE COUNT', 'THANKS FOR STOPPING BY'],
  fight: ['I HELPED', 'TEAMWORK MAKES THE DREAM WORK', 'EMOTIONAL SUPPORT: PROVIDED'],
  fail: ['TACTICAL FEED', 'THIS WAS THE PLAN. TRUST.', 'GREY SCREEN SIMULATOR', 'I MEANT TO DO THAT', 'LAG. DEFINITELY LAG.', 'MY KEYBOARD SLIPPED'],
  clip: []
}

export const MONTAGE_OUTROS = {
  win: ['GG.', 'GG. QUEUE UP.', 'ONE MORE GAME?'],
  loss: ['WE GO AGAIN.', 'GG. NEXT ONE.', 'MENTAL: MOSTLY INTACT'],
  month: ['SEE YOU NEXT MONTH', 'SAME TIME NEXT MONTH'],
  unknown: ['GG.']
} as const

/** The emoji next to a line (a sticker of the built-in set), for the moods that have one. */
const MOOD_EMOJI: Partial<Record<HighlightMood, string>> = {
  penta: '1f451',
  quadra: '1f525',
  clutch: '1f440',
  winner: '1f3c6',
  traded: '1f91d',
  fail: '1f480'
}

// FNV-1a, so the same video always gets the same lines
const hash = (text: string): number => {
  let value = 2166136261
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619)
  return value >>> 0
}

/** A line of a list picked by the seed; no line twice in one video (null when all were used: the plain label then). */
function pickLine(lines: readonly string[], key: string, used: Set<string>): string | null {
  const first = hash(key) % lines.length
  for (let i = 0; i < lines.length; i++) {
    const line = lines[(first + i) % lines.length]
    if (!used.has(line)) {
      used.add(line)
      return line
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// Numbers of the cut
// ---------------------------------------------------------------------------

/** The hook: from this long before the climax of the best clip to this long after it. */
const HOOK_BEFORE = 1.3
const HOOK_AFTER = 0.5
/** A hook needs a video behind it: with fewer good clips the video just starts. */
const HOOK_MIN_CLIPS = 3
/** Slow motion around the climax of the best clip. */
const SLOW_BEFORE = 0.9
const SLOW_AFTER = 0.4
/** A stretch that is split for an effect keeps at least this much on either side. */
const SPLIT_ROOM = 0.5
const TITLE_SECONDS = 1.9
const TITLE_SECONDS_CLEAN = 2.8
const CAPTION_SECONDS = 1.9
const FREEZE_SECONDS = 1.5
const END_SECONDS = 1.6
const END_FADE = 0.5
/** How clip follows clip, in turn (a fail is always cut in hard and left with a flash). */
const JOINS: Transition[] = ['whip', 'cut', 'zoom', 'flash']
const JOIN_SFX: Partial<Record<Transition, [SfxKind, number]>> = { whip: ['whoosh', 0.5], zoom: ['whoosh', 0.4] }
/** Music: quiet under clips that have sound, fuller when nothing else is to be heard. */
const MUSIC_UNDER = 0.2
const MUSIC_ALONE = 0.4

const round = (value: number): number => Math.round(value * 100) / 100

/** What each quality means for the export. Draft is a small quick file to look at the cut. */
export const MONTAGE_QUALITIES: Record<MontageQuality, { label: string; hint: string }> = {
  draft: { label: 'Draft · 480p', hint: 'small and quick, to look at the cut' },
  '720p': { label: '720p', hint: 'good for chats' },
  '1080p': { label: '1080p', hint: 'full HD, 60 fps' },
  '1440p': { label: '1440p', hint: '2K, large file – only worth it for recordings above 1080p' },
  discord: { label: 'Discord', hint: 'fits the upload limit' }
}

export function montageOutput(quality: MontageQuality, targetMb = 20): ExportOptions {
  const base = { targetMb, gifFps: 15, gifWidth: 480 } as const
  if (quality === 'discord') return { preset: 'discord', ...base }
  const height = quality === 'draft' ? 480 : quality === '720p' ? 720 : quality === '1440p' ? 1440 : 1080
  return { preset: 'hq', ...base, height, compat: true }
}

// ---------------------------------------------------------------------------
// The cut
// ---------------------------------------------------------------------------

/** Something that happens at a moment of a part: resolved to timeline seconds once every part has its place. */
interface Cue {
  part: number
  /** seconds inside the clip; null = when the part is fully on screen (after its transition) */
  at: number | null
  /** true = when the part's freeze frame begins */
  freeze?: boolean
  run(time: number, partEnd: number): void
}

/**
 * The editor project of a highlight video (see the top of this file). It can be opened in the
 * editor like any other project; null when nothing was picked.
 */
export function buildMontage(picked: readonly ReelClip[], ctx: MontageContext): EditProject | null {
  if (!picked.length) return null
  const fun = ctx.settings.style !== 'clean'
  const vertical = ctx.settings.format === '9:16'
  // sizes are shares of the height (texts) and of the width (stickers): a vertical picture is tall and narrow
  const textScale = vertical ? 0.6 : 1
  const stickerScale = vertical ? 1.9 : 1
  const good = picked.filter((clip) => clip.score.mood !== 'fail')
  const best = (good.length ? good : picked).reduce((top, clip) => (clip.score.score > top.score.score ? clip : top))
  const lengthOf = (clip: ReelClip): number => Math.max(0.1, (clip.endMs - clip.startMs) / 1000)

  const parts: ProjectClip[] = []
  const joins: Transition[] = []
  const cues: Cue[] = []
  const texts: TextItem[] = []
  const stickers: StickerItem[] = []
  const sfx: SfxItem[] = []
  const used = new Set<string>()
  const add = (part: ProjectClip, join: Transition): number => {
    if (parts.length) joins.push(join)
    parts.push({ ...part, in: round(part.in), out: round(part.out) })
    return parts.length - 1
  }
  const sound = (kind: SfxKind, at: number, volume: number): void => {
    if (fun) sfx.push({ id: `sfx-${sfx.length}`, kind, at: round(Math.max(0, at)), volume })
  }
  const text = (item: Omit<TextItem, 'kind' | 'x' | 'fade' | 'size'> & { size: number; fade?: number }): void => {
    if (item.end !== null && item.end - item.start < 0.8) return
    texts.push({ kind: 'box', x: 0.5, fade: 0.25, ...item, size: item.size * textScale, start: round(item.start), end: item.end === null ? null : round(item.end) })
  }
  const emoji = (code: string, y: number, start: number, end: number, scale: number): void => {
    stickers.push({ id: `emoji-${stickers.length}`, src: `emoji:${code}`, x: 0.5, y, scale: scale * stickerScale, start: round(start), end: round(end) })
  }

  // --- the hook ---
  let hooked = false
  if (fun && good.length >= HOOK_MIN_CLIPS && best.score.peak !== null) {
    const start = Math.max(0, best.score.peak - HOOK_BEFORE)
    const end = Math.min(lengthOf(best), best.score.peak + HOOK_AFTER)
    if (end - start >= 1.2) {
      add({ clipId: best.score.clipId, in: start, out: end, speed: 1, fx: { punch: 0.12 } }, 'cut')
      hooked = true
    }
  }
  /** index of the first part of the body: the title comes with it */
  const bodyStart = parts.length

  // --- the clips ---
  let previousFail = false
  let joinTurn = 0
  picked.forEach((clip, pick) => {
    const { score } = clip
    const fail = fun && score.mood === 'fail'
    const join: Transition =
      pick === 0 ? (hooked ? 'flash' : 'cut') : !fun ? 'fade' : fail ? 'cut' : previousFail ? 'flash' : JOINS[joinTurn++ % JOINS.length]
    previousFail = fail
    const first = parts.length
    const streaked = score.mood === 'penta' || score.mood === 'quadra' || score.mood === 'triple'
    const peak = score.peak
    score.cuts.forEach((cut, j) => {
      const hop: Transition = j === 0 ? join : 'cut'
      // every other stretch of a jump cut is a little closer, so the cut does not look like a stutter
      const base: PartFx = fun && j % 2 === 1 ? { zoom: 1.08 } : {}
      const inside = (before: number, after: number): boolean =>
        peak !== null && peak - before >= cut.in + SPLIT_ROOM && peak + after <= cut.out - SPLIT_ROOM / 2
      if (clip === best && (score.tier === 'S' || score.tier === 'A') && inside(SLOW_BEFORE, SLOW_AFTER)) {
        // the climax: up to it, through it in half speed, out of it with a hit
        add({ clipId: score.clipId, in: cut.in, out: peak! - SLOW_BEFORE, speed: 1, fx: base }, hop)
        const slow = add({ clipId: score.clipId, in: peak! - SLOW_BEFORE, out: peak! + SLOW_AFTER, speed: 0.5, fx: { ...base, push: 0.08 }, volume: 0.35 }, 'cut')
        const after = add({ clipId: score.clipId, in: peak! + SLOW_AFTER, out: cut.out, speed: 1, fx: fun ? { ...base, punch: 0.12, shake: 0.01 } : base }, 'cut')
        cues.push({ part: slow, at: null, run: (time) => sound('riser', time, 0.4) })
        cues.push({ part: after, at: null, run: (time) => sound('boom', time, 0.8) })
      } else if (fun && streaked && inside(0.1, 0)) {
        // a multikill that is not the climax: a punch-in on the last kill
        add({ clipId: score.clipId, in: cut.in, out: peak! - 0.1, speed: 1, fx: base }, hop)
        const hit = add({ clipId: score.clipId, in: peak! - 0.1, out: cut.out, speed: 1, fx: { ...base, punch: 0.1, shake: 0.008 } }, 'cut')
        cues.push({ part: hit, at: null, run: (time) => sound('boom', time, 0.55) })
      } else {
        const fx: PartFx = fail ? { freeze: FREEZE_SECONDS, freezeGray: true } : j === 0 && fun && hop === 'cut' && pick > 0 ? { ...base, punch: 0.06 } : base
        add({ clipId: score.clipId, in: cut.in, out: cut.out, speed: 1, fx }, hop)
      }
    })
    const last = parts.length - 1
    const whoosh = JOIN_SFX[join]
    if (whoosh && pick > 0) cues.push({ part: first, at: null, run: (time, _end) => sound(whoosh[0], time - 0.1, whoosh[1]) })

    // --- the line ---
    const lines = MONTAGE_LINES[score.mood].map((line) => line.replace('{hp}', String(Math.max(1, Math.round((score.health ?? 0) * 100)))))
    const usable = score.mood === 'clutch' && score.health === null ? lines.filter((line) => !line.includes(' % HP')) : lines
    const plain = score.label && score.label !== 'Clip' && score.label !== 'Bookmark' ? score.label.toUpperCase() : null
    if (fail) {
      const line = pickLine(usable, `${ctx.seed}:${score.clipId}`, used) ?? plain
      cues.push({
        part: last,
        at: null,
        freeze: true,
        run: (time, end) => {
          sound('fail', time, 0.6)
          if (line) text({ id: `line-${pick}`, text: line, y: 0.3, size: 0.095, color: '#f2c14e', start: time, end: end - 0.05, pop: true, fade: 0.15 })
          emoji(MOOD_EMOJI.fail!, 0.62, time, end - 0.05, 0.13)
        }
      })
    } else {
      const line = fun ? (pickLine(usable, `${ctx.seed}:${score.clipId}`, used) ?? plain) : plain
      const code = fun ? MOOD_EMOJI[score.mood] : undefined
      if (line)
        cues.push({
          part: first,
          at: null,
          run: (time) => {
            // the first clip's line waits for the title to go
            const start = pick === 0 ? Math.max(time, titleEnd + 0.15) : time
            const end = Math.min(start + CAPTION_SECONDS, endOfPick(last))
            if (end - start < 1.1) return
            if (fun) text({ id: `line-${pick}`, text: line, y: 0.8, size: 0.075, color: '#ffffff', start, end, pop: true })
            else text({ id: `label-${pick}`, text: line, y: 0.84, size: 0.06, color: '#ffffff', start, end: Math.min(start + 2.2, endOfPick(last)), fade: 0.3 })
            if (code) emoji(code, 0.64, start, end, 0.075)
          }
        })
    }
  })

  // --- the end card ---
  const final = parts[parts.length - 1]
  const outro = fun
    ? pickLine(ctx.kind === 'month' ? MONTAGE_OUTROS.month : ctx.win === null ? MONTAGE_OUTROS.unknown : ctx.win ? MONTAGE_OUTROS.win : MONTAGE_OUTROS.loss, `${ctx.seed}:outro`, used)
    : null
  // a video that ends on a fail already stands still with its line
  const endsOnFail = !!final.fx?.freeze
  if (fun && !endsOnFail) final.fx = { ...final.fx, freeze: END_SECONDS, fadeOut: END_FADE }
  else final.fx = { ...final.fx, fadeOut: END_FADE }
  if (outro && !endsOnFail)
    cues.push({
      part: parts.length - 1,
      at: null,
      freeze: true,
      run: (time, end) => text({ id: 'outro', text: outro, y: 0.45, size: 0.11, color: '#ffffff', start: time + 0.1, end, pop: true, fade: END_FADE })
    })

  // --- every part has its place now: the cues become times ---
  const placed = timeline({ clips: parts, transitions: joins })
  const duration = placed[placed.length - 1].end
  const endOfPick = (lastPart: number): number => placed[lastPart].end
  const titleStart = hooked ? placed[bodyStart].start + placed[bodyStart].overlap / 2 : 0
  const titleSeconds = fun ? TITLE_SECONDS : TITLE_SECONDS_CLEAN
  const titleEnd = Math.min(duration, titleStart + titleSeconds)
  text({ id: 'title', text: ctx.text.title, y: 0.42, size: fun ? 0.105 : 0.085, color: '#ffffff', start: titleStart, end: titleEnd, pop: fun, fade: fun ? 0.25 : 0.4 })
  if (ctx.text.subtitle)
    text({ id: 'subtitle', text: ctx.text.subtitle, y: fun ? 0.55 : 0.53, size: 0.042, color: '#f2c14e', start: titleStart + (fun ? 0.15 : 0.2), end: titleEnd, fade: fun ? 0.25 : 0.4 })
  if (hooked) sound('boom', titleStart, 0.7)
  for (const cue of cues) {
    const part = placed[cue.part]
    const motionEnd = part.end - (part.part.fx?.freeze ?? 0)
    const time = cue.freeze ? motionEnd : cue.at === null ? part.start + part.overlap : part.start + (cue.at - part.part.in) / part.part.speed
    cue.run(time, part.end)
  }

  // --- music: a sting at the start and under the end card, never over the clips' sound ---
  let music: ProjectMusic | null = null
  if (ctx.settings.music !== 'off') {
    const track =
      ctx.kind === 'month'
        ? { file: 'builtin:pentakill-rush', name: 'Pentakill Rush' }
        : ctx.win === false
          ? { file: 'builtin:nebula-drift', name: 'Nebula Drift' }
          : { file: 'builtin:victory-lap', name: 'Victory Lap' }
    const endCard = duration - (final.fx?.freeze ?? 0) - 1.2
    const windows: [number, number][] = [[0, round(titleEnd + 0.6)]]
    if (endCard > titleEnd + 3) windows.push([round(endCard), round(duration)])
    music = ctx.silent
      ? { ...track, offset: 0, volume: MUSIC_ALONE, duck: false, fadeIn: 0.3, fadeOut: 1.5 }
      : { ...track, offset: 0, volume: MUSIC_UNDER, duck: false, fadeIn: 0.2, fadeOut: 1.2, under: true, windows }
  }

  const aspect: Aspect = vertical ? '9:16' : '16:9'
  return {
    version: 1,
    clips: parts.map((part) => (part.fx && Object.keys(part.fx).length ? part : { clipId: part.clipId, in: part.in, out: part.out, speed: part.speed, ...(part.volume !== undefined ? { volume: part.volume } : {}) })),
    crop: { aspect, x: 0.5, y: 0.5 },
    texts: texts.sort((a, b) => a.start - b.start),
    stickers,
    overlays: { stats: null },
    music,
    transitions: joins,
    output: montageOutput(ctx.settings.quality, ctx.targetMb),
    ...(sfx.length ? { sfx: sfx.sort((a, b) => a.at - b.at) } : {}),
    mix: { normalize: true }
  }
}
