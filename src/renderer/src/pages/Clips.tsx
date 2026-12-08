/**
 * Clips: the library of everything the recorder saved. A grid of thumbnails with a muted preview
 * on hover, filters, search, a player with keyboard shortcuts, whole-game recordings and the
 * storage overview. Everything here runs in the main window only, never in the game.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Check,
  Clapperboard,
  Film,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Loader2,
  Pencil,
  Scissors,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  X
} from 'lucide-react'
import type { CleanupPreview, Clip, ClipStorageInfo, ExportJob, SessionRecording } from '@shared/types'
import { monthOf, type HighlightPlan, type HighlightScope, type HighlightTier } from '@shared/highlights'
import { MONTAGE_QUALITIES } from '@shared/montage'
import { planExport } from '@shared/editProject'
import { DEFAULT_MONTAGE, MONTAGE_QUALITY_IDS, type MontageSettings } from '@shared/recorder'
import { renderExportImages } from '@/lib/clipCanvas'
import {
  NO_CLIP_FILTER,
  clipDuration,
  clipFacets,
  clipKindLabel,
  clipTitle,
  filterClips,
  sortClips,
  type ClipFilter,
  type ClipKindFilter,
  type ClipSort
} from '@shared/clipLibrary'
import { api, isDemo } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import { useApp } from '@/lib/store'
import { ChampIcon } from '@/components/icons'
import { EmptyState, PageHeader, Spinner, formatBytes } from '@/components/Layout'
import { ConfirmDialog, Modal, modalOpen } from '@/components/Modal'

const MODE: Record<string, string> = { KIWI: 'ARAM: Mayhem', ARAM: 'ARAM', CLASSIC: "Summoner's Rift" }
const KINDS: [ClipKindFilter, string][] = [
  ['all', 'All'],
  ['manual', 'Manual'],
  ['auto', 'Auto'],
  ['bookmark', 'Bookmarks'],
  ['export', 'Edited']
]
const DATES: [number | null, string][] = [
  [null, 'Any time'],
  [1, 'Today'],
  [7, 'Last 7 days'],
  [30, 'Last 30 days']
]
const SORTS: [ClipSort, string][] = [
  ['newest', 'Newest'],
  ['best', 'Most worth watching'],
  ['oldest', 'Oldest'],
  ['longest', 'Longest'],
  ['largest', 'Largest']
]
/** one frame at 60 fps, for the arrow keys */
const FRAME = 1 / 60

const MUSIC_NOTICE_KEY = 'rc.ownMusicNotice'

/**
 * "Share to Discord": posts a clip through your webhook. A clip that is too large is sent as a
 * smaller version on its own. Before the first share of a clip with music of your own, a note
 * about who is responsible for the rights is shown once.
 */
export function ShareToDiscord({ clip, primary }: { clip: Clip; primary?: boolean }) {
  const { settings } = useApp()
  const [state, setState] = useState<{ busy: boolean; ok?: boolean; message?: string; again?: boolean }>({ busy: false })
  const [notice, setNotice] = useState(false)
  const ready = !!settings?.hasDiscordWebhook
  const send = async (again = false) => {
    setState({ busy: true })
    const result = await api.shareClipToDiscord(clip.id, { again }).catch((error: Error) => ({ ok: false, message: error.message, alreadyPosted: false }))
    setState({ busy: false, ok: result.ok, message: result.message, again: !!result.alreadyPosted })
  }
  const share = async () => {
    // only edited clips can carry music; the project tells whether it is the user's own
    const project = clip.kind === 'export' ? await api.getEdit(clip.id).catch(() => null) : null
    const ownMusic = !!project?.music && !project.music.file.startsWith('builtin:')
    let seen = true
    try {
      seen = localStorage.getItem(MUSIC_NOTICE_KEY) === '1'
    } catch {
      // private mode: just ask every time
      seen = false
    }
    if (ownMusic && !seen) return setNotice(true)
    await send()
  }
  return (
    <>
      <button
        className={`btn ${primary ? 'btn-primary' : 'btn-ghost'}`}
        disabled={!ready || state.busy}
        title={ready ? 'Post this clip to your Discord channel' : 'Save a Discord webhook in Settings first'}
        onClick={() => (state.again ? send(true) : share())}
      >
        {state.busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        {state.again ? 'Post again' : 'Share to Discord'}
      </button>
      {state.message && (
        <span className={`max-w-72 truncate text-xs ${state.ok ? 'text-win' : state.again ? 'text-muted' : 'text-loss'}`} title={state.message}>
          {state.message}
        </span>
      )}
      {notice && (
        <Modal onClose={() => setNotice(false)} label="Your own music" className="max-w-md p-6" z={140}>
            <h2 className="mb-3 font-display text-xl font-extrabold">Your own music</h2>
            <p className="mb-5 text-sm leading-relaxed text-muted">
              This clip has a song you added yourself. When you share it, you are responsible for having the rights to that music – ratioAI
              cannot check that. This note is shown once.
            </p>
            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setNotice(false)}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  try {
                    localStorage.setItem(MUSIC_NOTICE_KEY, '1')
                  } catch {
                    // private mode
                  }
                  setNotice(false)
                  void send()
                }}
              >
                <Send size={15} /> Share
              </button>
            </div>
        </Modal>
      )}
    </>
  )
}

