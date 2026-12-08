import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Volume2, VolumeX, X } from 'lucide-react'
import type { Clip } from '@shared/types'
import { monthName, recapLine, recapTitle, type MonthRecap } from '@shared/recap'
import { momentFigure, monthReceipt, monthTitle, storyClips, winsQuiz, type StoryClips } from '@shared/wrapped'
import { api } from '@/lib/api'
import { useApp, useGameData } from '@/lib/store'
import { pct } from '@/lib/format'
import { ChampIcon } from './icons'
import { RecapReceipt } from './RecapReceipt'

// the Clips page is loaded on its own; the finale only needs two of its parts
const HighlightVideo = lazy(() => import('@/pages/Clips').then((module) => ({ default: module.HighlightVideo })))
const ShareToDiscord = lazy(() => import('@/pages/Clips').then((module) => ({ default: module.ShareToDiscord })))

/*
 * The month recap as a story you scroll through, one slide per screen: the month in numbers, a
 * guess, every moment, who you were this month, and the month's video at the end. Behind almost
 * every slide one of your clips of that moment plays (muted until you turn the sound on); a slide
 * without a clip shows what lies behind the story (the tesseract or its still backdrop).
 *
 * Scroll, the arrow keys, Page Up/Down or Space move one slide; Esc closes. Only the slide on screen
 * plays its clip, the next one is preloaded, the rest stay idle.
 */

function playtime(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}

/** A clip filling its slide: plays while the slide is on screen, from the start each time. */
function ClipLayer({ clip, active, near, muted }: { clip: Clip; active: boolean; near: boolean; muted: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (active) {
      video.currentTime = 0
      void video.play().catch(() => undefined)
    } else video.pause()
  }, [active, clip.id])
  return (
    <video
      ref={ref}
      src={clip.url}
      poster={clip.thumbUrl ?? undefined}
      muted={muted}
      loop
      playsInline
      preload={near ? 'auto' : 'none'}
      className="absolute inset-0 h-full w-full object-cover"
      aria-hidden
    />
  )
}

interface Slide {
  key: string
  clip: Clip | null
  body: ReactNode
}

export interface RecapStoryProps {
  recap: MonthRecap
  onClose: () => void
  onOpenGame: (gameId: number) => void
  /** told which slide is on screen (the tesseract behind moves on with it) */
  onSlide?: (index: number) => void
}

