/**
 * The Clips editor's project and what FFmpeg makes of it. A project is plain data: parts of clips
 * in a row (cut, slowed down, joined with transitions), a picture format with a crop, texts,
 * stickers, an optional stats overlay and music. `ffmpegExportArgs` turns it into one FFmpeg call.
 * Pure; the main process (main/recorder/exporter.ts) supplies the files and runs it.
 */
import type { EncoderInfo, RecorderQuality } from './recorder'
import { encoderArgs } from './recorder'

export type Aspect = '16:9' | '9:16' | '1:1'
/** flash = through white, whip = a fast blurred pan, zoom = into the next picture */
export type Transition = 'cut' | 'fade' | 'glitch' | 'flash' | 'whip' | 'zoom'
export const TRANSITIONS: readonly Transition[] = ['cut', 'fade', 'glitch', 'flash', 'whip', 'zoom']
export const SPEEDS = [1, 0.5, 0.25] as const

/**
 * What a cutter does to a part besides cutting it. Everything is optional and off by default; the
 * highlight videos (see @shared/montage) use it, and the export draws it.
 */
export interface PartFx {
  /** steady zoom into the middle, 1 = none (a jump cut reads as meant when the picture changes size) */
  zoom?: number
  /** extra zoom on the first frame that settles in a third of a second (a punch-in) */
  punch?: number
  /** extra zoom that grows until the part ends (a slow push-in) */
  push?: number
  /** camera shake at the start, as a share of the picture's width; it settles in half a second */
  shake?: number
  /** a white flash on the first frames */
  flash?: boolean
  /** the last frame stands still for this many seconds (the sound goes silent) … */
  freeze?: number
  /** … in black and white */
  freezeGray?: boolean
  /** fades to black over the last seconds */
  fadeOut?: number
}

/** One stretch of a clip on the timeline. */
export interface ProjectClip {
  clipId: number
  /** seconds inside the clip */
  in: number
  out: number
  /** 1, 0.5 or 0.25 (slow motion) */
  speed: number
  fx?: PartFx
  /** loudness of the part's own sound, 0 to 1 (default 1) */
  volume?: number
}

/** A sound effect, made by FFmpeg from sine waves and noise (no files). */
export type SfxKind = 'whoosh' | 'boom' | 'riser' | 'fail'
export const SFX_KINDS: readonly SfxKind[] = ['whoosh', 'boom', 'riser', 'fail']
/** Where the moment of each effect lies inside it (seconds): a whoosh peaks, a riser ends, the others start. */
export const SFX_LEAD: Record<SfxKind, number> = { whoosh: 0.28, boom: 0, riser: 0.85, fail: 0 }

export interface SfxItem {
  id: string
  kind: SfxKind
  /** its moment on the timeline, seconds */
  at: number
  /** 0 to 1 */
  volume: number
}

export interface TextItem {
  id: string
  /** top / bottom = classic meme text (white, black outline, upper case), box = free text */
  kind: 'top' | 'bottom' | 'box'
  text: string
  /** centre of a box, as fractions of the picture (ignored for top and bottom) */
  x: number
  y: number
  /** font size as a fraction of the picture's height */
  size: number
  color: string
  /** when it shows, in timeline seconds (end null = to the end) */
  start: number
  end: number | null
  /** seconds to fade in and out (0 = none) */
  fade: number
  /** jumps in large and settles (the fade then only applies to the end) */
  pop?: boolean
}

export interface StickerItem {
  id: string
  /** an emoji of the built-in set ("emoji:1f451") or an imported picture (its path) */
  src: string
  x: number
  y: number
  /** width as a fraction of the picture's width */
  scale: number
  start: number
  end: number | null
}

/** Champion icon, K/D/A and result in a corner. */
export interface StatsOverlay {
  championId: number
  kda: [number, number, number]
  win: boolean
  corner: 'tl' | 'tr' | 'bl' | 'br'
}

export interface ProjectMusic {
  /** "builtin:nebula-drift" or the path of a file the user imported */
  file: string
  name: string
  /** where in the song to start, seconds */
  offset: number
  /** 0 to 1 */
  volume: number
  /** turn the game's sound down while the music plays */
  duck: boolean
  fadeIn: number
  fadeOut: number
  /**
   * The music gives way to the clips' sound: whenever the game or a voice is audible the music is
   * turned down, so it never covers what was said. (The opposite of `duck`.)
   */
  under?: boolean
  /** plays only in these stretches of the timeline ([start, end] seconds), fading in and out; none = all the way */
  windows?: [number, number][]
}

export type ExportPresetId = 'discord' | 'hq' | 'short' | 'gif' | 'webm'

export interface ExportOptions {
  preset: ExportPresetId
  /** Discord and GIF: stay below this size */
  targetMb: number
  gifFps: 10 | 15 | 20
  gifWidth: 480 | 640
  /** height of a 16:9 picture (the short side of the other formats); none = the preset's own (1080) */
  height?: ExportHeight | null
  /** H.264 instead of the best encoder, so the file plays on every phone and in every app */
  compat?: boolean
}

export const EXPORT_HEIGHTS = [480, 720, 1080, 1440] as const
export type ExportHeight = (typeof EXPORT_HEIGHTS)[number]

export interface EditProject {
  version: 1
  clips: ProjectClip[]
  crop: {
    aspect: Aspect
    /** where the crop window sits in the source, 0 (left / top) to 1 (right / bottom) */
    x: number
    y: number
  }
  texts: TextItem[]
  stickers: StickerItem[]
  overlays: { stats: StatsOverlay | null }
  music: ProjectMusic | null
  /** how part i + 1 follows part i (one entry less than clips) */
  transitions: Transition[]
  output: ExportOptions
  sfx?: SfxItem[]
  /** the finished sound is brought to one loudness (clips of different games sound alike) and limited */
  mix?: { normalize: boolean }
}

