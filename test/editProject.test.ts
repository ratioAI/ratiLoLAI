import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EXPORT,
  appendClip,
  bitrateForSize,
  buildFilterGraph,
  cropRect,
  estimateExportMb,
  fadeAlpha,
  ffmpegExportArgs,
  ffmpegGifArgs,
  filterPath,
  frameSize,
  layoutText,
  movePart,
  newProject,
  normalizeProject,
  parseProgress,
  partAt,
  planExport,
  projectDuration,
  removePart,
  smallerGif,
  splitAt,
  timeline,
  wrapText,
  type EditProject,
  type ExportFiles
} from '../src/shared/editProject'
import { encoderById } from '../src/shared/recorder'

const files: ExportFiles = {
  clips: { 1: 'C:/clips/a.mp4', 2: 'C:/clips/b.mp4' },
  withAudio: [1],
  texts: { top: 'C:/tmp/top.txt', box: 'C:/tmp/box.txt' },
  images: { crown: 'C:/tmp/crown.png', stats: 'C:/tmp/stats.png' },
  music: 'C:/music/song.mp3',
  font: 'C:\\Program Files\\ratioAI\\resources\\fonts\\Anton-Regular.ttf',
  out: 'C:/clips/exports/out.mp4'
}

/** Two parts of clip 1 (the second in slow motion), then clip 2 with a fade; text, sticker, stats, music. */
function montage(): EditProject {
  let project = newProject(1, 20)
  project = splitAt(project, 8)
  project.clips[1] = { ...project.clips[1], out: 12, speed: 0.5 }
  project = appendClip(project, 2, 10, 'fade')
  project.texts = [
    { id: 'top', kind: 'top', text: 'pentakill', x: 0.5, y: 0.5, size: 0.09, color: '#ffffff', start: 0, end: null, fade: 0 },
    { id: 'box', kind: 'box', text: 'watch the Lux', x: 0.25, y: 0.7, size: 0.05, color: '#ffe66d', start: 2, end: 9, fade: 0.5 }
  ]
  project.stickers = [{ id: 'crown', src: 'emoji:1f451', x: 0.8, y: 0.2, scale: 0.12, start: 1, end: 6 }]
  project.overlays.stats = { championId: 99, kda: [12, 3, 9], win: true, corner: 'tl' }
  project.music = { file: 'C:/music/song.mp3', name: 'song', offset: 12, volume: 0.6, duck: true, fadeIn: 1, fadeOut: 2 }
  return project
}

