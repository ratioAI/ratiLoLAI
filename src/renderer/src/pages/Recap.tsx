import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Crown,
  Flame,
  Ghost,
  Heart,
  Hourglass,
  Skull,
  Snowflake,
  Star,
  Swords,
  TrendingDown,
  TrendingUp
} from 'lucide-react'
import { monthName, recapLine, recapTitle, type RecapKind, type RecapMoment, type RecapMonth, type RecapView } from '@shared/recap'
import { api } from '@/lib/api'
import { parseRecapKey } from '@shared/recapIntro'
import { useApp, useGameData } from '@/lib/store'
import { pct } from '@/lib/format'
import { ChampIcon } from '@/components/icons'
import { EmptyState, LoadFailed, PageHeader, PageLoading, errorText } from '@/components/Layout'
import { RecapIntro } from '@/components/RecapIntro'
import { filmAllowed } from '@/lib/film'

const GOOD = '#e3c27a'
const BAD = '#e08473'
const CALM = '#8fb6ff'

const STYLE: Record<RecapKind, { icon: ReactNode; colour: string }> = {
  mostPlayed: { icon: <Heart size={16} />, colour: CALM },
  bestGame: { icon: <Star size={16} />, colour: GOOD },
  feeder: { icon: <Skull size={16} />, colour: BAD },
  serialTroll: { icon: <Skull size={16} />, colour: BAD },
  mvpKing: { icon: <Crown size={16} />, colour: GOOD },
  winStreak: { icon: <Flame size={16} />, colour: GOOD },
  lossStreak: { icon: <Snowflake size={16} />, colour: BAD },
  nemesis: { icon: <Ghost size={16} />, colour: BAD },
  penta: { icon: <Swords size={16} />, colour: GOOD },
  comeback: { icon: <TrendingUp size={16} />, colour: GOOD },
  thrown: { icon: <TrendingDown size={16} />, colour: BAD },
  longest: { icon: <Hourglass size={16} />, colour: CALM }
}

/** "13 h 20 min" – or only minutes for a short month. */
function playtime(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}

/** One moment of the month. Moments about a single game open that game. */
function MomentCard({ moment, champName }: { moment: RecapMoment; champName: (id: number) => string }) {
  const { icon, colour } = STYLE[moment.kind]
  const body = (
    <>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-bold" style={{ color: colour }}>
        {icon} {recapTitle(moment.kind)}
      </h2>
      <div className="flex items-center gap-3">
        {moment.championId !== undefined && (
          <span className="block shrink-0 overflow-hidden rounded-full" style={{ boxShadow: `0 0 0 2px ${colour}` }}>
            <ChampIcon id={moment.championId} size={44} tooltip={false} />
          </span>
        )}
        <span className="min-w-0 text-[15px] leading-snug font-semibold break-words">{recapLine(moment, champName)}</span>
      </div>
    </>
  )
  const className = 'panel block p-5 text-left'
  const style = { borderColor: `${colour}55` }
  return moment.gameId !== undefined ? (
    <Link
      to={`/games/${moment.gameId}`}
      className={`${className} transition-transform hover:-translate-y-0.5`}
      style={style}
      title="Open this game"
    >
      {body}
    </Link>
  ) : (
    <div className={className} style={style}>
      {body}
    </div>
  )
}

function Figure({ icon, value, label }: { icon: ReactNode; value: string; label: string }) {
  return (
    <div className="panel flex items-center gap-3 px-5 py-4">
      <span className="text-accent">{icon}</span>
      <div>
        <div className="text-lg font-bold tabular-nums">{value}</div>
        <div className="text-xs text-muted">{label}</div>
      </div>
    </div>
  )
}

/** Games → Recap: the moments of one month of your saved games, month by month. */
export function Recap() {
  const data = useGameData()
  const { settings } = useApp()
  const [params] = useSearchParams()
  const [view, setView] = useState<RecapView | null>(null)
  // the month that was asked for (…/recap?m=2026-10 after its film); null opens the newest one with games
  const [asked, setAsked] = useState<RecapMonth | null>(() => {
    const month = parseRecapKey(params.get('m'))
    return month ? { ...month, games: 0 } : null
  })
  const [playing, setPlaying] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    const load = () =>
      void api
        .getRecap(asked?.year, asked?.month)
        .then((next) => {
          if (!active) return
          setView(next)
          setLoadError(null)
        })
        .catch((reason) => {
          if (active) setLoadError(errorText(reason))
        })
    load()
    const off = api.on('gameSummary', load)
    return () => {
      active = false
      off()
    }
  }, [asked, reload])

  const champName = (id: number): string => data?.champions[id]?.name ?? 'a champion'
  const recap = view?.recap ?? null
  const months = view?.months ?? []
  // months are newest first: the older month is the next entry
  const index = recap ? months.findIndex((month) => month.year === recap.year && month.month === recap.month) : -1
  const older = index >= 0 ? months[index + 1] : undefined
  const newer = index > 0 ? months[index - 1] : undefined

  return (
    <div className="page-enter mx-auto max-w-6xl p-8">
      <PageHeader title={recap ? monthName(recap.year, recap.month) : 'Recap'}>
        {recap && (
          <>
            <button className="btn btn-ghost" onClick={() => setPlaying(true)} title="Watch this month as a film">
              <Clapperboard size={15} /> Play
            </button>
            <button
              className="btn btn-ghost"
              disabled={!older}
              onClick={() => older && setAsked(older)}
              aria-label="Older month"
              title="Older month"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              className="btn btn-ghost"
              disabled={!newer}
              onClick={() => newer && setAsked(newer)}
              aria-label="Newer month"
              title="Newer month"
            >
              <ChevronRight size={16} />
            </button>
          </>
        )}
        <Link to="/games" className="btn btn-ghost">
          All games
        </Link>
      </PageHeader>
      {!view ? (
        loadError ? (
          <LoadFailed what="The recap" error={loadError} onRetry={() => setReload((n) => n + 1)} />
        ) : (
          <PageLoading />
        )
      ) : !recap ? (
        <EmptyState icon={<CalendarDays size={28} />} title="No games yet">
          Play a game with ratioAI running – the moments of your month show up here.
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <Figure icon={<Swords size={20} />} value={String(recap.games)} label={recap.games === 1 ? 'game' : 'games'} />
            <Figure
              icon={<Crown size={20} />}
              value={pct(recap.wins / recap.games, 0)}
              label={`win rate (${recap.wins} of ${recap.games})`}
            />
            <Figure icon={<Clock size={20} />} value={playtime(recap.seconds)} label="played" />
          </div>
          <div key={`${recap.year}-${recap.month}`} className="stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {recap.moments.map((moment) => (
              <MomentCard key={moment.kind} moment={moment} champName={champName} />
            ))}
          </div>
        </>
      )}
      {playing && recap && <RecapIntro recap={recap} film={filmAllowed(settings?.ui.background)} onClose={() => setPlaying(false)} />}
    </div>
  )
}
