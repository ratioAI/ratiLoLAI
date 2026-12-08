import { Link } from 'react-router-dom'
import { Download, Info, Play, Square, Trash2, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { GameMode } from '@shared/types'
import type { StatsImportRow } from '@shared/statsPack'
import { GAME_MODES, PLATFORMS } from '@shared/types'
import { api } from '@/lib/api'
import { num, timeAgo } from '@/lib/format'
import { useApp } from '@/lib/store'
import { PageHeader, errorText } from '@/components/Layout'

export function Data() {
  const { crawler, settings, setSettings, patches, data, refreshPatches, mode, statsVersion } = useApp()
  const [crawlMode, setCrawlMode] = useState<GameMode>(mode)
  // what is already saved on disk for the selected mode and current patch (the crawler status only
  // knows about the current run, so after a restart it would show 0)
  const [saved, setSaved] = useState<number | null>(null)
  useEffect(() => {
    let active = true
    void api.getPatches(crawlMode).then((list) => {
      if (active) setSaved(list.find((entry) => entry.patch === (crawler?.patch ?? data?.patch))?.matches ?? 0)
    })
    return () => {
      active = false
    }
  }, [crawlMode, data?.patch, crawler?.patch, statsVersion])
  const totalMatches = Math.max(crawler?.mode === crawlMode ? (crawler?.matchesTotal ?? 0) : 0, saved ?? 0)
  const running = !!crawler?.running
  const elapsed = crawler?.startedAt ? (Date.now() - crawler.startedAt) / 1000 : 0
  // Wait 30 s before showing a rate, the first numbers are too noisy
  const perMin = elapsed > 30 && crawler ? (crawler.matchesThisRun / elapsed) * 60 : 0
  const progress = crawler && settings ? Math.min(1, crawler.matchesThisRun / settings.crawler.maxMatchesPerRun) : 0
  const platforms = settings
    ? [settings.platform, ...settings.crawler.extraPlatforms.filter((platform) => platform !== settings.platform)]
    : []

  return (
    <div className="page-enter mx-auto max-w-5xl p-8">
      <PageHeader title="Data & crawler">
        {running ? (
          <button className="btn btn-ghost" onClick={() => api.crawlerStop()}>
            <Square size={15} /> Stop
          </button>
        ) : (
          <>
            <div className="flex rounded-xl border border-line bg-bg-2 p-1">
              {(['ranked', 'aram'] as GameMode[]).map((gameMode) => (
                <button
                  key={gameMode}
                  onClick={() => setCrawlMode(gameMode)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${crawlMode === gameMode ? 'bg-panel-2 text-accent' : 'text-muted'}`}
                >
                  {GAME_MODES[gameMode].label}
                </button>
              ))}
            </div>
            <button className="btn btn-primary" disabled={!settings?.hasApiKey} onClick={() => api.crawlerStart(crawlMode)}>
              <Play size={15} /> {crawlMode === 'aram' ? 'Start ARAM crawler' : 'Start crawler'}
            </button>
          </>
        )}
      </PageHeader>

      {!settings?.hasApiKey && (
        <div className="panel mb-5 flex items-center gap-3 border-gold/40 p-4 text-sm">
          <Info size={18} className="text-gold" />
          <span className="flex-1">The crawler needs a (free) Riot API key – or import a stats file a friend exported.</span>
          <Link to="/settings" className="btn btn-ghost">
            Open settings
          </Link>
        </div>
      )}

      {settings && (
        <label className="panel mb-5 flex cursor-pointer items-center gap-3 p-4 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[#c58bff]"
            checked={settings.crawler.autoCrawl}
            onChange={async (event) =>
              setSettings(await api.saveSettings({ crawler: { ...settings.crawler, autoCrawl: event.target.checked } }))
            }
          />
          <span className="flex-1">
            <b>Crawl automatically</b>
            <span className="text-muted">
              {' '}
              – two minutes after start and every 6 hours (ARAM, then ranked). Crawled matches are kept across updates; each run only adds
              new ones.
            </span>
          </span>
        </label>
      )}

      <div className="panel mb-5 p-6">
        <div className="mb-2 flex items-center justify-between text-sm">
          <span className="font-semibold">
            {crawler?.message ?? 'Ready'}
            {crawler?.phase === 'error' && <span className="ml-2 text-loss">({crawler.lastError})</span>}
          </span>
          <span className="text-muted">Patch {crawler?.patch ?? data?.patch ?? '–'}</span>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-bg-2">
          <div
            className={`h-full rounded-full bg-gradient-to-r from-accent to-[#4ea3ff] transition-all ${running ? 'animate-pulse' : ''}`}
            style={{ width: `${progress * 100}%` }}
          />
        </div>
        <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
          <Metric label="New matches (this run)" value={num(crawler?.matchesThisRun ?? 0)} />
          <Metric label={`Saved matches (${GAME_MODES[crawlMode].label})`} value={num(totalMatches)} />
          <Metric label="Players processed" value={`${num(crawler?.playersDone ?? 0)} / ${num(crawler?.players ?? 0)}`} />
          <Metric label="Matches / minute" value={perMin ? perMin.toFixed(1) : '–'} />
          <Metric label="API requests" value={num(crawler?.requests ?? 0)} />
          <Metric label="Old-patch games skipped" value={num(crawler?.skippedOldPatch ?? 0)} />
          <Metric label="Regions" value={platforms.map((platform) => PLATFORMS[platform].label).join(', ') || '–'} />
          <Metric
            label="Seed"
            value={
              settings?.crawler.seedTiers.map((tier) => ({ CHALLENGER: 'Chall', GRANDMASTER: 'GM', MASTER: 'Master' })[tier]).join(' · ') ||
              '–'
            }
          />
        </div>
      </div>

      <ShareData running={running} />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="panel p-5">
          <h2 className="mb-3 text-sm font-bold tracking-wide text-muted uppercase">Stored patches ({GAME_MODES[mode].label})</h2>
          {patches.length ? (
            <div className="space-y-2">
              {patches.map((patchStats) => (
                <div key={patchStats.patch} className="flex items-center gap-3 rounded-xl bg-bg-2 px-3 py-2 text-sm">
                  <span className="font-bold">{patchStats.patch}</span>
                  <span className="flex-1 text-muted">
                    {num(patchStats.matches)} matches · {timeAgo(patchStats.updatedAt)}
                  </span>
                  <button
                    className="text-muted hover:text-loss"
                    title="Delete this patch's data"
                    onClick={async () => {
                      if (confirm(`Delete all statistics for patch ${patchStats.patch}?`)) {
                        await api.resetStats(patchStats.patch, mode)
                        await refreshPatches()
                      }
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">Nothing collected yet.</p>
          )}
        </div>
        <div className="panel p-5 text-sm leading-relaxed text-muted">
          <h2 className="mb-3 text-sm font-bold tracking-wide uppercase">How it works</h2>
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>Fetches the Challenger, Grandmaster and Master players of your region(s).</li>
            <li>Downloads their recent matches incl. timeline (purchase order, skills).</li>
            <li>Only counts games of the current patch; remakes are ignored.</li>
            <li>Computes win rate (Bayesian-smoothed), pick & ban rate and the tiers from them.</li>
            <li>
              ARAM: starts with high-elo players and adds everyone from each ARAM game to the pool. These builds are also used for ARAM:
              Mayhem (Riot blocks Mayhem itself in the API).
            </li>
          </ol>
          <p className="mt-3">
            A development or personal key allows 100 requests / 2 min – about <b className="text-text">20–25 matches per minute</b> (each
            match needs 2 requests). Let it run in the background – progress is saved continuously and resumed on every start.
          </p>
        </div>
      </div>
    </div>
  )
}

/** What an import did, one line per patch: taken over, or left alone because yours has more matches. */
function importLines(rows: StatsImportRow[]): string[] {
  return rows.map((row) => {
    const what = `${row.patch} ${GAME_MODES[row.mode].label}`
    return row.decision === 'kept'
      ? `Kept your own ${what} – it has at least as many matches`
      : `Imported ${what} (${num(row.matches)} matches)`
  })
}

/**
 * Export everything you crawled as one file, or import a friend's: with it tier lists and builds
 * work without a Riot API key and without crawling. Nothing is sent anywhere by the app.
 */
function ShareData({ running }: { running: boolean }) {
  const { refreshPatches } = useApp()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; lines: string[] } | null>(null)
  const run = async (work: () => Promise<string[] | null>): Promise<void> => {
    setBusy(true)
    try {
      const lines = await work()
      // null: the file dialog was cancelled, the last result stays
      if (lines) setResult({ ok: true, lines })
    } catch (error) {
      setResult({ ok: false, lines: [errorText(error)] })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="panel mb-5 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex-1 text-sm font-bold tracking-wide text-muted uppercase">Share your data</h2>
        <button
          className="btn btn-ghost"
          disabled={busy}
          title="Save every crawled patch as one file you can send to friends"
          onClick={() =>
            run(async () => {
              const saved = await api.exportStats()
              return saved ? [`Exported ${saved.patches} ${saved.patches === 1 ? 'patch' : 'patches'} (${num(saved.matches)} matches) to ${saved.file}`] : null
            })
          }
        >
          <Upload size={15} /> Export
        </button>
        <button
          className="btn btn-ghost"
          disabled={busy || running}
          title={running ? 'Stop the crawler before importing' : 'Take over the patches of a stats file – no Riot API key needed'}
          onClick={() =>
            run(async () => {
              const rows = await api.importStats()
              if (!rows) return null
              await refreshPatches()
              return importLines(rows)
            })
          }
        >
          <Download size={15} /> Import
        </button>
      </div>
      {result && (
        <ul className={`mt-3 space-y-1 text-sm ${result.ok ? 'text-muted' : 'text-loss'}`} role="status">
          {result.lines.map((line) => (
            <li key={line} className="break-all">
              {line}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-lg font-bold tabular-nums">{value}</div>
      <div className="text-xs text-muted">{label}</div>
    </div>
  )
}