describe('timeline', () => {
  it('starts as the whole clip', () => {
    const project = newProject(7, 30)
    expect(project.clips).toEqual([{ clipId: 7, in: 0, out: 30, speed: 1 }])
    expect(projectDuration(project)).toBe(30)
    expect(project.output).toEqual(DEFAULT_EXPORT)
  })

  it('slow motion makes a part longer and fades overlap', () => {
    const project = montage()
    const parts = timeline(project)
    // 8 s, then 4 s at half speed = 8 s, then 10 s that overlaps 0.4 s
    expect(parts.map((entry) => [entry.start, entry.end])).toEqual([
      [0, 8],
      [8, 16],
      [15.6, 25.6]
    ])
    expect(projectDuration(project)).toBeCloseTo(25.6)
    expect(partAt(project, 10)).toMatchObject({ clipTime: 9, part: { index: 1 } })
    expect(partAt(project, 15.8)?.part.index).toBe(2)
    expect(partAt(project, 999)?.part.index).toBe(2)
  })

  it('splits, removes and moves parts and keeps one transition between every two', () => {
    let project = newProject(1, 20)
    project = splitAt(project, 5)
    project = splitAt(project, 12)
    expect(project.clips.map((part) => [part.in, part.out])).toEqual([
      [0, 5],
      [5, 12],
      [12, 20]
    ])
    expect(project.transitions).toEqual(['cut', 'cut'])
    // a cut that would leave a sliver does nothing
    expect(splitAt(project, 5.05)).toBe(project)
    project.transitions = ['fade', 'glitch']
    const removed = removePart(project, 1)
    expect(removed.clips.map((part) => part.in)).toEqual([0, 12])
    expect(removed.transitions).toEqual(['glitch'])
    expect(removePart(newProject(1, 5), 0).clips).toHaveLength(1)
    expect(movePart(project, 0, 1).clips.map((part) => part.in)).toEqual([5, 0, 12])
    expect(movePart(project, 0, -1)).toBe(project)
  })

  it('repairs stored projects', () => {
    expect(normalizeProject(null)).toBeNull()
    expect(normalizeProject({ clips: [] })).toBeNull()
    const repaired = normalizeProject({
      clips: [
        { clipId: 1, in: 0, out: 5, speed: 3 },
        { clipId: 1, in: 5, out: 5.01, speed: 1 },
        { clipId: 2, in: 0, out: 4, speed: 0.25 }
      ],
      crop: { aspect: 'cinema', x: 7, y: -1 },
      transitions: ['wipe'],
      output: { preset: 'tiktok', targetMb: 0, gifFps: 99 }
    })!
    expect(repaired.clips).toEqual([
      { clipId: 1, in: 0, out: 5, speed: 1 },
      { clipId: 2, in: 0, out: 4, speed: 0.25 }
    ])
    expect(repaired.crop).toEqual({ aspect: '16:9', x: 1, y: 0 })
    expect(repaired.transitions).toEqual(['cut'])
    expect(repaired.output).toEqual({ preset: 'discord', targetMb: 20, gifFps: 15, gifWidth: 480 })
    expect(normalizeProject(JSON.parse(JSON.stringify(montage())))).toEqual(montage())
  })
})

describe('picture', () => {
  it('sizes the three formats', () => {
    expect(frameSize('16:9', 1080)).toEqual({ width: 1920, height: 1080 })
    expect(frameSize('9:16', 1080)).toEqual({ width: 1080, height: 1920 })
    expect(frameSize('1:1', 1080)).toEqual({ width: 1080, height: 1080 })
  })

  it('crops the largest window of the format and moves it', () => {
    const source = { width: 1920, height: 1080 }
    expect(cropRect(source, { aspect: '16:9', x: 0.5, y: 0.5 })).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(cropRect(source, { aspect: '9:16', x: 0.5, y: 0.5 })).toEqual({ x: 656.25, y: 0, width: 607.5, height: 1080 })
    expect(cropRect(source, { aspect: '9:16', x: 1, y: 0 }).x).toBe(1312.5)
    expect(cropRect(source, { aspect: '1:1', x: 0, y: 0.5 })).toEqual({ x: 0, y: 0, width: 1080, height: 1080 })
  })

  it('wraps text at spaces and breaks words that are too long', () => {
    expect(wrapText('zero ten powerspike incoming', 12)).toEqual(['zero ten', 'powerspike', 'incoming'])
    expect(wrapText('aaaaaaaaaaaaaaaaaaaa b', 8)).toEqual(['aaaaaaaa', 'aaaaaaaa', 'aaaa b'])
    expect(wrapText('one\ntwo', 20)).toEqual(['one', 'two'])
    expect(wrapText('', 10)).toEqual([''])
  })

  it('lays out meme text at the top and bottom in upper case and boxes where they were put', () => {
    const frame = { width: 1920, height: 1080 }
    const base = { id: 't', text: 'pentakill', x: 0.25, y: 0.5, size: 0.1, color: '#fff', start: 0, end: null, fade: 0 }
    const top = layoutText({ ...base, kind: 'top' }, frame)
    expect(top).toMatchObject({ lines: ['PENTAKILL'], fontSize: 108, centerX: 960, top: 43, upper: true })
    const bottom = layoutText({ ...base, kind: 'bottom' }, frame)
    expect(bottom.top).toBe(1080 - 43 - bottom.lineHeight)
    const box = layoutText({ ...base, kind: 'box' }, frame)
    expect(box).toMatchObject({ lines: ['pentakill'], centerX: 480, upper: false })
    expect(box.top).toBe(Math.round(540 - box.lineHeight / 2))
  })

  it('fades in and out', () => {
    expect(fadeAlpha(1, 2, 8, 1)).toBe(0)
    expect(fadeAlpha(2.5, 2, 8, 1)).toBe(0.5)
    expect(fadeAlpha(5, 2, 8, 1)).toBe(1)
    expect(fadeAlpha(7.75, 2, 8, 1)).toBe(0.25)
    expect(fadeAlpha(5, 2, 8, 0)).toBe(1)
  })
})