const TIER_COLOR: Record<HighlightTier, string> = { S: '#f2c14e', A: '#c47bff', B: '#6ea4ff', C: '#8a93a6' }

/** How worth watching a clip is: tier and score (see @shared/highlights). */
export function HighlightBadge({ highlight, className = '' }: { highlight: NonNullable<Clip['highlight']>; className?: string }) {
  return (
    <span
      className={`clip-badge tabular-nums ${className}`}
      style={{ color: TIER_COLOR[highlight.tier], boxShadow: `inset 0 0 0 1px ${TIER_COLOR[highlight.tier]}66` }}
      title={`${highlight.label || 'Clip'} – highlight score ${highlight.score} of 100`}
    >
      {highlight.tier} {highlight.score}
    </span>
  )
}

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`

/** The text of a failed IPC call without Electron's prefix. */
const reasonOf = (reason: unknown): string =>
  (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * The highlight video of a game or a month: which clips it would show (with their scores and why),
 * how it is made (quality, format, style, music), a button that makes it in the background and,
 * once it is done, play, edit and share.
 */
export function HighlightVideo({ scope, onPlay }: { scope: HighlightScope; onPlay: (clip: Clip) => void }) {
  const { settings, setSettings, data } = useApp()
  const [plan, setPlan] = useState<HighlightPlan | null>(null)
  const [loading, setLoading] = useState(true)
  const [job, setJob] = useState<ExportJob | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const montage: MontageSettings = settings?.recorder.montage ?? DEFAULT_MONTAGE
  const key = JSON.stringify(scope)
  // the plan depends on the style (a hook, freeze frames) but not on the quality
  const planKey = `${montage.style}|${montage.format}|${montage.music}`
  useEffect(() => {
    let current = true
    setLoading(true)
    setError(null)
    setJob(null)
    const [style, format, music] = planKey.split('|') as [MontageSettings['style'], MontageSettings['format'], MontageSettings['music']]
    api
      .highlightPlan(JSON.parse(key) as HighlightScope, { style, format, music })
      .then((next) => current && setPlan(next))
      .catch((reason: unknown) => current && setError(reasonOf(reason)))
      .finally(() => current && setLoading(false))
    return () => {
      current = false
    }
  }, [key, planKey])
  useEffect(() => api.on('exportProgress', (next) => setJob((current) => (current && current.id === next.id ? next : current))), [])
  /** The choice is kept for the next video. */
  const choose = (patch: Partial<MontageSettings>) => {
    if (!settings) return
    const next = { ...montage, ...patch }
    setSettings({ ...settings, recorder: { ...settings.recorder, montage: next } })
    setJob(null)
    void api
      .saveSettings({ recorder: { ...settings.recorder, montage: next } })
      .then(setSettings)
      .catch(() => undefined)
  }
  const create = async () => {
    setError(null)
    setPreparing(true)
    try {
      const draft = await api.highlightDraft(JSON.parse(key) as HighlightScope, montage)
      // the emoji stickers are drawn here: only the window can turn them into pictures
      const images = await renderExportImages(draft.project, planExport(draft.project), data)
      setJob(await api.exportStart({ clipId: draft.clipId, project: draft.project, title: draft.title, images, standalone: draft.standalone }))
    } catch (reason) {
      setError(reasonOf(reason))
    }
    setPreparing(false)
  }
  const running = !!job && (job.state === 'running' || job.state === 'paused')
  const picked = plan ? plan.picked.flatMap((id) => plan.clips.filter((clip) => clip.clipId === id)) : []
  return (
    <div className="rounded-xl border border-line bg-bg-2/60 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={15} className="text-accent" />
        <span className="text-sm font-semibold">{'month' in scope ? 'Month recap' : 'Highlight video'}</span>
        {loading ? (
          <span className="flex items-center gap-1.5 text-xs text-muted">
            <Loader2 size={12} className="animate-spin" /> Looking at the clips…
          </span>
        ) : plan?.empty ? (
          <span className="text-xs text-muted">{plan.empty}</span>
        ) : (
          plan && (
            <span className="text-xs text-muted tabular-nums">
              best {picked.length} of {plan.clips.length} clip{plan.clips.length === 1 ? '' : 's'} · {clock(plan.seconds)}
            </span>
          )
        )}
        <span className="flex-1" />
        {job?.state === 'done' && job.clip ? (
          <>
            <button className="btn btn-ghost px-2.5 py-1.5 text-xs" onClick={() => onPlay(job.clip!)}>
              <Film size={13} /> Play
            </button>
            <Link to={`/clips/edit/${job.clip.id}`} className="btn btn-ghost px-2.5 py-1.5 text-xs">
              <Pencil size={13} /> Edit
            </Link>
            <ShareToDiscord clip={job.clip} primary />
          </>
        ) : running ? (
          <>
            <span className="flex w-40 items-center gap-2" title={job!.message ?? undefined}>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.round(job!.progress * 100)}%` }} />
              </span>
              <span className="w-8 text-right text-xs text-muted tabular-nums">{job!.state === 'paused' ? 'wait' : `${Math.round(job!.progress * 100)}%`}</span>
            </span>
            <button className="btn btn-ghost px-2.5 py-1.5 text-xs" onClick={() => api.exportCancel()}>
              <X size={13} /> Cancel
            </button>
          </>
        ) : (
          <button className="btn btn-primary px-3 py-1.5 text-xs" disabled={loading || preparing || !picked.length} onClick={create}>
            {preparing ? <Loader2 size={13} className="animate-spin" /> : <Clapperboard size={13} />}{' '}
            {job?.state === 'error' || job?.state === 'cancelled' ? 'Try again' : 'Create video'}
          </button>
        )}
      </div>
      {!!picked.length && !running && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span title={MONTAGE_QUALITIES[montage.quality].hint}>Quality</span>
          <Select<MontageSettings['quality']>
            label="Quality of the video"
            value={montage.quality}
            options={MONTAGE_QUALITY_IDS.map((id): [MontageSettings['quality'], string] => [id, MONTAGE_QUALITIES[id].label])}
            onChange={(quality) => choose({ quality })}
          />
          <Select<MontageSettings['format']>
            label="Format of the video"
            value={montage.format}
            options={[
              ['16:9', 'Landscape 16:9'],
              ['9:16', 'Vertical 9:16']
            ]}
            onChange={(format) => choose({ format })}
          />
          <Select<MontageSettings['style']>
            label="Style of the cut"
            value={montage.style}
            options={[
              ['tiktok', 'Short-video cut'],
              ['clean', 'Clean cut']
            ]}
            onChange={(style) => choose({ style })}
          />
          <Select<MontageSettings['music']>
            label="Music"
            value={montage.music}
            options={[
              ['auto', 'Music: intro and outro only'],
              ['off', 'No music']
            ]}
            onChange={(music) => choose({ music })}
          />
          <span className="min-w-0 truncate">{MONTAGE_QUALITIES[montage.quality].hint}</span>
        </div>
      )}
      {!!picked.length && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {picked.map((clip, i) => (
            <span
              key={clip.clipId}
              className="flex items-center gap-1.5 rounded-lg bg-white/5 px-2 py-1 text-[11px]"
              title={clip.reasons.length ? clip.reasons.join(' · ') : undefined}
            >
              <span className="text-muted tabular-nums">{i + 1}.</span>
              <b style={{ color: TIER_COLOR[clip.tier] }} className="tabular-nums">
                {clip.tier} {clip.score}
              </b>
              <span className="text-text">{clip.label}</span>
              <span className="text-muted tabular-nums">{clock(clip.seconds)}</span>
            </span>
          ))}
        </div>
      )}
      {(error || job?.state === 'error') && <p className="mt-1.5 text-xs text-loss">{error ?? job?.message}</p>}
      {job?.state === 'paused' && <p className="mt-1.5 text-xs text-muted">{job.message}</p>}
    </div>
  )
}

