import type { ReactNode } from 'react'
import { CircleHelp } from 'lucide-react'

/*
 * Short explanations for the app's own numbers, shown where they appear. The wording follows the
 * code that computes them (shared/analysis.ts, shared/summary.ts, shared/will.ts) – change both together.
 */
export const GLOSSARY = {
  winRate: 'Share of games won on this patch, counted from the matches your own crawler collected.',
  pickRate: 'Share of all crawled matches in which this champion was picked.',
  banRate: 'Share of all crawled matches in which this champion was banned.',
  tier: 'Rank within its role on this patch: S+ is the top 5 %, S the next 10 %, A the next 20 %, B and C the next 25 % each, D the rest. Ranked by win rate (smoothed, so a few lucky games do not count much) plus a little pick and ban rate. In ARAM only the win rate counts.',
  impact:
    'Impact score from 0 to 100 against your own team; 50 is an average teammate. Built from your share of damage, damage taken, healing and shielding, deaths (fewer is better) and kill participation.',
  will: 'Will to win from 0 to 100: effort, not skill or result. Teamplay (fighting together), spirit (winning kills while behind) and drive (taking buildings while ahead), minus time spent AFK and a surrender. 50 is a typical team. A fun heuristic, not a verdict.',
  mvp: 'Highest impact score on your team in that game.',
  troll: 'Lowest impact score on your team in that game. A joke stat, not a verdict.',
  mvpRate: 'Share of their games in which this player was MVP.',
  trollRate: 'Share of their games in which this player had the lowest impact on your team.'
} as const

export type GlossaryKey = keyof typeof GLOSSARY

/**
 * A small "?" next to a label that explains it on hover and on keyboard focus. `below` opens the
 * explanation under the label (for table headers at the top of a panel, where above would be cut off),
 * `end` lets it grow to the left (for columns near the right edge).
 */
export function Help({
  term,
  below = false,
  end = false,
  className = ''
}: {
  term: GlossaryKey
  below?: boolean
  /** right-aligned column near the panel's right edge */
  end?: boolean
  className?: string
}) {
  return (
    <span
      className={`tooltip inline-flex align-middle ${below ? 'tooltip-below' : ''} ${end ? 'tooltip-end' : ''} ${className}`}
      tabIndex={0}
      role="note"
      aria-label={GLOSSARY[term]}
    >
      <CircleHelp size={12} className="text-muted/70 hover:text-text" aria-hidden />
      <span className="tooltip-body text-left font-normal whitespace-normal text-text">{GLOSSARY[term]}</span>
    </span>
  )
}

/** A label with its "?" right after it. */
export function Term({ term, children, below, end }: { term: GlossaryKey; children: ReactNode; below?: boolean; end?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      {children}
      <Help term={term} below={below} end={end} />
    </span>
  )
}