describe('bitrateForSize', () => {
  it('fits the file into the size with the sound and a reserve', () => {
    // 30 s into 20 MB: 20 MiB * 8 * 0.96 / 30 s = 5368 kbit/s in total
    expect(bitrateForSize(30, 20, 128)).toBe(5240)
    const kbps = bitrateForSize(90, 20, 128)
    expect(((kbps + 128) * 1000 * 90) / 8).toBeLessThan(20 * 1024 * 1024)
    expect(bitrateForSize(60, 100, 128)).toBeGreaterThan(bitrateForSize(60, 20, 128) * 4)
  })

  it('never goes below a floor, even for very long clips', () => {
    expect(bitrateForSize(3600, 20, 128)).toBe(150)
    expect(bitrateForSize(0, 20, 128)).toBeGreaterThan(100_000)
  })
})

describe('export plans', () => {
  it('Discord: 1080p60 for short clips, 720p and 480p as the bits get fewer', () => {
    const plan = (seconds: number, targetMb = 20) => planExport(newProject(1, seconds), { ...DEFAULT_EXPORT, targetMb })
    expect(plan(20)).toMatchObject({ width: 1920, height: 1080, fps: 60, container: 'mp4' })
    // a very short clip does not use the whole 20 MB
    expect(plan(5).videoKbps).toBe(12_000)
    expect(estimateExportMb(newProject(1, 5), plan(5))).toBeLessThan(8)
    expect(plan(60)).toMatchObject({ width: 1280, height: 720, fps: 60 })
    expect(plan(180)).toMatchObject({ width: 854, height: 480, fps: 30 })
    // a boosted server: 100 MB keeps 1080p for a minute
    expect(plan(60, 100)).toMatchObject({ width: 1920, height: 1080 })
    const project = newProject(1, 60)
    expect(estimateExportMb(project, plan(60))).toBeLessThanOrEqual(20)
    expect(estimateExportMb(project, plan(60))).toBeGreaterThan(19)
  })

  it('a height makes the export smaller or larger: 480p is a quick draft, Discord takes it as an upper bound', () => {
    const project = newProject(1, 30)
    const hq = (height: 480 | 720 | 1080 | 1440) => planExport(project, { ...DEFAULT_EXPORT, preset: 'hq', height })
    expect(hq(480)).toMatchObject({ width: 854, height: 480, fps: 30, quality: 'compact', audioKbps: 128 })
    expect(hq(720)).toMatchObject({ width: 1280, height: 720, fps: 60, quality: 'high' })
    expect(hq(1440)).toMatchObject({ width: 2560, height: 1440, fps: 60, quality: 'original' })
    expect(planExport({ ...project, crop: { aspect: '9:16', x: 0.5, y: 0.5 } }, { ...DEFAULT_EXPORT, preset: 'hq', height: 720 })).toMatchObject({ width: 720, height: 1280 })
    // 20 s fit 1080p into 20 MB, but 720p was asked for; a height above what fits changes nothing
    expect(planExport(newProject(1, 20), { ...DEFAULT_EXPORT, height: 720 })).toMatchObject({ width: 1280, height: 720, fps: 60 })
    expect(planExport(newProject(1, 180), { ...DEFAULT_EXPORT, height: 1440 })).toMatchObject({ width: 854, height: 480 })
    expect(planExport(newProject(1, 20), { ...DEFAULT_EXPORT, height: 480 })).toMatchObject({ height: 480, fps: 30 })
    // the encoder gets the quality of the height
    const args = ffmpegExportArgs(project, hq(480), files, encoderById('h264_nvenc'))
    expect(args.slice(args.indexOf('-cq'), args.indexOf('-cq') + 2)).toEqual(['-cq', '26'])
    // … and a ceiling, so a fight full of effects does not make a huge file; without a height nothing changes
    expect(args.join(' ')).toContain('-maxrate 1500k -bufsize 3000k')
    expect(hq(1080).maxKbps).toBe(10_000)
    expect(ffmpegExportArgs(project, planExport(project, { ...DEFAULT_EXPORT, preset: 'hq' }), files, encoderById('h264_nvenc'))).not.toContain('-maxrate')
  })

  it('the other presets', () => {
    const project = newProject(1, 30)
    expect(planExport(project, { ...DEFAULT_EXPORT, preset: 'hq' })).toMatchObject({ width: 1920, height: 1080, videoKbps: null, container: 'mp4' })
    expect(planExport(project, { ...DEFAULT_EXPORT, preset: 'short' })).toMatchObject({ width: 1080, height: 1920, aspect: '9:16' })
    expect(planExport(project, { ...DEFAULT_EXPORT, preset: 'webm' })).toMatchObject({ container: 'webm' })
    expect(planExport(project, { ...DEFAULT_EXPORT, preset: 'gif', gifWidth: 640, gifFps: 20 })).toMatchObject({ width: 640, height: 360, fps: 20, container: 'gif', audioKbps: 0 })
    expect(planExport({ ...project, crop: { aspect: '1:1', x: 0.5, y: 0.5 } }, { ...DEFAULT_EXPORT, preset: 'gif' })).toMatchObject({ width: 480, height: 480 })
    expect(smallerGif({ ...DEFAULT_EXPORT, preset: 'gif', gifWidth: 640, gifFps: 20 })).toMatchObject({ gifWidth: 480, gifFps: 20 })
    expect(smallerGif({ ...DEFAULT_EXPORT, preset: 'gif', gifWidth: 480, gifFps: 10 })).toBeNull()
  })
})