export function RecapStory({ recap, onClose, onOpenGame, onSlide }: RecapStoryProps) {
  const data = useGameData()
  const { settings } = useApp()
  const scroller = useRef<HTMLDivElement>(null)
  const [clips, setClips] = useState<Clip[] | null>(null)
  const [active, setActive] = useState(0)
  const [muted, setMuted] = useState(true)
  const [guess, setGuess] = useState<number | null>(null)
  // the finale plays the month's video once it is made
  const [finaleClip, setFinaleClip] = useState<Clip | null>(null)

  useEffect(() => {
    let current = true
    void api
      .listClips()
      .then((list) => current && setClips(list))
      .catch(() => current && setClips([]))
    return () => {
      current = false
    }
  }, [])

  const story: StoryClips = useMemo(() => storyClips(recap, clips ?? []), [recap, clips])
  const quiz = useMemo(() => winsQuiz(recap), [recap])
  const title = useMemo(() => monthTitle(recap), [recap])
  const champName = (id: number): string => data?.champions[id]?.name ?? 'a champion'
  const monthKey = `${recap.year}-${String(recap.month).padStart(2, '0')}`
  const recording = !!settings?.recorder.enabled
  const noClips = clips !== null && !story.opener

  const slides: Slide[] = [
    {
      key: 'month',
      clip: story.opener,
      body: (
        <>
          <h1 className="font-display text-6xl leading-none font-semibold text-white">{monthName(recap.year, recap.month)}</h1>
          <p className="mt-5 text-2xl font-semibold text-white/90 tabular-nums">
            {recap.games} {recap.games === 1 ? 'game' : 'games'} · {pct(recap.wins / recap.games, 0)} won · {playtime(recap.seconds)}
          </p>
          {noClips && (
            <p className="mt-4 max-w-md text-sm text-white/70">
              {recording
                ? 'No clips from this month yet. The moments of the next one will play your clips right here.'
                : 'Turn on Clips under Settings › Clips, and next month every slide plays your plays.'}
            </p>
          )}
          <p className="mt-10 flex items-center gap-2 text-sm text-white/60">
            <ChevronDown size={16} aria-hidden /> Scroll
          </p>
        </>
      )
    }
  ]

  if (quiz) {
    const answered = guess !== null
    slides.push({
      key: 'quiz',
      clip: null,
      body: (
        <>
          <h2 className="font-display text-4xl leading-tight font-semibold text-white">{quiz.question}</h2>
          <div className="mt-8 flex gap-3">
            {quiz.options.map((option) => {
              const right = option === quiz.answer
              const state = !answered ? 'idle' : right ? 'right' : option === guess ? 'wrong' : 'other'
              return (
                <button
                  key={option}
                  disabled={answered}
                  onClick={() => setGuess(option)}
                  className={`recap-guess recap-guess-${state} font-display text-3xl font-semibold tabular-nums`}
                >
                  {option}
                </button>
              )
            })}
          </div>
          <p className="mt-6 h-6 text-lg text-white/85" aria-live="polite">
            {answered ? (guess === quiz.answer ? `Right – ${quiz.answer} wins.` : `It was ${quiz.answer}.`) : ''}
          </p>
        </>
      )
    })
  }

  recap.moments.forEach((moment, index) => {
    slides.push({
      key: moment.kind,
      clip: story.moments[index],
      body: (
        <>
          <p className="font-display text-8xl leading-none font-semibold text-white tabular-nums">{momentFigure(moment)}</p>
          <h2 className="mt-4 flex items-center gap-3 font-display text-3xl font-semibold text-white">
            {moment.championId !== undefined && <ChampIcon id={moment.championId} size={40} tooltip={false} />}
            {recapTitle(moment.kind)}
          </h2>
          <p className="mt-2 text-lg text-white/85">{recapLine(moment, champName)}</p>
          {moment.gameId !== undefined && (
            <button className="btn btn-ghost mt-6" onClick={() => onOpenGame(moment.gameId!)}>
              Open this game
            </button>
          )}
        </>
      )
    })
  })

  slides.push({
    key: 'title',
    clip: story.title,
    body: (
      <>
        <p className="text-lg text-white/80">This month you were</p>
        <h2 className="mt-2 font-display text-6xl leading-none font-semibold text-white">{title.title}</h2>
        <p className="mt-4 text-lg text-white/85">{title.line}</p>
      </>
    )
  })

  slides.push({
    key: 'receipt',
    clip: story.best[1] ?? story.opener,
    body: (
      <>
        <h2 className="mb-6 font-display text-4xl font-semibold text-white">Your month, itemised</h2>
        <RecapReceipt receipt={monthReceipt(recap)} month={monthName(recap.year, recap.month)} />
      </>
    )
  })

  slides.push({
    key: 'finale',
    clip: finaleClip ?? story.best[0] ?? null,
    body: (
      <>
        <h2 className="font-display text-4xl font-semibold text-white">Your month in one video</h2>
        {story.best.length ? (
          <>
            <p className="mt-2 text-lg text-white/85">The best clips, cut together – to keep or to send to your Discord.</p>
            <div className="mt-6 w-full max-w-xl">
              <Suspense fallback={null}>
                <HighlightVideo scope={{ month: monthKey }} onPlay={(clip) => setFinaleClip(clip)} />
              </Suspense>
            </div>
            {finaleClip && (
              <div className="mt-3">
                <Suspense fallback={null}>
                  <ShareToDiscord clip={finaleClip} primary />
                </Suspense>
              </div>
            )}
            <div className="mt-6 flex gap-3">
              {story.best.map((clip) => (
                <button
                  key={clip.id}
                  onClick={() => setFinaleClip(clip)}
                  className="w-40 overflow-hidden rounded-xl border border-white/15 bg-black text-left hover:border-white/40"
                  title={clip.title || clip.highlight?.label || 'Play this clip'}
                >
                  {clip.thumbUrl ? (
                    <img src={clip.thumbUrl} alt="" className="aspect-video w-full object-cover" />
                  ) : (
                    <span className="block aspect-video w-full" />
                  )}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="mt-2 text-lg text-white/85">With Clips on, this is where the best plays of your month come together.</p>
        )}
        <button className="btn btn-primary mt-8" onClick={onClose}>
          Done
        </button>
      </>
    )
  })

  const count = slides.length
  useEffect(() => onSlide?.(active), [active, onSlide])
  const goTo = useCallback((index: number) => {
    const target = scroller.current?.children[index] as HTMLElement | undefined
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  // the slide on screen is the one playing
  useEffect(() => {
    const root = scroller.current
    if (!root) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.index))
      },
      { root, threshold: 0.6 }
    )
    for (const child of Array.from(root.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [count])

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      // typing into a field of the finale (none yet) or a button's own Space stay theirs
      if ((event.target as HTMLElement | null)?.tagName === 'BUTTON' && (event.key === ' ' || event.key === 'Enter')) return
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') goTo(Math.min(count - 1, active + 1))
      else if (event.key === 'ArrowUp' || event.key === 'PageUp') goTo(Math.max(0, active - 1))
      else if (event.key === 'Home') goTo(0)
      else if (event.key === 'End') goTo(count - 1)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [active, count, goTo, onClose])

  return (
    <div className="absolute inset-0">
      <div ref={scroller} className="recap-story h-full overflow-y-auto">
        {slides.map((slide, index) => (
          <section key={slide.key} data-index={index} className="recap-slide relative h-full w-full overflow-hidden">
            {slide.clip && <ClipLayer clip={slide.clip} active={active === index} near={Math.abs(active - index) <= 1} muted={muted} />}
            {slide.clip && <div className="recap-scrim absolute inset-0" aria-hidden />}
            <div className="relative flex h-full max-w-4xl flex-col items-start justify-end px-16 pb-20">{slide.body}</div>
          </section>
        ))}
      </div>

      {/* where you are, and a way to jump: one mark per slide down the right edge */}
      <nav className="absolute top-1/2 right-6 flex -translate-y-1/2 flex-col gap-2" aria-label="Slides">
        {slides.map((slide, index) => (
          <button
            key={slide.key}
            onClick={() => goTo(index)}
            aria-label={`Slide ${index + 1} of ${count}`}
            aria-current={active === index}
            className={`w-1.5 rounded-full transition-all ${active === index ? 'h-6 bg-white' : 'h-1.5 bg-white/35 hover:bg-white/70'}`}
          />
        ))}
      </nav>

      <div className="absolute top-5 right-5 flex gap-2">
        <button
          className="btn btn-ghost"
          onClick={() => setMuted(!muted)}
          aria-pressed={!muted}
          title={muted ? 'Turn the clips’ sound on' : 'Mute the clips'}
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />} Sound
        </button>
        <button className="btn btn-ghost" onClick={onClose} aria-label="Close the recap" title="Close (Esc)">
          <X size={16} />
        </button>
      </div>
    </div>
  )
}