/** Discord's upload limit for everyone since August 2026 (boosted servers allow more). */
export const DISCORD_FREE_MB = 20
export const DEFAULT_EXPORT: ExportOptions = { preset: 'discord', targetMb: DISCORD_FREE_MB, gifFps: 15, gifWidth: 480 }

/** Seconds two parts overlap in a fade / a glitch. */
export const TRANSITION_SECONDS: Record<Transition, number> = { cut: 0, fade: 0.4, glitch: 0.25, flash: 0.24, whip: 0.2, zoom: 0.28 }
/** FFmpeg's xfade name of each transition. */
const XFADE: Record<Exclude<Transition, 'cut'>, string> = { fade: 'fade', glitch: 'pixelize', flash: 'fadewhite', whip: 'hblur', zoom: 'zoomin' }

export const BUILTIN_MUSIC = [
  { id: 'builtin:nebula-drift', name: 'Nebula Drift', file: 'music/nebula-drift.m4a', seconds: 24 },
  { id: 'builtin:pentakill-rush', name: 'Pentakill Rush', file: 'music/pentakill-rush.m4a', seconds: 27.4 },
  { id: 'builtin:victory-lap', name: 'Victory Lap', file: 'music/victory-lap.m4a', seconds: 17.5 }
] as const

/** The emoji stickers that come with the app (Twemoji, CC-BY 4.0); the name is the code point. */
export const EMOJI_STICKERS = [
  '1f451', '1f921', '1f525', '1f480', '1f602', '1f62d', '1f92f', '1f60e', '1fae1', '1f91d', '1f4af', '2b50',
  '1f3c6', '1f3af', '1f440', '1f9e0', '1f410', '1f691', '274c', '2705', '2753', '1f4a4', '1f37f', '1f4c9'
] as const

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2)
/** numbers in filter graphs: short, no exponent */
const n = (value: number): string => String(Math.round(value * 1000) / 1000)

/** A new project for one clip: the whole clip, 16:9, nothing on top. */
export function newProject(clipId: number, durationS: number): EditProject {
  return {
    version: 1,
    clips: [{ clipId, in: 0, out: Math.max(0.1, durationS), speed: 1 }],
    crop: { aspect: '16:9', x: 0.5, y: 0.5 },
    texts: [],
    stickers: [],
    overlays: { stats: null },
    music: null,
    transitions: [],
    output: { ...DEFAULT_EXPORT }
  }
}

/**
 * Makes a stored project safe to use: bounds, a transition between every two parts, no parts of
 * zero length. Returns null when it is not a project at all.
 */
export function normalizeProject(raw: unknown): EditProject | null {
  const project = raw as Partial<EditProject> | null
  if (!project || typeof project !== 'object' || !Array.isArray(project.clips)) return null
  const clips = project.clips
    .filter((part) => part && Number.isFinite(part.clipId) && Number.isFinite(part.in) && Number.isFinite(part.out))
    .map((part): ProjectClip => {
      const fx = normalizeFx(part.fx)
      const volume = Number.isFinite(part.volume) ? clamp(Number(part.volume), 0, 1) : 1
      return {
        clipId: Number(part.clipId),
        in: Math.max(0, part.in),
        out: Math.max(0, part.out),
        speed: (SPEEDS as readonly number[]).includes(part.speed) ? part.speed : 1,
        ...(fx ? { fx } : {}),
        ...(volume < 1 ? { volume } : {})
      }
    })
    .filter((part) => part.out - part.in >= 0.05)
  if (!clips.length) return null
  const aspect: Aspect = project.crop?.aspect === '9:16' || project.crop?.aspect === '1:1' ? project.crop.aspect : '16:9'
  const transitions = Array.from({ length: clips.length - 1 }, (_, i): Transition => {
    const wanted = project.transitions?.[i]
    return wanted && TRANSITIONS.includes(wanted) ? wanted : 'cut'
  })
  const sfx = Array.isArray(project.sfx)
    ? project.sfx
        .filter((item) => item && SFX_KINDS.includes(item.kind) && Number.isFinite(item.at))
        .slice(0, 64)
        .map((item, i) => ({ id: String(item.id ?? `sfx-${i}`), kind: item.kind, at: Math.max(0, item.at), volume: clamp(Number(item.volume) || 0, 0, 1) }))
    : []
  const output = { ...DEFAULT_EXPORT, ...project.output }
  return {
    version: 1,
    clips,
    crop: { aspect, x: clamp(Number(project.crop?.x ?? 0.5), 0, 1), y: clamp(Number(project.crop?.y ?? 0.5), 0, 1) },
    texts: Array.isArray(project.texts) ? project.texts.filter((text) => text && typeof text.text === 'string') : [],
    stickers: Array.isArray(project.stickers) ? project.stickers.filter((sticker) => sticker && typeof sticker.src === 'string') : [],
    overlays: { stats: project.overlays?.stats ?? null },
    music: project.music && typeof project.music.file === 'string' ? normalizeMusic(project.music) : null,
    transitions,
    output: {
      preset: (['discord', 'hq', 'short', 'gif', 'webm'] as const).includes(output.preset) ? output.preset : 'discord',
      targetMb: clamp(Number(output.targetMb) || DISCORD_FREE_MB, 1, 500),
      gifFps: output.gifFps === 10 || output.gifFps === 20 ? output.gifFps : 15,
      gifWidth: output.gifWidth === 640 ? 640 : 480,
      ...(EXPORT_HEIGHTS.includes(output.height as ExportHeight) ? { height: output.height as ExportHeight } : {}),
      ...(output.compat ? { compat: true } : {})
    },
    ...(sfx.length ? { sfx } : {}),
    ...(project.mix?.normalize ? { mix: { normalize: true } } : {})
  }
}

