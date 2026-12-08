import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { monthName, recapLine, recapTitle, type MonthRecap, type RecapMoment } from '@shared/recap'
import { INTRO_S, INTRO_TESSERACT_S, introFrame } from '@shared/recapIntro'
import { api } from '@/lib/api'
import { useGameData } from '@/lib/store'
import { pct } from '@/lib/format'
import { freshCanvas, gpuName, isSoftwareGpu } from '@/lib/glCanvas'
import { ChampIcon } from './icons'
import { flightContext } from './flightGl'
import { RecapIntroRenderer } from './recapIntroGl'

/*
 * The month recap as a film: we fly towards a black hole, fall through its horizon, and behind it
 * the tesseract opens, where the moments of the month are clicked through one by one.
 *
 * Like the flight to the next game (JourneyCanvas) the film has its own clock: it runs in real time
 * while frames come, waits when the window is hidden, and renders smaller on a machine that cannot
 * keep up. A click (or Esc, Space, Enter) skips the film and goes straight to the moments. Without
 * a real GPU, with reduced motion or with the static background there is no film and no moving
 * tesseract, only the moments in front of a still backdrop.
 */
const MAX_STEP = 0.1
/** Average frame time (ms) above which the picture is rendered at a lower resolution. */
const SLOW_FRAME_MS = 26
const PREPARE_TIMEOUT_MS = 30_000
/** Way down the tesseract's shaft per second at the calm drift. */
const DRIFT = 0.22
/** Extra way for every moment that is opened: a short push forward. */
const PUSH = 1.6

const log = (message: string): void => api.logDiag(`recap intro: ${message}`)

function playtime(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}

export interface RecapIntroProps {
  recap: MonthRecap
  /** false: no film, the moments right away (reduced motion, static background) */
  film?: boolean
  onClose: () => void
}

type Stage = 'film' | 'moments'