describe('ffmpegExportArgs', () => {
  it('builds the filter graph of a montage with text, sticker, stats and ducked music', () => {
    const project = montage()
    const plan = planExport(project, { ...DEFAULT_EXPORT, preset: 'hq' })
    expect(buildFilterGraph(project, plan, files)).toMatchSnapshot()
  })

  it('Discord preset: H.264 hardware encoder at the worked-out bitrate', () => {
    const project = montage()
    const plan = planExport(project)
    const args = ffmpegExportArgs(project, plan, files, encoderById('h264_nvenc'))
    expect(args).toMatchSnapshot()
    expect(args.join(' ')).toContain(`-b:v ${plan.videoKbps}k`)
    expect(args.join(' ')).toContain('-movflags +faststart')
  })

  it('a cutter project: jump cuts from one input, zoom, freeze frame, flash, pop text, sound effects, music behind the clips', () => {
    const project = normalizeProject({
      ...newProject(1, 20),
      clips: [
        { clipId: 1, in: 2, out: 5, speed: 1, fx: { punch: 0.12, flash: true } },
        { clipId: 1, in: 8, out: 10, speed: 0.5, fx: { zoom: 1.08, push: 0.08 }, volume: 0.35 },
        { clipId: 1, in: 10, out: 12, speed: 1, fx: { shake: 0.01, freeze: 1.5, freezeGray: true, fadeOut: 0.5 } },
        { clipId: 2, in: 0, out: 4, speed: 1 }
      ],
      transitions: ['cut', 'cut', 'whip'],
      texts: [{ id: 'box', kind: 'box', text: 'TACTICAL FEED', x: 0.5, y: 0.3, size: 0.09, color: '#f2c14e', start: 9, end: 10.5, fade: 0.2, pop: true }],
      music: { file: 'C:/music/song.mp3', name: 'song', offset: 0, volume: 0.2, duck: false, fadeIn: 0, fadeOut: 1, under: true, windows: [[0, 3], [10, 14]] },
      sfx: [
        { id: 'a', kind: 'boom', at: 7, volume: 0.8 },
        { id: 'b', kind: 'whoosh', at: 12.4, volume: 0.5 },
        { id: 'c', kind: 'fail', at: 400, volume: 0.5 }
      ],
      mix: { normalize: true }
    })!
    // the freeze frame counts: 3 + 4 + (2 + 1.5) + 4 − the whip's overlap
    expect(projectDuration(project)).toBeCloseTo(14.3, 5)
    const { inputs, graph, video, audio } = buildFilterGraph(project, planExport(project, { ...DEFAULT_EXPORT, preset: 'hq', height: 720 }), files)
    const all = graph.join(';')
    // three parts of clip 1 are read once and split; clip 2 and the music are the other inputs
    expect(inputs).toEqual([
      ['-ss', '2', '-t', '10.5', '-i', 'C:/clips/a.mp4'],
      ['-ss', '0', '-t', '4.5', '-i', 'C:/clips/b.mp4'],
      ['-stream_loop', '-1', '-ss', '0', '-i', 'C:/music/song.mp3']
    ])
    expect(graph[0]).toBe('[0:v]split=3[sv0][sv1][sv2]')
    expect(graph[1]).toBe('[0:a]asplit=3[sa0][sa1][sa2]')
    expect(all).toContain('[sv1]trim=start=6:end=8,setpts=(PTS-STARTPTS)/0.5,fps=60,')
    expect(all).toContain("zoompan=z='1+0+0.12*exp(-on/60*9)':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=1:s=1280x720:fps=60,setsar=1,fade=t=in:st=0:d=0.2:color=white,")
    expect(all).toContain("zoompan=z='1+0.08+0.08*on/240'")
    expect(all).toContain("tpad=stop_mode=clone:stop_duration=1.5,hue=s=0:enable='gte(t,2)',fade=t=out:st=3:d=0.5,format=yuv420p")
    expect(all).toContain('atempo=0.5,aresample=48000,aformat=channel_layouts=stereo,volume=0.35[a1]')
    expect(all).toContain('apad=pad_dur=1.5,afade=t=out:st=3:d=0.5[a2]')
    expect(all).toContain('xfade=transition=hblur:duration=0.2:offset=10.3')
    // the text pops: large at first, centred on its block, fading only at the end
    expect(all).toContain("fontsize='65*(1+0.55*exp(-13*max(t-9,0)))'")
    expect(all).toContain(":alpha='max(0,min(1,(10.5-t)/0.2))'")
    // whatever was drawn on top, the file is 4:2:0
    expect(graph).toContain(`[vt0]format=yuv420p[vout]`)
    expect(video).toBe('vout')
    // music only in its windows, pushed down by the clips' sound; effects at their moments; one loudness at the end
    expect(all).toContain("volume='0.2*max(clip(min((t-0)/0.6,(3-t)/0.6),0,1),clip(min((t-10)/0.6,(14-t)/0.6),0,1))':eval=frame")
    expect(all).toContain('[aj3]asplit=2[game][gamekey];[mus][gamekey]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=450[musmix]')
    expect(all).toContain('volume=0.8,adelay=7000:all=1[sfx0]')
    // a whoosh peaks at its moment, so it starts a little earlier; an effect after the end is left out
    expect(all).toContain('volume=0.5,adelay=12120:all=1[sfx1]')
    expect(all).not.toContain('[sfx2]')
    expect(all).toContain('[game][musmix][sfx0][sfx1]amix=inputs=4:duration=first:normalize=0[amix]')
    expect(graph[graph.length - 1]).toBe('[amix]loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000,alimiter=limit=0.94:level=0[amaster]')
    expect(audio).toBe('amaster')
  })

  it('keeps effects within bounds, drops what it does not know and splits them with their part', () => {
    const project = normalizeProject({
      ...newProject(1, 20),
      clips: [{ clipId: 1, in: 0, out: 10, speed: 1, fx: { zoom: 9, punch: -1, shake: 1, freeze: 2, freezeGray: true, flash: true }, volume: 7 }],
      sfx: [{ id: 'x', kind: 'laser' as never, at: 1, volume: 1 }],
      music: { file: 'a.mp3', name: 'a', offset: 0, volume: 0.5, duck: true, fadeIn: 0, fadeOut: 0, windows: [[5, 2]] }
    })!
    expect(project.clips[0]).toEqual({ clipId: 1, in: 0, out: 10, speed: 1, fx: { zoom: 2, shake: 0.05, flash: true, freeze: 2, freezeGray: true } })
    expect(project.sfx).toBeUndefined()
    expect(project.music!.windows).toBeUndefined()
    // during the freeze the clip stands on the part's last picture
    expect(partAt(project, 11)!.clipTime).toBe(10)
    const split = splitAt(project, 4)
    expect(split.clips[0].fx).toEqual({ zoom: 2, shake: 0.05, flash: true })
    expect(split.clips[1].fx).toEqual({ zoom: 2, freeze: 2, freezeGray: true })
    expect(projectDuration(split)).toBe(12)
  })

  it('9:16 short: crops instead of squeezing', () => {
    const project = { ...newProject(1, 10), crop: { aspect: '16:9' as const, x: 0.3, y: 0.5 } }
    const args = ffmpegExportArgs(project, planExport(project, { ...DEFAULT_EXPORT, preset: 'short' }), files, encoderById('hevc_amf')).join(' ')
    expect(args).toContain("crop=w='min(iw,ih*0.563)':h='min(ih,iw/0.563)':x='(iw-ow)*0.3'")
    expect(args).toContain('scale=1080:1920')
    expect(args).toContain('-c:v hevc_amf')
  })

  it('a clip without sound gets silence, so the parts still join', () => {
    const project = appendClip(newProject(1, 5), 2, 5)
    const { graph } = buildFilterGraph(project, planExport(project, { ...DEFAULT_EXPORT, preset: 'hq' }), files)
    expect(graph.some((line) => line.startsWith('[0:a]atrim'))).toBe(true)
    expect(graph.some((line) => line.startsWith('anullsrc') && line.endsWith('[a1]'))).toBe(true)
  })

  it('WebM: AV1 on the GPU when there is one, VP9 otherwise', () => {
    const project = newProject(1, 10)
    const plan = planExport(project, { ...DEFAULT_EXPORT, preset: 'webm' })
    const out = { ...files, out: 'out.webm' }
    expect(ffmpegExportArgs(project, plan, out, encoderById('av1_nvenc')).join(' ')).toContain('-c:v av1_nvenc')
    const vp9 = ffmpegExportArgs(project, plan, out, encoderById('h264_nvenc')).join(' ')
    expect(vp9).toContain('-c:v libvpx-vp9')
    expect(vp9).toContain('-c:a libopus')
    expect(() => ffmpegExportArgs(project, planExport(project, { ...DEFAULT_EXPORT, preset: 'hq' }), files, null)).toThrow(/hardware encoder/)
  })

  it('GIF: two passes with palettegen and paletteuse, no sound', () => {
    const project = montage()
    const plan = planExport(project, { ...DEFAULT_EXPORT, preset: 'gif' })
    const gif = ffmpegGifArgs(project, plan, { ...files, out: 'out.gif' }, 'palette.png')
    expect(gif.palette.join(' ')).toContain('palettegen=stats_mode=diff[pal]')
    expect(gif.palette[gif.palette.length - 1]).toBe('palette.png')
    expect(gif.encode.join(' ')).toMatch(/\[\d+:v\]paletteuse=dither=bayer/)
    expect(gif.encode.join(' ')).toContain('fps=15')
    expect(gif.encode.join(' ')).not.toMatch(/amix|aac|\[0:a\]/)
    expect(gif.encode).toMatchSnapshot()
  })

  it('escapes paths for filters and reads progress', () => {
    expect(filterPath("C:\\it's\\font.ttf")).toBe("'C\\:/it\\'s/font.ttf'")
    expect(parseProgress('frame=10\nout_time_us=1500000\nprogress=continue\nout_time_us=2250000\n')).toBe(2.25)
    expect(parseProgress('frame=10\n')).toBeNull()
  })
})