/** The effects of a part within their bounds; undefined when none is left. */
function normalizeFx(raw: PartFx | undefined): PartFx | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const fx: PartFx = {}
  const number = (value: unknown, min: number, max: number): number => (Number.isFinite(value) ? clamp(Number(value), min, max) : min)
  if (number(raw.zoom, 1, 2) > 1) fx.zoom = number(raw.zoom, 1, 2)
  if (number(raw.punch, 0, 0.5) > 0) fx.punch = number(raw.punch, 0, 0.5)
  if (number(raw.push, 0, 0.5) > 0) fx.push = number(raw.push, 0, 0.5)
  if (number(raw.shake, 0, 0.05) > 0) fx.shake = number(raw.shake, 0, 0.05)
  if (raw.flash) fx.flash = true
  if (number(raw.freeze, 0, 6) > 0) {
    fx.freeze = number(raw.freeze, 0, 6)
    if (raw.freezeGray) fx.freezeGray = true
  }
  if (number(raw.fadeOut, 0, 3) > 0) fx.fadeOut = number(raw.fadeOut, 0, 3)
  return Object.keys(fx).length ? fx : undefined
}

function normalizeMusic(music: ProjectMusic): ProjectMusic {
  const windows = Array.isArray(music.windows)
    ? music.windows
        .filter((window) => Array.isArray(window) && Number.isFinite(window[0]) && Number.isFinite(window[1]) && window[1] > window[0])
        .slice(0, 8)
        .map((window): [number, number] => [Math.max(0, window[0]), window[1]])
    : []
  const rest: ProjectMusic = { ...music }
  delete rest.windows
  delete rest.under
  return { ...rest, ...(music.under ? { under: true } : {}), ...(windows.length ? { windows } : {}) }
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

/** How long the moving picture of a part runs on the timeline (slow motion makes it longer). */
export const partMotion = (part: ProjectClip): number => Math.max(0, part.out - part.in) / (part.speed || 1)

/** How long a part runs on the timeline: its moving picture and the freeze frame after it. */
export const partDuration = (part: ProjectClip): number => partMotion(part) + (part.fx?.freeze ?? 0)

export interface TimelinePart {
  index: number
  part: ProjectClip
  /** when it starts and ends on the timeline; it overlaps the part before by `overlap` seconds */
  start: number
  end: number
  overlap: number
  transition: Transition
}

/** Where every part sits on the timeline. Fades and glitches overlap the two parts they join. */
export function timeline(project: Pick<EditProject, 'clips' | 'transitions'>): TimelinePart[] {
  const parts: TimelinePart[] = []
  let cursor = 0
  project.clips.forEach((part, index) => {
    const transition: Transition = index === 0 ? 'cut' : (project.transitions[index - 1] ?? 'cut')
    const length = partDuration(part)
    const previous = parts[index - 1]
    // never overlap more than half of either part
    const overlap = index === 0 ? 0 : Math.min(TRANSITION_SECONDS[transition], length / 2, (previous.end - previous.start) / 2)
    const start = cursor - overlap
    parts.push({ index, part, start, end: start + length, overlap, transition })
    cursor = start + length
  })
  return parts
}

export function projectDuration(project: Pick<EditProject, 'clips' | 'transitions'>): number {
  const parts = timeline(project)
  return parts.length ? parts[parts.length - 1].end : 0
}

/** The part under a timeline position and the position inside its clip (the later part during an overlap). */
export function partAt(project: Pick<EditProject, 'clips' | 'transitions'>, time: number): { part: TimelinePart; clipTime: number } | null {
  const parts = timeline(project)
  if (!parts.length) return null
  const found = [...parts].reverse().find((entry) => time >= entry.start) ?? parts[0]
  const local = clamp(time - found.start, 0, found.end - found.start)
  // during a freeze frame the clip stands on the part's last picture
  return { part: found, clipTime: Math.min(found.part.out, found.part.in + local * found.part.speed) }
}

/** Cuts the part under `time` in two. Returns the project unchanged when the cut would leave a sliver. */
export function splitAt(project: EditProject, time: number): EditProject {
  const hit = partAt(project, time)
  if (!hit) return project
  const { part, clipTime } = hit
  if (clipTime - part.part.in < 0.1 || part.part.out - clipTime < 0.1) return project
  const clips = [...project.clips]
  // what happens at the start stays with the first half, what happens at the end goes with the second
  const fx = part.part.fx ?? {}
  const atStart: PartFx = { zoom: fx.zoom, punch: fx.punch, shake: fx.shake, flash: fx.flash }
  const atEnd: PartFx = { zoom: fx.zoom, push: fx.push, freeze: fx.freeze, freezeGray: fx.freezeGray, fadeOut: fx.fadeOut }
  const withFx = (half: ProjectClip, own: PartFx): ProjectClip => {
    const kept = Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined && value !== false)) as PartFx
    const { fx: _fx, ...bare } = half
    return Object.keys(kept).length ? { ...bare, fx: kept } : bare
  }
  clips.splice(part.index, 1, withFx({ ...part.part, out: clipTime }, atStart), withFx({ ...part.part, in: clipTime }, atEnd))
  const transitions = [...project.transitions]
  transitions.splice(part.index, 0, 'cut')
  return { ...project, clips, transitions }
}

/** Removes a part (the last one stays) and the transition that led into it. */
export function removePart(project: EditProject, index: number): EditProject {
  if (project.clips.length <= 1 || !project.clips[index]) return project
  const clips = project.clips.filter((_, i) => i !== index)
  const transitions = project.transitions.filter((_, i) => i !== Math.max(0, index - 1))
  return { ...project, clips, transitions: transitions.slice(0, clips.length - 1) }
}

/** Appends a whole clip to the end (montage). */
export function appendClip(project: EditProject, clipId: number, durationS: number, transition: Transition = 'cut'): EditProject {
  return {
    ...project,
    clips: [...project.clips, { clipId, in: 0, out: Math.max(0.1, durationS), speed: 1 }],
    transitions: [...project.transitions, transition]
  }
}