/** The month recap on the Clips page: one of the months that have clips. */
function MonthRecap({ clips, onPlay }: { clips: Clip[]; onPlay: (clip: Clip) => void }) {
  const months = useMemo(
    () => [...new Set(clips.filter((clip) => clip.kind !== 'export').map((clip) => monthOf(clip.createdAt)))].sort().reverse(),
    [clips]
  )
  const [month, setMonth] = useState<string>(() => months[0] ?? monthOf(Date.now()))
  const label = (value: string): string => {
    const [year, index] = value.split('-').map(Number)
    return new Date(year, index - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  }
  return (
    <div className="mb-5 space-y-2">
      <Select<string> label="Month" value={month} options={months.map((value): [string, string] => [value, label(value)])} onChange={setMonth} />
      <HighlightVideo scope={{ month }} onPlay={onPlay} />
    </div>
  )
}

/** Champion, K/D/A and result of the game a clip belongs to. */
export function ClipGameLine({ clip, size = 22 }: { clip: Pick<Clip, 'game'>; size?: number }) {
  if (!clip.game) return <span className="text-xs text-muted">No game</span>
  const [kills, deaths, assists] = clip.game.kda
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs">
      <ChampIcon id={clip.game.championId} size={size} tooltip={false} />
      <span className="font-semibold tabular-nums">
        {kills}/<span className="text-loss">{deaths}</span>/{assists}
      </span>
      <span className={`font-bold ${clip.game.win ? 'text-[#5fb4ff]' : 'text-[#ff7a62]'}`}>{clip.game.win ? 'W' : 'L'}</span>
    </span>
  )
}