export function RecapIntro({ recap, film = true, onClose }: RecapIntroProps) {
  const data = useGameData()
  const navigate = useNavigate()
  const hostRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  // the keyboard belongs to the recap while it is open, not to the button that opened it
  useEffect(() => rootRef.current?.focus(), [])
  const [stage, setStage] = useState<Stage>(film ? 'film' : 'moments')
  // false while the shaders are being compiled
  const [ready, setReady] = useState(false)
  // true when the tesseract is drawn behind the moments (false: the still backdrop)
  const [moving, setMoving] = useState(false)
  // slide 0 is the month in numbers, the moments follow
  const [index, setIndex] = useState(0)
  const slides = recap.moments.length + 1
  // what the picture loop reads: where the film should jump to, and which slide is open
  const control = useRef({ skip: false, slide: 0 })
  control.current.slide = index

  useEffect(() => {
    const host = hostRef.current
    if (!host || !film) return
    const canvas = freshCanvas(host)
    canvas.style.opacity = '0'
    canvas.style.transition = 'opacity 0.5s ease-out'
    const toMoments = (): void => setStage('moments')
    const gl = flightContext(canvas)
    if (!gl) {
      log('no film – no WebGL')
      toMoments()
      return () => canvas.remove()
    }
    const release = (): void => void gl.getExtension('WEBGL_lose_context')?.loseContext()
    const gpu = gpuName(gl)
    // dev helper: window.__recapIntroT holds the film at that second (and plays on software rendering)
    const dev = window as { __recapIntroT?: number }
    if (isSoftwareGpu(gpu) && dev.__recapIntroT === undefined) {
      log(`no film – no hardware acceleration (${gpu})`)
      toMoments()
      return () => {
        release()
        canvas.remove()
      }
    }

    let disposed = false
    let rafId = 0
    let renderer: RecapIntroRenderer | null = null
    const SCALE = Math.min(1, window.devicePixelRatio || 1)
    let quality = 1
    const fit = (): void => {
      canvas.width = Math.max(64, Math.round(canvas.clientWidth * SCALE * quality))
      canvas.height = Math.max(64, Math.round(canvas.clientHeight * SCALE * quality))
    }
    fit()
    window.addEventListener('resize', fit)
    const started = performance.now()
    void RecapIntroRenderer.prepare(gl, PREPARE_TIMEOUT_MS, () => disposed).then((prepared) => {
      if (disposed) {
        prepared?.dispose()
        return
      }
      if (!prepared) {
        log(`no film – shaders ${gl.isContextLost() ? 'lost with the context' : 'not ready'} (${gpu})`)
        canvas.style.display = 'none'
        toMoments()
        return
      }
      renderer = prepared
      log(`ready after ${((performance.now() - started) / 1000).toFixed(1)} s (${gpu})`)
      let T = 0
      let last = 0
      let travel = 0
      let slide = 0
      let windowFrames = 0
      let windowTime = 0
      let announced = false
      const frame = (now: number): void => {
        if (disposed) return
        let step = 0
        if (last) {
          const elapsed = now - last
          step = Math.min(MAX_STEP, elapsed / 1000)
          // longer gaps are a hidden window or a busy app, not this machine's speed
          if (elapsed < 250) {
            windowFrames++
            windowTime += elapsed
          }
          if (windowFrames >= 12 && windowTime >= 750) {
            if (windowTime / windowFrames > SLOW_FRAME_MS && quality > 0.55) {
              quality *= 0.8
              fit()
            }
            windowFrames = 0
            windowTime = 0
          }
        } else {
          canvas.style.opacity = '1'
          setReady(true)
          setMoving(true)
        }
        last = now
        if (control.current.skip) T = INTRO_S
        T = Math.min(INTRO_S, T + step)
        const seconds = dev.__recapIntroT ?? T
        const time = now / 1000
        const state = introFrame(seconds)
        if (seconds < INTRO_TESSERACT_S) {
          prepared.drawHole(state, time, canvas.width, canvas.height)
        } else {
          // another moment was opened: the shaft rolls a little and we are pushed on
          const moved = (control.current.slide - slide) * Math.min(1, step * 5)
          slide += moved
          travel += step * DRIFT * state.rush + Math.abs(moved) * PUSH
          prepared.drawTesseract(state.tesseract, travel, slide, time, canvas.width, canvas.height)
        }
        if (seconds >= INTRO_S && !announced) {
          announced = true
          toMoments()
        }
        rafId = requestAnimationFrame(frame)
      }
      rafId = requestAnimationFrame(frame)
    })
    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', fit)
      renderer?.dispose()
      release()
      canvas.remove()
    }
  }, [film])

  const skip = useCallback(() => {
    control.current.skip = true
    // without a picture loop (still compiling) nothing would take us on
    setStage('moments')
  }, [])
  const next = useCallback(() => setIndex((current) => Math.min(slides - 1, current + 1)), [slides])
  const previous = useCallback(() => setIndex((current) => Math.max(0, current - 1)), [])

  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (stage === 'film') {
        if (event.key !== 'Escape' && event.key !== ' ' && event.key !== 'Enter') return
        event.preventDefault()
        skip()
        return
      }
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowRight' || event.key === ' ' || event.key === 'Enter') {
        if (index >= slides - 1) onClose()
        else next()
      } else if (event.key === 'ArrowLeft') previous()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [stage, index, slides, skip, next, previous, onClose])

  const champName = (id: number): string => data?.champions[id]?.name ?? 'a champion'
  const moment: RecapMoment | undefined = index > 0 ? recap.moments[index - 1] : undefined
  const last = index >= slides - 1
  const openGame = (gameId: number): void => {
    onClose()
    navigate(`/games/${gameId}`)
  }

  return createPortal(
    <div
      ref={rootRef}
      tabIndex={-1}
      className={`fixed inset-0 z-[200] bg-black outline-none ${stage === 'film' ? 'cursor-pointer' : ''}`}
      style={{ animation: 'recap-intro-in 0.6s ease-out', WebkitAppRegion: 'no-drag' } as CSSProperties}
      onClick={stage === 'film' ? skip : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={`Recap of ${monthName(recap.year, recap.month)}`}
    >
      <div ref={hostRef} className="absolute inset-0" />
      {/* no moving tesseract (no GPU, reduced motion): a still backdrop in its colours */}
      {stage === 'moments' && !moving && <div className="recap-intro-still absolute inset-0" />}

      {stage === 'film' && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[4%] text-center text-[11px] font-semibold tracking-[0.35em] text-white/55 uppercase">
          {ready ? 'Click to skip' : 'Preparing your month · click to skip'}
        </div>
      )}

      {stage === 'moments' && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center px-6"
          style={{ animation: 'recap-intro-in 0.9s ease-out' }}
        >
          <button className="btn btn-ghost absolute top-5 right-5" onClick={onClose} aria-label="Close the recap" title="Close (Esc)">
            <X size={16} />
          </button>
          <div className="mb-6 text-[11px] font-semibold tracking-[0.35em] text-white/60 uppercase">
            {monthName(recap.year, recap.month)}
          </div>

          <div key={index} className="recap-intro-card w-full max-w-xl px-8 py-9 text-center" aria-live="polite">
            {moment ? (
              <>
                <h2 className="mb-5 text-sm font-bold tracking-[0.25em] text-[#f2c14e] uppercase">{recapTitle(moment.kind)}</h2>
                {moment.championId !== undefined && (
                  <span
                    className="mx-auto mb-5 block w-fit overflow-hidden rounded-full"
                    style={{ boxShadow: '0 0 0 2px #f2c14e, 0 0 34px -6px #f2c14e' }}
                  >
                    <ChampIcon id={moment.championId} size={84} tooltip={false} />
                  </span>
                )}
                <p className="font-display text-2xl leading-snug font-extrabold break-words text-white">{recapLine(moment, champName)}</p>
                {moment.gameId !== undefined && (
                  <button className="btn btn-ghost mt-6" onClick={() => openGame(moment.gameId!)}>
                    Open this game
                  </button>
                )}
              </>
            ) : (
              <>
                <h2 className="mb-5 text-sm font-bold tracking-[0.25em] text-[#f2c14e] uppercase">Your month</h2>
                <p className="font-display text-5xl font-extrabold text-white tabular-nums">{recap.games}</p>
                <p className="mb-5 text-sm text-white/60">{recap.games === 1 ? 'game' : 'games'}</p>
                <p className="text-lg font-semibold text-white/90">
                  {pct(recap.wins / recap.games, 0)} won · {playtime(recap.seconds)} played
                </p>
              </>
            )}
          </div>

          <div className="mt-7 flex items-center gap-4">
            <button className="btn btn-ghost" onClick={previous} disabled={index === 0} aria-label="Previous moment" title="Previous (←)">
              <ChevronLeft size={16} />
            </button>
            <div className="flex items-center gap-1.5" aria-label={`Moment ${index + 1} of ${slides}`}>
              {Array.from({ length: slides }, (_, dot) => (
                <button
                  key={dot}
                  onClick={() => setIndex(dot)}
                  aria-label={`Go to moment ${dot + 1}`}
                  className={`h-1.5 rounded-full transition-all ${dot === index ? 'w-6 bg-[#f2c14e]' : 'w-1.5 bg-white/30 hover:bg-white/60'}`}
                />
              ))}
            </div>
            {last ? (
              <button className="btn btn-primary" onClick={onClose} title="Done (Enter)">
                Done
              </button>
            ) : (
              <button className="btn btn-ghost" onClick={next} aria-label="Next moment" title="Next (→)">
                <ChevronRight size={16} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}