/** Moves a part one place to the left (-1) or right (+1). */
export function movePart(project: EditProject, index: number, direction: -1 | 1): EditProject {
  const target = index + direction
  if (!project.clips[index] || !project.clips[target]) return project
  const clips = [...project.clips]
  ;[clips[index], clips[target]] = [clips[target], clips[index]]
  return { ...project, clips }
}

// ---------------------------------------------------------------------------
// Picture
// ---------------------------------------------------------------------------

const ASPECT_RATIO: Record<Aspect, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1 }

/** Output picture of a format with the given height of the short … long side. */
export function frameSize(aspect: Aspect, base: number): { width: number; height: number } {
  if (aspect === '16:9') return { width: even((base * 16) / 9), height: even(base) }
  if (aspect === '9:16') return { width: even(base), height: even((base * 16) / 9) }
  return { width: even(base), height: even(base) }
}

/**
 * The window of a source picture that a format shows: as large as fits, moved by the crop position.
 * Used by the preview (canvas) with real sizes; the export uses the same formula as an expression.
 */
export function cropRect(
  source: { width: number; height: number },
  crop: EditProject['crop']
): { x: number; y: number; width: number; height: number } {
  const ratio = ASPECT_RATIO[crop.aspect]
  const width = Math.min(source.width, source.height * ratio)
  const height = Math.min(source.height, source.width / ratio)
  return { x: (source.width - width) * clamp(crop.x, 0, 1), y: (source.height - height) * clamp(crop.y, 0, 1), width, height }
}

/**
 * Breaks a text into lines that fit: at most `maxChars` characters per line, at spaces where
 * possible. The preview and the export both use this, so they wrap the same way.
 */
export function wrapText(text: string, maxChars: number): string[] {
  const limit = Math.max(4, Math.floor(maxChars))
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      let rest = word
      // a word longer than a line is broken hard
      while (rest.length > limit) {
        if (line) lines.push(line)
        lines.push(rest.slice(0, limit))
        rest = rest.slice(limit)
        line = ''
      }
      if (!line) line = rest
      else if (line.length + 1 + rest.length <= limit) line += ` ${rest}`
      else {
        lines.push(line)
        line = rest
      }
    }
    lines.push(line)
  }
  return lines.length ? lines : ['']
}

/** Anton is a narrow face: a character is about 0.44 of the font size wide on average. */
export const FONT_CHAR_WIDTH = 0.44

export interface TextLayout {
  lines: string[]
  /** font size, outline width and line height in pixels */
  fontSize: number
  outline: number
  lineHeight: number
  /** centre of the block */
  centerX: number
  /** top edge of the block */
  top: number
  upper: boolean
}

/** Where a text goes in a picture of the given size. Shared by the preview and the export. */
export function layoutText(item: TextItem, frame: { width: number; height: number }): TextLayout {
  const meme = item.kind !== 'box'
  const fontSize = Math.max(8, Math.round(frame.height * clamp(item.size, 0.02, 0.3)))
  const text = meme ? item.text.toUpperCase() : item.text
  const lines = wrapText(text, (frame.width * 0.92) / (fontSize * FONT_CHAR_WIDTH))
  const lineHeight = Math.round(fontSize * 1.12)
  const block = lines.length * lineHeight
  const margin = Math.round(frame.height * 0.04)
  const top =
    item.kind === 'top'
      ? margin
      : item.kind === 'bottom'
        ? frame.height - margin - block
        : Math.round(clamp(item.y, 0, 1) * frame.height - block / 2)
  return {
    lines,
    fontSize,
    outline: Math.max(2, Math.round(fontSize * 0.07)),
    lineHeight,
    centerX: meme ? frame.width / 2 : Math.round(clamp(item.x, 0, 1) * frame.width),
    top: clamp(top, 0, Math.max(0, frame.height - block)),
    upper: meme
  }
}