/** One clip in the grid. Hovering plays a muted preview; the video is only loaded then. */
function ClipCard({
  clip,
  selecting,
  selected,
  onOpen,
  onSelect,
  onFavorite
}: {
  clip: Clip
  selecting: boolean
  selected: boolean
  onOpen: () => void
  onSelect: () => void
  onFavorite: () => void
}) {
  const [hover, setHover] = useState(false)
  return (
    <div
      className={`clip-card group panel relative overflow-hidden ${selected ? 'clip-card-selected' : ''}`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button className="relative block aspect-video w-full overflow-hidden bg-black" onClick={selecting ? onSelect : onOpen} aria-label={`Play ${clipTitle(clip)}`}>
        {clip.thumbUrl ? (
          <img src={clip.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-muted">
            <Film size={28} />
          </span>
        )}
        {hover && !selecting && (
          <video
            src={clip.url}
            muted
            autoPlay
            loop
            playsInline
            preload="auto"
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        <span className="clip-badge absolute bottom-2 right-2 tabular-nums">{clipDuration(clip.durationMs)}</span>
        {clip.highlight && <HighlightBadge highlight={clip.highlight} className="absolute bottom-2 left-2" />}
        <span className={`clip-badge absolute top-2 left-2 ${clip.kind.startsWith('auto:') ? 'clip-badge-auto' : ''}`}>{clipKindLabel(clip.kind)}</span>
      </button>
      <button
        className={`absolute top-2 right-2 rounded-full p-1.5 transition ${clip.favorite ? 'text-gold' : 'text-white/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
        style={{ background: 'rgb(7 5 15 / 0.65)' }}
        onClick={onFavorite}
        title={clip.favorite ? 'Remove from favorites' : 'Favorite'}
      >
        <Star size={15} fill={clip.favorite ? 'currentColor' : 'none'} />
      </button>
      {(selecting || selected) && (
        <button
          className={`absolute top-2 left-2 z-10 flex h-6 w-6 items-center justify-center rounded-md border ${selected ? 'border-accent bg-accent text-[#150a24]' : 'border-white/50 bg-black/60'}`}
          onClick={onSelect}
          aria-label="Select"
        >
          {selected && <Check size={14} />}
        </button>
      )}
      <div className="flex items-center gap-2 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{clipTitle(clip)}</div>
          <div className="text-[11px] text-muted">
            {formatDate(clip.createdAt)} · {formatBytes(clip.bytes)}
          </div>
        </div>
        <ClipGameLine clip={clip} />
      </div>
    </div>
  )
}

/**
 * The player: Space or K play/pause, J and L five seconds back and forth, the arrow keys one frame,
 * F favorite, Esc closes. `source` is a clip or a whole-game recording.
 */
export function ClipPlayer({
  clip,
  session,
  onClose,
  onChanged,
  onDeleted
}: {
  clip?: Clip
  session?: SessionRecording
  onClose: () => void
  onChanged?: (clip: Clip) => void
  onDeleted?: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const navigate = useNavigate()
  const [title, setTitle] = useState(clip?.title ?? '')
  const [renaming, setRenaming] = useState(false)
  const [favorite, setFavorite] = useState(!!clip?.favorite)
  // whole-game recordings: the stretch that becomes a clip
  const [mark, setMark] = useState<{ in: number; out: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const url = clip?.url ?? session?.url ?? ''

  const toggleFavorite = useCallback(async () => {
    if (!clip) return
    const next = await api.updateClip(clip.id, { favorite: !favorite }).catch(() => null)
    if (!next) return setNote('The clip could not be changed.')
    setFavorite(!favorite)
    onChanged?.(next)
  }, [clip, favorite, onChanged])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const element = video.current
      // a dialog on top (delete?, music notice) has the keyboard
      if (modalOpen() || !element || (event.target as HTMLElement | null)?.tagName === 'INPUT') return
      const key = event.key.toLowerCase()
      if (key === 'escape') return onClose()
      if (key === ' ' || key === 'k') {
        if (element.paused) void element.play()
        else element.pause()
      } else if (key === 'j') element.currentTime = Math.max(0, element.currentTime - 5)
      else if (key === 'l') element.currentTime = Math.min(element.duration || 0, element.currentTime + 5)
      else if (key === 'arrowleft' || key === 'arrowright') {
        element.pause()
        element.currentTime = Math.max(0, element.currentTime + (key === 'arrowleft' ? -FRAME : FRAME))
      } else if (key === 'f') void toggleFavorite()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, toggleFavorite])

  const rename = async () => {
    setRenaming(false)
    if (!clip || title === clip.title) return
    const next = await api.updateClip(clip.id, { title }).catch(() => null)
    if (next) onChanged?.(next)
    else {
      setTitle(clip.title)
      setNote('The clip could not be renamed.')
    }
  }
  const remove = async () => {
    if (!clip) return
    await api.deleteClips([clip.id])
    onDeleted?.()
    onClose()
  }
  const now = (): number => video.current?.currentTime ?? 0
  const saveMarked = async () => {
    if (!session || !mark || mark.out <= mark.in) return
    setBusy(true)
    const saved = await api.clipFromRecording(session.id, mark.in * 1000, mark.out * 1000).catch(() => null)
    setBusy(false)
    setNote(saved ? `Clip saved (${clipDuration(saved.durationMs)})` : 'The clip could not be saved.')
    if (saved) setMark(null)
  }
  const game = clip?.game ?? session?.game ?? null
  const gameId = clip?.gameId ?? session?.gameId ?? null

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-8" style={{ background: 'rgb(4 2 10 / 0.86)' }} onClick={onClose}>
      <div className="panel flex max-h-full w-full max-w-5xl flex-col overflow-hidden" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center gap-3 px-4 py-3">
          {clip && renaming ? (
            <input
              autoFocus
              className="input flex-1 py-1"
              value={title}
              maxLength={120}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={rename}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void rename()
                else if (event.key === 'Escape') {
                  // Escape drops the new name instead of closing the player
                  event.stopPropagation()
                  setTitle(clip.title)
                  setRenaming(false)
                }
              }}
            />
          ) : (
            <h2 className="min-w-0 flex-1 truncate font-display text-lg font-extrabold">
              {clip ? title.trim() || clipKindLabel(clip.kind) : `Whole game · ${formatDateTime(session!.startedAt)}`}
            </h2>
          )}
          {game && <ClipGameLine clip={{ game }} size={26} />}
          <button className="btn btn-ghost px-2 py-1.5" onClick={onClose} title="Close (Esc)">
            <X size={16} />
          </button>
        </div>
        <video ref={video} src={url} controls autoPlay className="min-h-0 w-full flex-1 bg-black" style={{ maxHeight: '64vh' }} />
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          {clip && (
            <>
              <button className="btn btn-ghost" onClick={toggleFavorite} title="Favorite (F)">
                <Star size={15} fill={favorite ? 'currentColor' : 'none'} className={favorite ? 'text-gold' : ''} /> Favorite
              </button>
              <button className="btn btn-ghost" onClick={() => setRenaming(true)}>
                <Pencil size={15} /> Rename
              </button>
              <button className="btn btn-primary" onClick={() => navigate(`/clips/edit/${clip.id}`)}>
                <Scissors size={15} /> Edit
              </button>
              <ShareToDiscord clip={clip} />
            </>
          )}
          {session && (
            <>
              <button className="btn btn-ghost" onClick={() => setMark({ in: now(), out: mark && mark.out > now() ? mark.out : now() + 30 })}>
                Set start
              </button>
              <button className="btn btn-ghost" onClick={() => setMark({ in: mark && mark.in < now() ? mark.in : Math.max(0, now() - 30), out: now() })}>
                Set end
              </button>
              <button className="btn btn-primary" disabled={!mark || busy} onClick={saveMarked}>
                {busy ? <Loader2 size={15} className="animate-spin" /> : <Scissors size={15} />}
                {mark ? `Save ${clipDuration((mark.out - mark.in) * 1000)} as a clip` : 'Save as a clip'}
              </button>
              {note && <span className="text-sm text-muted">{note}</span>}
            </>
          )}
          {gameId !== null && gameId > 0 && (
            <Link to={`/games/${gameId}`} className="btn btn-ghost">
              <Gamepad2 size={15} /> Game
            </Link>
          )}
          <span className="flex-1" />
          <span className="hidden text-[11px] text-muted lg:block">Space play · J / L 5 s · ← → frame</span>
          {clip && !isDemo && (
            <button className="btn btn-ghost" onClick={() => api.showClipInFolder(clip.id)}>
              <FolderOpen size={15} /> Show in folder
            </button>
          )}
          {clip && (
            <button className="btn btn-ghost text-loss" onClick={() => setConfirming(true)}>
              <Trash2 size={15} /> Delete
            </button>
          )}
        </div>
        {confirming && clip && (
          <ConfirmDialog title="Delete this clip?" onConfirm={remove} onCancel={() => setConfirming(false)}>
            “{title.trim() || clipKindLabel(clip.kind)}” ({formatBytes(clip.bytes)}) is removed from the disk for good.
          </ConfirmDialog>
        )}
      </div>
    </div>
  )
}

/** Used / limit, and "Clean up", which first shows what would go. */
function StorageBar({ storage, onCleaned }: { storage: ClipStorageInfo | null; onCleaned: () => void }) {
  const [preview, setPreview] = useState<CleanupPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [looking, setLooking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!storage) return null
  const look = async (): Promise<void> => {
    setLooking(true)
    setError(null)
    try {
      setPreview(await api.cleanupPreview())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
    setLooking(false)
  }
  const share = (bytes: number): string => `${Math.min(100, (bytes / Math.max(1, storage.quotaBytes)) * 100)}%`
  const over = storage.usedBytes > storage.quotaBytes
  return (
    <>
      <div className="flex items-center gap-3 text-xs text-muted">
        <HardDrive size={15} />
        <div className="flex h-2 w-44 overflow-hidden rounded-full bg-panel-2" title={`Clips ${formatBytes(storage.clipBytes)} · whole games ${formatBytes(storage.sessionBytes)} · other ${formatBytes(storage.otherBytes)}`}>
          <span style={{ width: share(storage.clipBytes), background: '#e58bff' }} />
          <span style={{ width: share(storage.sessionBytes), background: '#6fe8ff' }} />
          <span style={{ width: share(storage.otherBytes), background: '#7b6aa8' }} />
        </div>
        <span className={`tabular-nums ${over ? 'text-gold' : ''}`}>
          {formatBytes(storage.usedBytes)} / {formatBytes(storage.quotaBytes)}
        </span>
        <button className="btn btn-ghost px-2.5 py-1 text-xs" disabled={looking} onClick={() => void look()}>
          {looking ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Clean up
        </button>
        {error && !preview && (
          <span className="max-w-56 truncate text-loss" title={error}>
            Clean up failed: {error}
          </span>
        )}
      </div>
      {preview && (
        <Modal onClose={() => setPreview(null)} label="Clean up" className="max-w-lg p-6">
            <h2 className="mb-3 font-display text-xl font-extrabold">Clean up</h2>
            {preview.items.length ? (
              <>
                <p className="mb-3 text-sm text-muted">
                  This would be deleted and free {formatBytes(preview.freedBytes)}. Clips and favorites are never deleted by the cleanup.
                </p>
                <ul className="mb-4 max-h-64 space-y-1 overflow-auto text-sm">
                  {preview.items.map((item) => (
                    <li key={item.name} className="flex items-center justify-between gap-3 rounded-lg bg-panel-2 px-3 py-1.5">
                      <span className="min-w-0 truncate">
                        {item.type === 'session' ? 'Whole game' : 'Replay leftovers'} · <span className="text-muted">{item.name}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-muted">{formatBytes(item.bytes)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mb-4 text-sm text-muted">Nothing to clean up: there are no leftovers and no expired whole-game recordings.</p>
            )}
            {preview.overQuota && (
              <p className="mb-4 text-sm text-gold">Your clips alone are above the limit. Delete some, or raise the limit in the settings.</p>
            )}
            {error && <p className="mb-4 text-sm text-loss">The cleanup did not work: {error}</p>}
            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setPreview(null)}>
                {preview.items.length ? 'Cancel' : 'Close'}
              </button>
              {preview.items.length > 0 && (
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    setError(null)
                    try {
                      await api.cleanupRun()
                      setPreview(null)
                    } catch (reason) {
                      // stay open and say so – closing would look like it had worked
                      setError(reason instanceof Error ? reason.message : String(reason))
                    }
                    setBusy(false)
                    onCleaned()
                  }}
                >
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} Delete {formatBytes(preview.freedBytes)}
                </button>
              )}
            </div>
        </Modal>
      )}
    </>
  )
}

function Select<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (value: T) => void; label: string }) {
  return (
    <select
      aria-label={label}
      className="input py-1.5 text-xs"
      value={String(value)}
      onChange={(event) => onChange(options.find(([option]) => String(option) === event.target.value)![0])}
    >
      {options.map(([option, text]) => (
        <option key={String(option)} value={String(option)}>
          {text}
        </option>
      ))}
    </select>
  )
}

/** A whole-game recording: play it, keep it past the cleanup, or delete it. */
export function SessionRow({ session, onPlay, onChanged }: { session: SessionRecording; onPlay: () => void; onChanged: () => void }) {
  const daysLeft = session.expiresAt === null ? null : Math.ceil((session.expiresAt - Date.now()) / 86_400_000)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <div className="panel flex items-center gap-4 p-3">
      <button className="btn btn-ghost px-2.5" onClick={onPlay} title="Play">
        <Film size={16} />
      </button>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{formatDateTime(session.startedAt)}</div>
        <div className="text-[11px] text-muted">
          {clipDuration(session.durationMs)} · {formatBytes(session.bytes)} ·{' '}
          {session.kept ? 'kept' : daysLeft !== null && daysLeft > 0 ? `deleted in ${daysLeft} d` : 'deleted with the next cleanup'}
        </div>
      </div>
      <ClipGameLine clip={{ game: session.game }} />
      <button
        className={`btn ${session.kept ? 'btn-primary' : 'btn-ghost'}`}
        disabled={busy}
        title={session.kept ? 'Kept: the cleanup never deletes it' : 'Keep it past the automatic cleanup'}
        onClick={async () => {
          setBusy(true)
          await api.keepRecording(session.id, !session.kept).catch(() => undefined)
          setBusy(false)
          onChanged()
        }}
      >
        <Check size={15} /> {session.kept ? 'Kept' : 'Keep'}
      </button>
      <button className="btn btn-ghost text-loss" onClick={() => setConfirming(true)}>
        <Trash2 size={15} /> Delete
      </button>
      {confirming && (
        <ConfirmDialog
          title="Delete this recording?"
          onConfirm={async () => {
            await api.deleteRecording(session.id)
            setConfirming(false)
            onChanged()
          }}
          onCancel={() => setConfirming(false)}
        >
          The whole game ({clipDuration(session.durationMs)}, {formatBytes(session.bytes)}) is removed from the disk for good. Clips you
          already cut from it stay.
        </ConfirmDialog>
      )}
    </div>
  )
}

export function Clips() {
  const { data } = useApp()
  const [clips, setClips] = useState<Clip[] | null>(null)
  const [sessions, setSessions] = useState<SessionRecording[]>([])
  const [storage, setStorage] = useState<ClipStorageInfo | null>(null)
  const [tab, setTab] = useState<'clips' | 'sessions'>('clips')
  const [filter, setFilter] = useState<ClipFilter>(NO_CLIP_FILTER)
  const [sort, setSort] = useState<ClipSort>('newest')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [open, setOpen] = useState<{ clip?: Clip; session?: SessionRecording } | null>(null)
  const [recap, setRecap] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const load = useCallback(() => {
    void api
      .listClips()
      .then((list) => {
        setClips(list)
        setLoadError(null)
      })
      .catch((reason) => setLoadError(reason instanceof Error ? reason.message : String(reason)))
    void api.listRecordings().then(setSessions).catch(() => undefined)
    void api.clipStorage().then(setStorage).catch(() => undefined)
  }, [])
  useEffect(() => {
    load()
    const unsubscribers = [
      api.on('clipSaved', load),
      api.on('gameSummary', load),
      api.on('highlightsScored', () => void api.listClips().then(setClips).catch(() => undefined))
    ]
    return () => unsubscribers.forEach((off) => off())
  }, [load])

  const facets = useMemo(() => clipFacets(clips ?? []), [clips])
  const championName = useCallback((id: number) => data?.champions[id]?.name ?? '', [data])
  const shown = useMemo(
    () => sortClips(filterClips(clips ?? [], filter, Date.now(), championName), sort),
    [clips, filter, sort, championName]
  )
  const set = (patch: Partial<ClipFilter>) => setFilter((current) => ({ ...current, ...patch }))
  const toggle = (id: number) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  // a clip the filter hides must not stay selected: "Delete" would remove what you cannot see
  useEffect(() => {
    setSelected((current) => {
      const visible = new Set(shown.map((clip) => clip.id))
      const next = new Set([...current].filter((id) => visible.has(id)))
      return next.size === current.size ? current : next
    })
  }, [shown])
  const favorite = async (clip: Clip) => {
    const next = await api.updateClip(clip.id, { favorite: !clip.favorite }).catch(() => null)
    if (next) setClips((current) => current?.map((entry) => (entry.id === next.id ? next : entry)) ?? null)
  }
  const deleteSelected = async () => {
    await api.deleteClips([...selected])
    setConfirming(false)
    setSelected(new Set())
    load()
  }
  const selectedBytes = (clips ?? []).filter((clip) => selected.has(clip.id)).reduce((sum, clip) => sum + clip.bytes, 0)
  const filtered = JSON.stringify(filter) !== JSON.stringify(NO_CLIP_FILTER)

  let body: ReactNode
  if (tab === 'sessions') {
    body = sessions.length ? (
      <div className="stagger space-y-2">
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} onPlay={() => setOpen({ session })} onChanged={load} />
        ))}
      </div>
    ) : (
      <EmptyState icon={<Film size={28} />} title="No whole-game recordings">
        Switch the mode to “Whole game” in Settings › Clips to keep entire games. They are deleted after a few days unless you keep them.
      </EmptyState>
    )
  } else if (!clips) {
    // still reading the library (or it failed) – not the same as "no clips yet"
    body = loadError ? (
      <EmptyState icon={<Clapperboard size={28} />} title="The clips could not be loaded">
        <p className="mb-3">{loadError}</p>
        <button className="btn btn-ghost" onClick={load}>
          Try again
        </button>
      </EmptyState>
    ) : (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    )
  } else if (!clips.length) {
    body = (
      <EmptyState icon={<Clapperboard size={28} />} title="No clips yet">
        Turn on “Record my games” in Settings › Clips. During a game, press the clip hotkey to save the last seconds – pentakills and aces are
        saved on their own.
      </EmptyState>
    )
  } else if (!shown.length) {
    body = (
      <EmptyState icon={<Search size={28} />} title="No clip matches">
        <button className="btn btn-ghost" onClick={() => setFilter(NO_CLIP_FILTER)}>
          Clear filters
        </button>
      </EmptyState>
    )
  } else {
    body = (
      <div className="stagger grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4">
        {shown.map((clip) => (
          <ClipCard
            key={clip.id}
            clip={clip}
            selecting={selected.size > 0}
            selected={selected.has(clip.id)}
            onOpen={() => setOpen({ clip })}
            onSelect={() => toggle(clip.id)}
            onFavorite={() => void favorite(clip)}
          />
        ))}
      </div>
    )
  }

  return (
    <div className="page-enter mx-auto max-w-7xl p-8">
      <PageHeader title="Clips">
        <StorageBar storage={storage} onCleaned={load} />
        <div className="flex rounded-xl border border-line bg-bg-2 p-1">
          {(
            [
              ['clips', `Clips${clips ? ` · ${clips.length}` : ''}`],
              ['sessions', `Whole games${sessions.length ? ` · ${sessions.length}` : ''}`]
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${tab === key ? 'bg-panel-2 text-accent' : 'text-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {!!clips?.length && (
          <button className={`btn ${recap ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setRecap(!recap)} title="The best clips of a month as one video">
            <Sparkles size={15} /> Month recap
          </button>
        )}
        {!isDemo && (
          <button className="btn btn-ghost" onClick={() => api.openClipFolder()}>
            <FolderOpen size={15} /> Open folder
          </button>
        )}
      </PageHeader>

      {recap && tab === 'clips' && !!clips?.length && <MonthRecap clips={clips} onPlay={(clip) => setOpen({ clip })} />}

      {tab === 'clips' && !!clips?.length && (
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              className="input w-56 py-1.5 text-xs"
              style={{ paddingLeft: '2rem' }}
              placeholder="Search title or champion"
              value={filter.search}
              onChange={(event) => set({ search: event.target.value })}
            />
          </label>
          <div className="flex rounded-xl border border-line bg-bg-2 p-1">
            {KINDS.map(([kind, label]) => (
              <button
                key={kind}
                onClick={() => set({ kind })}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${filter.kind === kind ? 'bg-panel-2 text-accent' : 'text-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <Select<number>
            label="Champion"
            value={filter.championId ?? 0}
            options={[[0, 'All champions'], ...facets.champions.map(({ id, count }): [number, string] => [id, `${championName(id) || id} (${count})`])]}
            onChange={(id) => set({ championId: id || null })}
          />
          <Select<string>
            label="Mode"
            value={filter.mode ?? ''}
            options={[['', 'All modes'], ...facets.modes.map(({ mode, count }): [string, string] => [mode, `${MODE[mode] ?? mode} (${count})`])]}
            onChange={(mode) => set({ mode: mode || null })}
          />
          <Select<number>
            label="Date"
            value={filter.days ?? 0}
            options={DATES.map(([days, label]): [number, string] => [days ?? 0, label])}
            onChange={(days) => set({ days: days || null })}
          />
          <button
            onClick={() => set({ favorites: !filter.favorites })}
            className={`btn px-2.5 py-1.5 text-xs ${filter.favorites ? 'btn-primary' : 'btn-ghost'}`}
          >
            <Star size={13} fill={filter.favorites ? 'currentColor' : 'none'} /> Favorites
          </button>
          <span className="flex-1" />
          {selected.size > 0 ? (
            <>
              <span className="text-xs text-muted">{selected.size} selected</span>
              <button className="btn btn-ghost px-2.5 py-1.5 text-xs" onClick={() => setSelected(new Set(shown.map((clip) => clip.id)))}>
                All
              </button>
              <button className="btn btn-ghost px-2.5 py-1.5 text-xs" onClick={() => setSelected(new Set())}>
                None
              </button>
              <button className="btn btn-ghost px-2.5 py-1.5 text-xs text-loss" onClick={() => setConfirming(true)}>
                <Trash2 size={13} /> Delete
              </button>
            </>
          ) : (
            <>
              <span className="text-xs text-muted tabular-nums">
                {filtered ? `${shown.length} of ${clips.length}` : `${clips.length} clips`}
              </span>
              <button className="btn btn-ghost px-2.5 py-1.5 text-xs" onClick={() => shown[0] && toggle(shown[0].id)} disabled={!shown.length}>
                Select
              </button>
            </>
          )}
          <Select<ClipSort> label="Sort" value={sort} options={SORTS} onChange={setSort} />
        </div>
      )}

      {body}

      {confirming && (
        <ConfirmDialog
          title={selected.size === 1 ? 'Delete this clip?' : `Delete ${selected.size} clips?`}
          onConfirm={deleteSelected}
          onCancel={() => setConfirming(false)}
        >
          {selected.size === 1 ? 'It is' : 'They are'} removed from the disk for good ({formatBytes(selectedBytes)}).
        </ConfirmDialog>
      )}

      {open && (
        <ClipPlayer
          key={open.clip ? `c${open.clip.id}` : `s${open.session!.id}`}
          clip={open.clip}
          session={open.session}
          onClose={() => {
            setOpen(null)
            load()
          }}
          onChanged={(next) => setClips((current) => current?.map((entry) => (entry.id === next.id ? next : entry)) ?? null)}
          onDeleted={load}
        />
      )}
    </div>
  )
}

/** The clips of one game and its whole-game recording, on the game's page. */
export function GameClips({ gameId }: { gameId: number }) {
  const [clips, setClips] = useState<Clip[]>([])
  const [session, setSession] = useState<SessionRecording | null>(null)
  const [open, setOpen] = useState<{ clip?: Clip; session?: SessionRecording } | null>(null)
  const load = useCallback(() => {
    void api.listClips().then((all) => setClips(all.filter((clip) => clip.gameId === gameId).sort((a, b) => a.startMs - b.startMs)))
    void api.gameRecording(gameId).then(setSession)
  }, [gameId])
  useEffect(() => {
    load()
    const unsubscribers = [api.on('clipSaved', load), api.on('highlightsScored', load)]
    return () => unsubscribers.forEach((off) => off())
  }, [load])
  if (!clips.length && !session) return null
  return (
    <div className="panel mb-4 px-4 py-3">
      <div className="mb-2 flex items-center gap-3">
        <h2 className="text-xs font-bold text-muted uppercase">Clips of this game</h2>
        <Link to="/clips" className="ml-auto text-xs text-muted hover:text-text">
          All clips
        </Link>
      </div>
      {session && (
        <div className="mb-3">
          <SessionRow session={session} onPlay={() => setOpen({ session })} onChanged={load} />
        </div>
      )}
      {clips.some((clip) => clip.kind !== 'export') && (
        <div className="mb-3">
          <HighlightVideo scope={{ gameId }} onPlay={(clip) => setOpen({ clip })} />
        </div>
      )}
      {clips.length > 0 && (
        <div className="flex gap-3 overflow-x-auto pb-1">
          {clips.map((clip) => (
            <button key={clip.id} className="group relative w-52 shrink-0 overflow-hidden rounded-xl bg-black text-left" onClick={() => setOpen({ clip })}>
              {clip.thumbUrl ? (
                <img src={clip.thumbUrl} alt="" loading="lazy" className="aspect-video w-full object-cover transition group-hover:brightness-125" />
              ) : (
                <span className="flex aspect-video w-full items-center justify-center text-muted">
                  <Film size={24} />
                </span>
              )}
              <span className={`clip-badge absolute top-2 left-2 ${clip.kind.startsWith('auto:') ? 'clip-badge-auto' : ''}`}>{clipTitle(clip)}</span>
              {clip.highlight && <HighlightBadge highlight={clip.highlight} className="absolute bottom-2 left-2" />}
              <span className="clip-badge absolute right-2 bottom-2 tabular-nums">{clipDuration(clip.durationMs)}</span>
            </button>
          ))}
        </div>
      )}
      {open && (
        <ClipPlayer
          key={open.clip ? `c${open.clip.id}` : 's'}
          clip={open.clip}
          session={open.session}
          onClose={() => {
            setOpen(null)
            load()
          }}
          onDeleted={load}
        />
      )}
    </div>
  )
}