/** Opacity of something that shows from `start` to `end` with a fade of `fade` seconds at both ends. */
export function fadeAlpha(time: number, start: number, end: number, fade: number): number {
  if (time < start || time > end) return 0
  if (!(fade > 0)) return 1
  return clamp(Math.min((time - start) / fade, (end - time) / fade), 0, 1)
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * Video bitrate in kbit/s so a file of `durationS` seconds stays below `targetMB` megabytes
 * (1 MB = 1024 × 1024 bytes, like Discord counts), with the sound at `audioKbps` and 4 % kept back
 * for the container. Never below 150 kbit/s.
 */
export function bitrateForSize(durationS: number, targetMB: number, audioKbps: number): number {
  const seconds = Math.max(1, durationS)
  const totalKbps = (targetMB * 1024 * 1024 * 8 * 0.96) / seconds / 1000
  return Math.max(150, Math.floor(totalKbps - audioKbps))
}

/** Upper bound for the Discord preset's video bitrate (kbit/s). */
export const MAX_SIZED_KBPS = 12_000

export interface ExportPlan {
  preset: ExportPresetId
  width: number
  height: number
  fps: number
  container: 'mp4' | 'webm' | 'gif'
  /** kbit/s when the file must fit a size, null for constant quality */
  videoKbps: number | null
  audioKbps: number
  aspect: Aspect
  /** constant quality of the encoder when no bitrate is set */
  quality: RecorderQuality
  /** constant quality, but never more than this many kbit/s (a chosen height: a fight full of effects must not make a huge file) */
  maxKbps?: number
}

/** Constant quality of an export by its height: a draft is small and quick, the large ones keep everything. */
const HEIGHT_QUALITY: Record<ExportHeight, RecorderQuality> = { 480: 'compact', 720: 'high', 1080: 'original', 1440: 'original' }
/** The most a picture of a height may take, kbit/s at 60 fps (480p at 30): about 11, 38, 75 and 120 MB per minute. */
const HEIGHT_MAX_KBPS: Record<ExportHeight, number> = { 480: 1500, 720: 5000, 1080: 10_000, 1440: 16_000 }

/**
 * Size, frame rate and bitrate of an export. The Discord preset works the bitrate out from the
 * length and drops to 720p (then 480p) when there are too few bits for 1080p. `height` makes the
 * other presets smaller or larger than 1080p (480p runs at 30 fps: a draft to look at the cut) and
 * is an upper bound for Discord.
 */
export function planExport(project: EditProject, options: ExportOptions = project.output): ExportPlan {
  const duration = projectDuration(project)
  const aspect: Aspect = options.preset === 'short' ? '9:16' : project.crop.aspect
  const height = options.height ?? null
  if (options.preset === 'gif') {
    const size = frameSize(aspect, aspect === '16:9' ? (options.gifWidth * 9) / 16 : options.gifWidth)
    return { preset: 'gif', ...size, fps: options.gifFps, container: 'gif', videoKbps: null, audioKbps: 0, aspect, quality: 'original' }
  }
  if (options.preset === 'discord') {
    const audioKbps = 128
    // short clips do not need the whole allowance: more than this is wasted on 1080p60
    const videoKbps = Math.min(MAX_SIZED_KBPS, bitrateForSize(duration, options.targetMb, audioKbps))
    const fits = videoKbps >= 4500 ? 1080 : videoKbps >= 1800 ? 720 : 480
    const base = height ? Math.min(fits, height) : fits
    return {
      preset: 'discord',
      ...frameSize(aspect, base),
      fps: videoKbps >= 1800 && (!height || height > 480) ? 60 : 30,
      container: 'mp4',
      videoKbps,
      audioKbps,
      aspect,
      quality: 'original'
    }
  }
  const base = height ?? 1080
  return {
    preset: options.preset,
    ...frameSize(aspect, base),
    fps: base <= 480 ? 30 : 60,
    container: options.preset === 'webm' ? 'webm' : 'mp4',
    videoKbps: null,
    audioKbps: base <= 480 ? 128 : 192,
    aspect,
    quality: HEIGHT_QUALITY[base],
    ...(height ? { maxKbps: HEIGHT_MAX_KBPS[height] } : {})
  }
}

/** Megabytes an export will have, roughly (null when it cannot be said, e.g. constant quality). */
export function estimateExportMb(project: EditProject, plan: ExportPlan): number | null {
  if (plan.videoKbps === null) return null
  return Math.round((((plan.videoKbps + plan.audioKbps) * 1000 * projectDuration(project)) / 8 / 1024 / 1024 / 0.96) * 10) / 10
}

/** What the exporter knows about the files a project uses. */
export interface ExportFiles {
  /** clip id → video file */
  clips: Record<number, string>
  /** clip ids whose file has a sound track */
  withAudio: number[]
  /** text id → UTF-8 file with the wrapped lines (drawtext reads it, so nothing has to be escaped) */
  texts: Record<string, string>
  /** sticker id → PNG; 'stats' → the stats overlay as a PNG at output size */
  images: Record<string, string>
  /** the music file (already resolved for built-in tracks), null without music */
  music: string | null
  /** Anton-Regular.ttf */
  font: string
  out: string
}

/** A path inside a filter description: forward slashes, drive colon and quotes escaped. */
export const filterPath = (path: string): string => `'${path.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")}'`

const atempo = (speed: number): string => (speed === 0.25 ? 'atempo=0.5,atempo=0.5' : speed === 0.5 ? 'atempo=0.5' : `atempo=${n(speed)}`)

/**
 * Parts that follow each other inside one clip (a jump cut, a stretch in slow motion) are read
 * from one input and split in the graph: a montage of ten clips opens ten files, not forty.
 */
export interface InputRun {
  clipId: number
  in: number
  out: number
  /** indices of the parts it feeds, in order */
  parts: number[]
}

export function inputRuns(clips: readonly ProjectClip[]): InputRun[] {
  const runs: InputRun[] = []
  clips.forEach((part, index) => {
    const last = runs[runs.length - 1]
    if (last && last.clipId === part.clipId && part.in >= last.out - 0.001) {
      last.out = part.out
      last.parts.push(index)
    } else runs.push({ clipId: part.clipId, in: part.in, out: part.out, parts: [index] })
  })
  return runs
}

/** The zoom of a part as a zoompan filter: steady zoom, punch-in, push-in and shake around the middle. */
function zoomFilter(part: ProjectClip, plan: ExportPlan): string | null {
  const fx = part.fx
  if (!fx || !((fx.zoom ?? 1) > 1 || fx.punch || fx.push || fx.shake)) return null
  const seconds = `on/${plan.fps}`
  const frames = Math.max(1, Math.round(partMotion(part) * plan.fps))
  // a shake needs a little room around the picture to move in
  const steady = Math.max((fx.zoom ?? 1) - 1, fx.shake ? fx.shake * 2.5 : 0)
  const zoom = `1+${n(steady)}` + (fx.punch ? `+${n(fx.punch)}*exp(-${seconds}*9)` : '') + (fx.push ? `+${n(fx.push)}*on/${frames}` : '')
  const x = '(iw-iw/zoom)/2' + (fx.shake ? `+iw*${n(fx.shake)}*exp(-${seconds}*6)*sin(${seconds}*71)` : '')
  const y = '(ih-ih/zoom)/2' + (fx.shake ? `+ih*${n(fx.shake)}*exp(-${seconds}*6)*sin(${seconds}*53+1)` : '')
  return `zoompan=z='${zoom}':x='${x}':y='${y}':d=1:s=${plan.width}x${plan.height}:fps=${plan.fps}`
}

/** One falling note of the "fail" effect: from `from` to `to` Hz, starting at `start` and `length` seconds long. */
function fallingNote(start: number, length: number, from: number, to: number): string {
  const local = `(t-${n(start)})`
  // phase of a tone whose pitch falls evenly
  const phase = `2*PI*(${n(from)}*${local}+${n((to - from) / (2 * length))}*${local}*${local})`
  const envelope = `between(t,${n(start)},${n(start + length)})*min(1,${local}*40)*min(1,(${n(start + length)}-t)*9)`
  return `${envelope}*(sin(${phase})+0.5*sin(2*${phase})+0.3*sin(3*${phase}))`
}

/** The source of a sound effect: a few filters that make it out of nothing (mono, 48 kHz). */
export function sfxSource(kind: SfxKind): string {
  switch (kind) {
    case 'whoosh':
      // pink noise that swells and goes: air moving past
      return 'anoisesrc=r=48000:c=pink:a=0.9:d=0.5:seed=11,highpass=f=700,lowpass=f=7000,afade=t=in:st=0:d=0.28:curve=cub,afade=t=out:st=0.28:d=0.22'
    case 'boom':
      // a sine that drops from 112 to 42 Hz and rings out: the hit under a punch-in
      return "aevalsrc=exprs='sin(2*PI*(42*t+3.9*(1-exp(-18*t))))*exp(-4*t)':s=48000:d=1.1,afade=t=out:st=0.9:d=0.2"
    case 'riser':
      // hiss that grows and stops dead: the breath before the slow motion
      return 'anoisesrc=r=48000:c=white:a=0.6:d=0.9:seed=5,highpass=f=1800,afade=t=in:st=0:d=0.85:curve=cub,afade=t=out:st=0.85:d=0.05'
    case 'fail':
      // two notes falling, the second longer and lower: "womp womp"
      return `aevalsrc=exprs='0.5*(${fallingNote(0, 0.34, 196, 180)}+${fallingNote(0.42, 0.7, 165, 120)})':s=48000:d=1.2,lowpass=f=1500`
  }
}

/** Loudness of the music over time when it only plays in some stretches: up inside a window, faded at its edges. */
function windowsVolume(windows: readonly [number, number][], level: number): string {
  const gates = windows.map(([start, end]) => {
    const fade = Math.min(0.6, (end - start) / 2)
    return `clip(min((t-${n(start)})/${n(fade)},(${n(end)}-t)/${n(fade)}),0,1)`
  })
  const any = gates.reduce((all, gate) => `max(${all},${gate})`)
  return `volume='${n(level)}*${any}':eval=frame`
}

/**
 * The filter graph of a project: every part trimmed, slowed, cropped and scaled (zoomed, frozen,
 * flashed where it says so), the parts joined (concat for cuts, xfade for the transitions), texts
 * drawn, stickers and the stats overlay laid on top, music and sound effects mixed in. Returns the
 * graph, the inputs it reads and the labels of its outputs.
 */
export function buildFilterGraph(
  project: EditProject,
  plan: ExportPlan,
  files: ExportFiles
): { inputs: string[][]; graph: string[]; video: string; audio: string | null; duration: number } {
  const parts = timeline(project)
  const duration = projectDuration(project)
  const inputs: string[][] = []
  const graph: string[] = []
  const crop = { ...project.crop, aspect: plan.aspect }
  const ratio = n(ASPECT_RATIO[crop.aspect])
  const wantAudio = plan.container !== 'gif'

  // --- the inputs: one per run of parts, cut by seeking ---
  const runs = inputRuns(project.clips)
  runs.forEach((run, input) => {
    inputs.push(['-ss', n(run.in), '-t', n(run.out - run.in + 0.5), '-i', files.clips[run.clipId]])
    if (run.parts.length === 1) return
    graph.push(`[${input}:v]split=${run.parts.length}${run.parts.map((index) => `[sv${index}]`).join('')}`)
    if (wantAudio && files.withAudio.includes(run.clipId))
      graph.push(`[${input}:a]asplit=${run.parts.length}${run.parts.map((index) => `[sa${index}]`).join('')}`)
  })

  // --- every part: trimmed exactly, then made into a picture of the output's size ---
  parts.forEach(({ part }, i) => {
    const input = runs.findIndex((run) => run.parts.includes(i))
    const run = runs[input]
    const single = run.parts.length === 1
    const length = part.out - part.in
    const motion = partMotion(part)
    const total = partDuration(part)
    const fx = part.fx ?? {}
    const fadeOut = fx.fadeOut ? Math.min(fx.fadeOut, total / 2) : 0
    const after =
      (fx.freeze ? `tpad=stop_mode=clone:stop_duration=${n(fx.freeze)},` : '') +
      (fx.freeze && fx.freezeGray ? `hue=s=0:enable='gte(t,${n(motion)})',` : '') +
      (fx.flash ? 'fade=t=in:st=0:d=0.2:color=white,' : '') +
      (fadeOut ? `fade=t=out:st=${n(total - fadeOut)}:d=${n(fadeOut)},` : '')
    graph.push(
      (single ? `[${input}:v]trim=duration=${n(length)}` : `[sv${i}]trim=start=${n(part.in - run.in)}:end=${n(part.out - run.in)}`) +
        `,setpts=(PTS-STARTPTS)/${n(part.speed)},fps=${plan.fps},` +
        `crop=w='min(iw,ih*${ratio})':h='min(ih,iw/${ratio})':x='(iw-ow)*${n(crop.x)}':y='(ih-oh)*${n(crop.y)}',` +
        `${zoomFilter(part, plan) ?? `scale=${plan.width}:${plan.height}:flags=bicubic`},setsar=1,${after}format=yuv420p,settb=AVTB[v${i}]`
    )
    if (!wantAudio) return
    if (!files.withAudio.includes(part.clipId)) {
      graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${n(total)}[a${i}]`)
      return
    }
    const volume = part.volume ?? 1
    graph.push(
      (single ? `[${input}:a]atrim=duration=${n(length)}` : `[sa${i}]atrim=start=${n(part.in - run.in)}:end=${n(part.out - run.in)}`) +
        `,asetpts=PTS-STARTPTS,${atempo(part.speed)},aresample=48000,aformat=channel_layouts=stereo` +
        (volume < 1 ? `,volume=${n(volume)}` : '') +
        (fx.freeze ? `,apad=pad_dur=${n(fx.freeze)}` : '') +
        (fadeOut ? `,afade=t=out:st=${n(total - fadeOut)}:d=${n(fadeOut)}` : '') +
        `[a${i}]`
    )
  })

  // --- join the parts ---
  let video = 'v0'
  let audio = wantAudio ? 'a0' : null
  for (let i = 1; i < parts.length; i++) {
    const { transition, overlap, start } = parts[i]
    if (transition === 'cut' || overlap <= 0) {
      graph.push(`[${video}][v${i}]concat=n=2:v=1:a=0[vj${i}]`)
      if (audio) graph.push(`[${audio}][a${i}]concat=n=2:v=0:a=1[aj${i}]`)
    } else {
      // xfade starts `overlap` before the end of what was joined so far
      graph.push(`[${video}][v${i}]xfade=transition=${XFADE[transition]}:duration=${n(overlap)}:offset=${n(start)}[vj${i}]`)
      if (audio) graph.push(`[${audio}][a${i}]acrossfade=d=${n(overlap)}:c1=tri:c2=tri[aj${i}]`)
    }
    video = `vj${i}`
    if (audio) audio = `aj${i}`
  }

  // --- texts (drawtext reads the wrapped lines from a file) ---
  const frame = { width: plan.width, height: plan.height }
  project.texts.forEach((item, i) => {
    const file = files.texts[item.id]
    if (!file || !item.text.trim()) return
    const layout = layoutText(item, frame)
    const start = Math.max(0, item.start)
    const end = Math.min(duration, item.end ?? duration)
    const fade = Math.min(Math.max(0, item.fade), (end - start) / 2)
    // a pop is there at once (large, then settling) and only fades out
    const alpha =
      fade > 0
        ? item.pop
          ? `:alpha='max(0,min(1,(${n(end)}-t)/${n(fade)}))'`
          : `:alpha='max(0,min(1,min((t-${n(start)})/${n(fade)},(${n(end)}-t)/${n(fade)})))'`
        : ''
    const size = item.pop ? `'${layout.fontSize}*(1+0.55*exp(-13*max(t-${n(start)},0)))'` : String(layout.fontSize)
    // a text that changes size stays centred on the middle of its block
    const y = item.pop ? `${Math.round(layout.top + (layout.lines.length * layout.lineHeight) / 2)}-text_h/2` : String(layout.top)
    graph.push(
      `[${video}]drawtext=fontfile=${filterPath(files.font)}:textfile=${filterPath(file)}:fontsize=${size}:` +
        `fontcolor=${item.kind === 'box' ? item.color.replace('#', '0x') : 'white'}:borderw=${layout.outline}:bordercolor=black:` +
        `line_spacing=${layout.lineHeight - layout.fontSize}:text_align=C:x=${Math.round(layout.centerX)}-text_w/2:y=${y}:` +
        `enable='between(t,${n(start)},${n(end)})'${alpha}[vt${i}]`
    )
    video = `vt${i}`
  })

  // --- stickers and the stats overlay: pictures on top ---
  let next = inputs.length
  const overlay = (id: string, x: string, y: string, scale: string | null, start: number, end: number): void => {
    const file = files.images[id]
    if (!file) return
    const index = next++
    inputs.push(['-loop', '1', '-t', n(duration), '-i', file])
    const source = scale ? `ov${index}` : `${index}:v`
    if (scale) graph.push(`[${index}:v]scale=${scale}:-1[ov${index}]`)
    graph.push(`[${video}][${source}]overlay=x=${x}:y=${y}:enable='between(t,${n(start)},${n(end)})'[vo${index}]`)
    video = `vo${index}`
  }
  for (const sticker of project.stickers) {
    const width = even(plan.width * clamp(sticker.scale, 0.02, 1))
    overlay(
      sticker.id,
      `${Math.round(clamp(sticker.x, 0, 1) * plan.width)}-w/2`,
      `${Math.round(clamp(sticker.y, 0, 1) * plan.height)}-h/2`,
      String(width),
      Math.max(0, sticker.start),
      Math.min(duration, sticker.end ?? duration)
    )
  }
  // the stats overlay is drawn by the window at output size, so it only has to be laid on top
  if (project.overlays.stats) overlay('stats', '0', '0', null, 0, duration)
  // drawtext and overlay make FFmpeg choose 4:4:4 for the whole video, which phones and Discord do not play
  if (plan.container !== 'gif') {
    graph.push(`[${video}]format=yuv420p[vout]`)
    video = 'vout'
  }

  // --- music and sound effects ---
  const mix: string[] = audio ? [audio] : []
  if (audio && project.music && files.music) {
    const music = project.music
    const index = next++
    inputs.push(['-stream_loop', '-1', '-ss', n(Math.max(0, music.offset)), '-i', files.music])
    const fadeOut = Math.min(Math.max(0, music.fadeOut), duration / 2)
    const fadeIn = Math.min(Math.max(0, music.fadeIn), duration / 2)
    const level = clamp(music.volume, 0, 1)
    graph.push(
      `[${index}:a]atrim=duration=${n(duration)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,` +
        (music.windows?.length ? windowsVolume(music.windows, level) : `volume=${n(level)}`) +
        (fadeIn > 0 ? `,afade=t=in:st=0:d=${n(fadeIn)}` : '') +
        (fadeOut > 0 ? `,afade=t=out:st=${n(duration - fadeOut)}:d=${n(fadeOut)}` : '') +
        '[mus]'
    )
    if (music.under) {
      // the clips' sound is the side chain: while the game or a voice is audible, the music is turned down
      graph.push(`[${audio}]asplit=2[game][gamekey]`)
      graph.push('[mus][gamekey]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=450[musmix]')
      mix.splice(0, 1, 'game', 'musmix')
    } else if (music.duck) {
      // the music is the side chain: while it plays, the game's sound is turned down
      graph.push('[mus]asplit=2[musmix][muskey]')
      graph.push(`[${audio}][muskey]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=350[game]`)
      mix.splice(0, 1, 'game', 'musmix')
    } else mix.push('mus')
  }
  if (audio)
    (project.sfx ?? []).forEach((item, i) => {
      const at = item.at - SFX_LEAD[item.kind]
      if (!(item.volume > 0) || at >= duration) return
      graph.push(
        `${sfxSource(item.kind)},aformat=sample_rates=48000:channel_layouts=stereo,volume=${n(clamp(item.volume, 0, 1))},` +
          `adelay=${Math.max(0, Math.round(at * 1000))}:all=1[sfx${i}]`
      )
      mix.push(`sfx${i}`)
    })
  if (audio && mix.length > 1) {
    graph.push(`${mix.map((label) => `[${label}]`).join('')}amix=inputs=${mix.length}:duration=first:normalize=0[amix]`)
    audio = 'amix'
  }
  if (audio && project.mix?.normalize) {
    // one loudness for the whole video, and nothing above full scale after the mix
    graph.push(`[${audio}]loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000,alimiter=limit=0.94:level=0[amaster]`)
    audio = 'amaster'
  }
  return { inputs, graph, video, audio, duration }
}

/** Bitrate options of each vendor's encoder for a file that must fit a size. */
function bitrateArgs(encoder: EncoderInfo, kbps: number, fps: number): string[] {
  const rate = [`-b:v`, `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-g', String(fps * 2)]
  switch (encoder.vendor) {
    case 'nvenc':
      return ['-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', ...rate]
    case 'amf':
      return ['-usage', 'transcoding', '-quality', 'quality', '-rc', 'vbr_peak', ...rate]
    case 'qsv':
      return ['-preset', 'slow', ...rate]
  }
}

/**
 * The FFmpeg call that exports a project as a video. `encoder` is the hardware encoder to use
 * (H.264 for Discord so it plays everywhere, the best one otherwise); for WebM without an AV1
 * hardware encoder pass null and VP9 is used. For GIFs see ffmpegGifArgs.
 */
export function ffmpegExportArgs(project: EditProject, plan: ExportPlan, files: ExportFiles, encoder: EncoderInfo | null): string[] {
  const { inputs, graph, video, audio } = buildFilterGraph(project, plan, files)
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-progress', 'pipe:1', '-nostats', ...inputs.flat()]
  args.push('-filter_complex', graph.join(';'), '-map', `[${video}]`)
  if (audio) args.push('-map', `[${audio}]`)
  if (plan.container === 'webm' && (!encoder || encoder.codec !== 'av1')) {
    // no AV1 hardware encoder: VP9 on the CPU (exports never run during a game)
    args.push('-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-cpu-used', '4', '-g', String(plan.fps * 2))
  } else if (encoder) {
    args.push('-c:v', encoder.id, ...(plan.videoKbps !== null ? bitrateArgs(encoder, plan.videoKbps, plan.fps) : encoderArgs(encoder, plan.quality, plan.fps * 2)))
    // AMD's constant quality mode has no ceiling of its own; the others take one
    if (plan.videoKbps === null && plan.maxKbps && encoder.vendor !== 'amf') args.push('-maxrate', `${plan.maxKbps}k`, '-bufsize', `${plan.maxKbps * 2}k`)
  } else throw new Error('No hardware encoder for the export.')
  if (audio) args.push('-c:a', plan.container === 'webm' ? 'libopus' : 'aac', '-b:a', `${plan.audioKbps}k`, '-ac', '2')
  if (plan.container === 'mp4') args.push('-movflags', '+faststart')
  args.push('-shortest', files.out)
  return args
}

/**
 * A GIF in two passes: the first works out the best 256 colours for this clip (palettegen), the
 * second draws the GIF with them (paletteuse). `palette` is where the palette picture goes.
 */
export function ffmpegGifArgs(project: EditProject, plan: ExportPlan, files: ExportFiles, palette: string): { palette: string[]; encode: string[] } {
  const { inputs, graph, video } = buildFilterGraph(project, plan, files)
  const head = ['-hide_banner', '-loglevel', 'error', '-y']
  return {
    palette: [...head, ...inputs.flat(), '-filter_complex', [...graph, `[${video}]palettegen=stats_mode=diff[pal]`].join(';'), '-map', '[pal]', '-frames:v', '1', '-update', '1', palette],
    encode: [
      ...head,
      '-progress',
      'pipe:1',
      '-nostats',
      ...inputs.flat(),
      '-i',
      palette,
      '-filter_complex',
      [...graph, `[${video}][${inputs.length}:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[gif]`].join(';'),
      '-map',
      '[gif]',
      '-loop',
      '0',
      files.out
    ]
  }
}

/** A GIF that came out too large: the next smaller setting to try (narrower first, then fewer frames), null when there is none. */
export function smallerGif(options: ExportOptions): ExportOptions | null {
  if (options.gifWidth === 640) return { ...options, gifWidth: 480 }
  if (options.gifFps === 20) return { ...options, gifFps: 15 }
  if (options.gifFps === 15) return { ...options, gifFps: 10 }
  return null
}

/** Seconds done so far from a block of FFmpeg's `-progress` output. */
export function parseProgress(chunk: string): number | null {
  const matches = [...chunk.matchAll(/out_time_(?:us|ms)=(\d+)/g)]
  return matches.length ? Number(matches[matches.length - 1][1]) / 1_000_000 : null
}
