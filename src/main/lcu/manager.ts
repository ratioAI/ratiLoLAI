import type {
  ChampionBuild,
  ChampSelectState,
  ClientStatus,
  ClientSummoner,
  GameMode,
  ImportResult,
  LiveGameState,
  LoadingPlayer,
  LoadingState,
  MayhemPersonal,
  Settings,
  StatRole,
  StaticData
} from '@shared/types'
import { QUEUE_IDS, statsModeOf } from '@shared/types'
import { acceptDelayMs } from './acceptDelay'
import { buildSummary, type CurvePoint, type GameSummary, type RawGame, type RawTimeline } from '@shared/summary'
import { readEffort, type EffortSignals } from '@shared/will'
import { modeResults, personalMayhemStats, type LcuHistory } from '../mayhem'
import { mergeResults, type GameResults } from '../records'
import { encounterTargets, toEncounter, type EncounterStats } from '@shared/encounters'
import { fetchAllGameData, parseLiveData, parseLiveEvents } from '../live/liveClient'
import type { LiveEvent } from '@shared/liveEvents'
import {
  buildItemSet,
  buildRunePagePayload,
  isOurItemSet,
  orderSpells,
  parseChampSelect,
  regionToPlatform,
  isOurRunePage,
  type RawSession,
  type StoredItemSet
} from './champSelect'
import { DEFAULT_LEAGUE_PATHS, findCredentials } from './credentials'
import { parseClientGameSettings, readGameCfg, type GameWindowSettings } from './gameSettings'
import { LcuClient, type LcuEvent } from './lcuClient'

export interface LcuManagerDeps {
  settings(): Settings
  staticData(): Promise<StaticData>
  build(championId: number, role: StatRole | null, mode: GameMode): Promise<ChampionBuild | null>
  emit: {
    client(status: ClientStatus): void
    champSelect(state: ChampSelectState | null): void
    live(state: LiveGameState | null): void
    imported(result: ImportResult & { championId: number }): void
    loading(state: LoadingState | null): void
    summary(summary: GameSummary): void
    /** Everyone accepted (ready check went straight to champ select). The app jumps to a new galaxy. */
    matchAccepted(): void
  }
  /** Gold/kill lead recorded from the live data, used when the client has no timeline. */
  liveCurve(): CurvePoint[]
  /** Extra sources for the loading-screen win rates (our saved games, the Riot API). */
  records?: {
    local(puuids: string[], mode: 'mayhem' | 'aram'): Promise<Map<string, GameResults>>
    riot(puuid: string, mode: 'mayhem' | 'aram'): Promise<GameResults | null>
  }
  /** What your saved games say about the other players of a game (see GameStore.encounters). */
  encounters?(me: string | null, puuids: string[], excludeGameId: number | null): Promise<Map<string, EncounterStats>>
  /** The whole event feed of each live poll (automatic clips); called right after emit.live. */
  liveEvents?(events: LiveEvent[], state: LiveGameState | null): void
  /** The gameflow phase changed (the recorder starts with InProgress and stops when the game is over). */
  phase?(phase: string): void
  log?(message: string): void
  /** Keeps a raw answer of the game for diagnostics: everything Riot sends, not just what we parse. */
  dump?(name: string, data: unknown): void
}

const POLL_MS = 3000
const LIVE_POLL_MS = 2000

/**
 * The map skin mutator ("MapSkin_Map12_Bloom", "MapSkin_HA_Bilgewater", …) named anywhere in a
 * gameflow session, null when there is none.
 */
export function findMapSkin(session: unknown): string | null {
  let text: string
  try {
    text = JSON.stringify(session ?? null)
  } catch {
    return null
  }
  return /MapSkin_[A-Za-z0-9_]+/.exec(text)?.[0] ?? null
}

interface PerkPage {
  id: number
  name: string
  isDeletable: boolean
  isEditable: boolean
  current: boolean
}

interface ReadyCheck {
  state?: string
  playerResponse?: string
  /** seconds since the ready check started */
  timer?: number
}

/**
 * Keeps a connection to the local League client (LCU). Follows the gameflow, parses champ select,
 * auto-imports builds and polls live game data.
 */
export class LcuManager {
  private client: LcuClient | null = null
  private status: ClientStatus = { connected: false, phase: 'None', summoner: null }
  private champSelectState: ChampSelectState | null = null
  private liveState: LiveGameState | null = null
  private lastAutoImport = ''
  private queue: { id: number | null; gameMode: string | null } = { id: null, gameMode: null }
  private importTimer: NodeJS.Timeout | null = null
  private gameQueueId: number | null = null
  private gameMapSkin: string | null = null
  /** ARAM/Mayhem have no lock-in, so we import once the champion has been stable for this long. */
  private static readonly ARAM_IMPORT_DELAY_MS = 1500
  private pollTimer: NodeJS.Timeout | null = null
  private liveTimer: NodeJS.Timeout | null = null
  private connecting = false

  constructor(private readonly deps: LcuManagerDeps) {}

  start(): void {
    const tick = async (): Promise<void> => {
      if (!this.client && !this.connecting) await this.tryConnect()
      this.pollTimer = setTimeout(tick, POLL_MS)
    }
    void tick()
  }

  stop(): void {
    this.cancelAccept()
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.stopLivePolling()
    this.client?.close()
  }

  getStatus(): ClientStatus {
    return this.status
  }
  getChampSelect(): ChampSelectState | null {
    return this.champSelectState
  }
  getLive(): LiveGameState | null {
    return this.liveState
  }

  /**
   * League's video settings (window mode, resolution): from the client, or Config/game.cfg in the
   * install folder when the client isn't reachable. Null when neither is available.
   */
  async gameWindowSettings(): Promise<GameWindowSettings | null> {
    const fromClient = this.client ? await this.client.get<unknown>('/lol-game-settings/v1/game-settings').catch(() => null) : null
    const client = parseClientGameSettings(fromClient)
    if (client?.width && client.height) return client
    // the client often leaves the resolution out (0×0): game.cfg has it
    const cfg = await readGameCfg([this.deps.settings().leaguePath, ...DEFAULT_LEAGUE_PATHS])
    if (!client) return cfg
    return cfg?.width && cfg.height ? { ...client, width: cfg.width, height: cfg.height, source: 'client + game.cfg' } : client
  }

  private setStatus(patch: Partial<ClientStatus>): void {
    this.status = { ...this.status, ...patch }
    this.deps.emit.client(this.status)
  }

  private async tryConnect(): Promise<void> {
    this.connecting = true
    try {
      const credentials = await findCredentials(this.deps.settings().leaguePath || undefined)
      if (!credentials) return
      const client = new LcuClient(credentials)
      await client.connect([
        'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase',
        'OnJsonApiEvent_lol-champ-select_v1_session',
        'OnJsonApiEvent_lol-matchmaking_v1_ready-check',
        'OnJsonApiEvent_lol-summoner_v1_current-summoner'
      ])
      this.client = client
      client.on('event', (event: LcuEvent) => void this.onEvent(event))
      client.on('close', () => this.onDisconnect())

      const [summoner, phase, session] = await Promise.all([
        this.fetchSummoner(),
        client.get<string>('/lol-gameflow/v1/gameflow-phase').catch(() => 'None'),
        client.get<RawSession>('/lol-champ-select/v1/session').catch(() => null)
      ])
      this.setStatus({ connected: true, summoner, phase })
      this.onPhase(phase)
      if (session) {
        await this.fetchQueue()
        this.onChampSelect(session)
      }
    } catch {
      this.client?.close()
      this.client = null
    } finally {
      this.connecting = false
    }
  }

  private onDisconnect(): void {
    if (!this.client) return
    this.client = null
    this.champSelectState = null
    this.deps.emit.champSelect(null)
    this.setStatus({ connected: false, phase: 'None', summoner: null })
  }

  private async fetchSummoner(): Promise<ClientSummoner | null> {
    if (!this.client) return null
    try {
      const [summoner, region] = await Promise.all([
        this.client.get<{ gameName: string; tagLine: string; puuid: string; summonerLevel: number; profileIconId: number }>(
          '/lol-summoner/v1/current-summoner'
        ),
        this.client.get<{ region: string }>('/riotclient/region-locale').catch(() => ({ region: '' }))
      ])
      return {
        gameName: summoner.gameName,
        tagLine: summoner.tagLine,
        puuid: summoner.puuid,
        summonerLevel: summoner.summonerLevel,
        profileIconId: summoner.profileIconId,
        platform: regionToPlatform(region.region)
      }
    } catch {
      return null
    }
  }

  private async fetchQueue(): Promise<void> {
    try {
      const session = await this.client?.get<{ gameData?: { queue?: { id?: number; gameMode?: string } } }>('/lol-gameflow/v1/session')
      this.queue = { id: session?.gameData?.queue?.id ?? null, gameMode: session?.gameData?.queue?.gameMode ?? null }
    } catch {
      this.queue = { id: null, gameMode: null }
    }
  }

  private async onEvent(event: LcuEvent): Promise<void> {
    switch (event.uri) {
      case '/lol-gameflow/v1/gameflow-phase':
        this.setStatus({ phase: String(event.data) })
        if (event.data === 'ChampSelect') await this.fetchQueue()
        this.onPhase(String(event.data))
        break
      case '/lol-champ-select/v1/session':
        if (event.eventType === 'Delete') {
          this.champSelectState = null
          this.lastAutoImport = ''
          this.queue = { id: null, gameMode: null }
          this.deps.emit.champSelect(null)
        } else {
          if (this.queue.id === null) await this.fetchQueue()
          this.onChampSelect(event.data as RawSession)
        }
        break
      case '/lol-matchmaking/v1/ready-check':
        this.onReadyCheck(event.data as ReadyCheck | null)
        break
      case '/lol-summoner/v1/current-summoner':
        this.setStatus({ summoner: await this.fetchSummoner() })
        break
    }
  }

  // --- auto accept ---

  private acceptTimer: NodeJS.Timeout | null = null

  private cancelAccept(): void {
    if (this.acceptTimer) clearTimeout(this.acceptTimer)
    this.acceptTimer = null
  }

  /**
   * Accepts the ready check after a random, human-like delay instead of the moment it pops.
   * Uses the same client endpoint as the Accept button. If the player answers themselves or the
   * check ends first, the pending accept is dropped.
   */
  private onReadyCheck(readyCheck: ReadyCheck | null): void {
    const clientSettings = this.deps.settings().client
    const open = readyCheck?.state === 'InProgress' && readyCheck.playerResponse === 'None'
    if (!clientSettings.autoAccept || !open) return this.cancelAccept()
    if (this.acceptTimer) return
    const delay = acceptDelayMs(clientSettings.acceptDelay, readyCheck?.timer)
    this.acceptTimer = setTimeout(async () => {
      this.acceptTimer = null
      // re-check right before accepting, the state may have changed during the delay
      const latest = await this.client?.get<ReadyCheck>('/lol-matchmaking/v1/ready-check').catch(() => null)
      if (!this.deps.settings().client.autoAccept || latest?.state !== 'InProgress' || latest.playerResponse !== 'None') return
      await this.client?.request('POST', '/lol-matchmaking/v1/ready-check/accept').catch(() => undefined)
    }, delay)
  }

  // --- party & loading screen ---

  private currentGameId: number | null = null

  /**
   * Post-game summary from the client's match history (all ten players, augments) plus its timeline
   * (gold per minute, kills). The entry can take a while to show up, so we retry for about 2 minutes.
   */
  private async fetchSummary(gameId: number): Promise<void> {
    for (let attempt = 0; attempt < 24; attempt++) {
      const client = this.client
      if (!client) return
      const game = await client.get<RawGame>(`/lol-match-history/v1/games/${gameId}`).catch(() => null)
      if (game?.participants?.length) {
        const timeline = await client.get<RawTimeline>(`/lol-match-history/v1/game-timelines/${gameId}`).catch(() => null)
        const summary = buildSummary(game, timeline, this.status.summoner?.puuid ?? null, this.premadePuuids, this.deps.liveCurve())
        this.deps.emit.summary(summary)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 5000))
    }
  }

  /** games the client couldn't give us the will-to-win signals for in this session (too old, other account) */
  private effortMissing = new Set<number>()

  /**
   * The will-to-win signals of a game saved before 1.3.3, read from the client's match history and
   * timeline. Null when the client isn't connected or doesn't have the game (asked once per session).
   */
  async effortOf(summary: GameSummary): Promise<EffortSignals | null> {
    const client = this.client
    if (!client || this.effortMissing.has(summary.gameId)) return null
    const game = await client.get<RawGame>(`/lol-match-history/v1/games/${summary.gameId}`).catch(() => null)
    const timeline = game?.participants?.length
      ? await client.get<RawTimeline>(`/lol-match-history/v1/game-timelines/${summary.gameId}`).catch(() => null)
      : null
    // same participantId → puuid mapping as buildSummary
    const puuidOf = new Map(
      (game?.participants ?? []).map((participant) => [
        participant.participantId,
        game?.participantIdentities?.find((identity) => identity.participantId === participant.participantId)?.player?.puuid ??
          String(participant.participantId)
      ])
    )
    const allies = new Set(summary.players.filter((player) => player.ally).map((player) => player.puuid))
    const myTeam = game?.participants.find((participant) => allies.has(puuidOf.get(participant.participantId) ?? ''))?.teamId
    if (!game || !myTeam) {
      this.effortMissing.add(summary.gameId)
      return null
    }
    return readEffort(game, timeline, myTeam, puuidOf)
  }

  private premades: string[] = []
  private premadePuuids = new Set<string>()
  private loadingState: LoadingState | null = null
  private loadingGame: number | null = null

  getLoading(): LoadingState | null {
    return this.loadingState
  }

  private async riotIdOf(puuid: string): Promise<string> {
    const summoner = await this.client
      ?.get<{ gameName?: string; tagLine?: string }>(`/lol-summoner/v2/summoners/puuid/${puuid}`)
      .catch(() => null)
    return summoner?.gameName ? `${summoner.gameName}#${summoner.tagLine ?? ''}` : ''
  }

  /** Remembers who is in the lobby with us, shown as premades during the game. */
  private async fetchParty(): Promise<void> {
    const lobby = await this.client?.get<{ members?: { puuid?: string }[] }>('/lol-lobby/v2/lobby').catch(() => null)
    const myPuuid = this.status.summoner?.puuid
    const puuids = (lobby?.members ?? []).map((member) => member.puuid).filter((puuid): puuid is string => !!puuid && puuid !== myPuuid)
    if (!puuids.length && !lobby) return // no lobby right now, keep what we had
    this.premadePuuids = new Set(puuids)
    this.premades = (await Promise.all(puuids.map((puuid) => this.riotIdOf(puuid)))).filter(Boolean)
  }

  /**
   * Loading screen: takes the players from the game session and looks up each one's recent games in
   * this mode from the client's match history (same data the in-client profile shows).
   */
  private async fetchLoading(): Promise<void> {
    const client = this.client
    if (!client) return
    type SessionPlayer = { puuid?: string; championId?: number; gameName?: string; tagLine?: string; summonerName?: string }
    const session = await client
      .get<{
        gameData?: { gameId?: number; queue?: { id?: number; gameMode?: string }; teamOne?: SessionPlayer[]; teamTwo?: SessionPlayer[] }
      }>('/lol-gameflow/v1/session')
      .catch(() => null)
    const gameData = session?.gameData
    const queueId = gameData?.queue?.id ?? null
    // KIWI is the internal gameMode of ARAM: Mayhem
    const mode: LoadingState['mode'] | null =
      gameData?.queue?.gameMode === 'KIWI' || (queueId !== null && (QUEUE_IDS.mayhem as readonly number[]).includes(queueId))
        ? 'mayhem'
        : gameData?.queue?.gameMode === 'ARAM' || (queueId !== null && (QUEUE_IDS.aram as readonly number[]).includes(queueId))
          ? 'aram'
          : null
    if (!gameData || !mode || gameData.gameId === this.loadingGame) return
    this.loadingGame = gameData.gameId ?? null
    const myPuuid = this.status.summoner?.puuid
    const myTeam = (gameData.teamOne ?? []).some((player) => player.puuid === myPuuid) ? (gameData.teamOne ?? []) : (gameData.teamTwo ?? [])
    const everyone = [...(gameData.teamOne ?? []), ...(gameData.teamTwo ?? [])].filter((player) => player.puuid)
    const players: LoadingPlayer[] = everyone.map((player) => {
      const riotId = player.gameName ? `${player.gameName}#${player.tagLine ?? ''}` : (player.summonerName ?? '')
      const me = player.puuid === myPuuid
      const premade = this.premadePuuids.has(player.puuid!)
      // A stranger the game session doesn't name is hidden by the game (streamer mode, "Hide My Name").
      // Riot does not allow identifying or analysing hidden players: no name lookup, no stats, no badge
      const hidden = !riotId && !me && !premade
      return {
        puuid: player.puuid!,
        riotId,
        championId: player.championId ?? 0,
        ally: myTeam.includes(player),
        me,
        premade,
        record: null,
        loading: !hidden,
        hidden
      }
    })
    const visible = players.filter((player) => !player.hidden)
    this.loadingState = { mode, players }
    this.deps.emit.loading(this.loadingState)

    // Win rates come from three sources, merged by game id so nothing is counted twice:
    // 1. our own saved games (every game played with ratioAI, so premades add up over time)
    // 2. the player's client match history (the client often returns little or nothing for others)
    // 3. the Riot API for players that still have only a few games (needs an API key, rate limited)
    const local =
      (await this.deps.records
        ?.local(
          visible.map((player) => player.puuid),
          mode
        )
        .catch(() => null)) ?? new Map()
    // Nemesis & co: strangers only, never you or the people you queued with
    const strangers = encounterTargets(visible)
    const met =
      (await this.deps.encounters?.(myPuuid ?? null, strangers, gameData.gameId ?? null).catch(() => null)) ??
      new Map<string, EncounterStats>()
    const fromClient = new Map<string, GameResults>()
    const update = (player: LoadingPlayer, ...extra: (GameResults | null)[]): void => {
      if (player.hidden) return
      const record = mergeResults(local.get(player.puuid), fromClient.get(player.puuid), ...extra)
      player.record = record.games ? record : null
      player.encounter = strangers.includes(player.puuid) ? toEncounter(met.get(player.puuid), player.riotId) : null
    }
    const publish = (): void => {
      if (this.loadingState?.players === players) this.deps.emit.loading({ mode, players: [...players] })
    }
    for (const player of players) update(player)
    publish()

    // names and client history, three at a time so we don't hammer the client while the game loads
    const pending = [...visible]
    const worker = async (): Promise<void> => {
      for (let player = pending.shift(); player; player = pending.shift()) {
        // only you and the people you queued with get here without a name (their names you see anyway)
        if (!player.riotId) player.riotId = await this.riotIdOf(player.puuid)
        const history = await client
          .get<LcuHistory>(`/lol-match-history/v1/products/lol/${player.puuid}/matches?begIndex=0&endIndex=99`)
          .catch(() => null)
        if (history) fromClient.set(player.puuid, modeResults(history, player.puuid, mode))
        update(player)
        player.loading = !!this.deps.records && (player.record?.games ?? 0) < LcuManager.ENOUGH_GAMES
        publish()
      }
    }
    await Promise.all([worker(), worker(), worker()])

    // players with too few games: ask the Riot API, one after another (the rate limiter paces it)
    for (const player of players) {
      if (!player.loading) continue
      const fromRiot = await this.deps.records!.riot(player.puuid, mode).catch(() => null)
      update(player, fromRiot)
      player.loading = false
      publish()
    }
    this.deps.log?.(
      `loading screen records: ${players
        .map((player) =>
          player.hidden
            ? 'hidden player (no lookups)'
            : `${player.riotId.split('#')[0] || '?'} ${player.record ? `${player.record.wins}/${player.record.games}` : '–'} (saved ${local.get(player.puuid)?.size ?? 0}, client ${fromClient.get(player.puuid)?.size ?? '✗'})`
        )
        .join(', ')}`
    )
  }

  /** below this many games a player's record is filled up from the Riot API */
  private static readonly ENOUGH_GAMES = 5

  private lastPhase = 'None'

  private onPhase(phase: string): void {
    if (phase === 'ChampSelect' && this.lastPhase === 'ReadyCheck') this.deps.emit.matchAccepted()
    this.lastPhase = phase
    this.deps.phase?.(phase)
    if (['Lobby', 'Matchmaking', 'ReadyCheck', 'ChampSelect'].includes(phase)) void this.fetchParty()
    if (phase === 'InProgress') void this.fetchLoading()
    else if (this.loadingState) {
      this.loadingState = null
      this.loadingGame = null
      this.deps.emit.loading(null)
    }
    if (['PreEndOfGame', 'WaitingForStats', 'EndOfGame'].includes(phase) && this.currentGameId) {
      const gameId = this.currentGameId
      this.currentGameId = null
      this.fetchSummary(gameId).catch((error) =>
        this.deps.log?.(`game summary ${gameId} failed – ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
      )
    }
    if (phase === 'InProgress') {
      // remember queue and game id of the running game, the champ select queue is cleared when it ends
      void this.client
        ?.get<{ gameData?: { gameId?: number; queue?: { id?: number } } }>('/lol-gameflow/v1/session')
        .then((session) => {
          this.gameQueueId = session?.gameData?.queue?.id ?? null
          this.currentGameId = session?.gameData?.gameId ?? null
          // ARAM's map 12 comes in skins (Koeshin's Crossing, Butcher's Bridge, …), one with its own
          // augment pool. Where the session keeps the skin isn't documented, so look for the mutator
          // anywhere in it and keep the whole answer (logs/live-session.json) to check
          this.gameMapSkin = findMapSkin(session)
          this.deps.dump?.('session', session)
          this.deps.log?.(`game session: map skin ${this.gameMapSkin ?? 'not in the session'}`)
        })
        .catch(() => undefined)
      this.startLivePolling()
    } else {
      this.gameQueueId = null
      this.gameMapSkin = null
      this.stopLivePolling()
    }
  }

  /** Queue id of the game in progress (2400 = ARAM: Mayhem), null when unknown. */
  getGameQueueId(): number | null {
    return this.gameQueueId
  }

  /** Map skin mutator of the game in progress ("MapSkin_Map12_Bloom"), null when the session names none. */
  getGameMapSkin(): string | null {
    return this.gameMapSkin
  }

  private onChampSelect(session: RawSession): void {
    const state = parseChampSelect(session, this.queue.id, this.queue.gameMode)
    this.champSelectState = state
    this.deps.emit.champSelect(state)
    if (!state?.myChampionId) return
    const aramLike = state.mode === 'aram' || state.mode === 'mayhem'
    if (!aramLike && !state.locked) return

    const key = `${state.mode}:${state.myChampionId}:${state.myRole}`
    if (key === this.lastAutoImport) return
    if (aramLike) {
      // champions can still be swapped via the bench, so wait until the pick settles
      if (this.importTimer) clearTimeout(this.importTimer)
      this.importTimer = setTimeout(() => {
        this.importTimer = null
        if (this.champSelectState?.myChampionId === state.myChampionId) this.autoImport(state, key)
      }, LcuManager.ARAM_IMPORT_DELAY_MS)
      return
    }
    this.autoImport(state, key)
  }

  private autoImport(state: ChampSelectState, key: string): void {
    const clientSettings = this.deps.settings().client
    const what = [
      ...(clientSettings.autoImportRunes ? (['runes'] as const) : []),
      ...(clientSettings.autoImportItems ? (['items'] as const) : []),
      ...(clientSettings.autoImportSpells ? (['spells'] as const) : [])
    ]
    if (!what.length) return
    this.lastAutoImport = key
    const mode = statsModeOf(state.mode)
    const role = mode === 'aram' ? 'ARAM' : state.myRole
    void this.importBuild(state.myChampionId, role, [...what], mode).then((result) =>
      this.deps.emit.imported({ ...result, championId: state.myChampionId })
    )
  }

  // --- live game ---

  /** Bumped on every stop, so a request still in flight doesn't schedule another poll. */
  private liveGeneration = 0
  /** Polls in a row the game didn't answer while it was already known to be running. */
  private liveMisses = 0

  /**
   * Polls the game every 2 s while Riot's gameflow phase is InProgress. That phase decides when the
   * game is over (stopLivePolling): a poll the game doesn't answer (it skips one right when the loading
   * screen ends) keeps the last state instead of looking like the end of the game. Only without a
   * client connection, so without a phase to go by, a missing answer still ends it.
   */
  private startLivePolling(): void {
    if (this.liveTimer) return
    const generation = this.liveGeneration
    const dumped = new Set<string>()
    let waitingLogged = false
    this.liveMisses = 0
    // One poll must never end the polling: an answer in a shape nobody expected, or an error in
    // one of the listeners (overlay, recorder, minimap), used to skip the next timer – overlay,
    // timers and automatic clips were then dead for the rest of the game without a line in the log.
    const poll = async (): Promise<void> => {
      try {
        await step()
      } catch (error) {
        this.deps.log?.(`live data: a poll failed – ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
      }
      if (generation === this.liveGeneration) this.liveTimer = setTimeout(poll, LIVE_POLL_MS)
    }
    const step = async (): Promise<void> => {
      const answer = await fetchAllGameData()
      if (generation !== this.liveGeneration) return // game ended while the request was running
      const state = answer.ok ? parseLiveData(answer.data) : null
      const reason = answer.ok ? 'an answer without players' : answer.reason
      const previous = this.liveState
      if (!state && previous && this.client) {
        if (++this.liveMisses === 1)
          this.deps.log?.(`live data: no answer (${reason}) – the gameflow phase is still InProgress, keeping the last state`)
        this.deps.liveEvents?.([], null)
        return
      }
      if (state) {
        if (this.liveMisses) {
          const missed = `${this.liveMisses} missed poll${this.liveMisses === 1 ? '' : 's'}`
          this.deps.log?.(`live data: answering again after ${missed} (clock ${Math.round(state.gameTime)} s)`)
        }
        this.liveMisses = 0
        this.logLiveChanges(previous, state)
        const dump = (name: string): void => {
          if (dumped.has(name)) return
          dumped.add(name)
          this.deps.dump?.(name, answer.ok ? answer.data : null)
        }
        if (!state.started) dump('loading')
        if (state.gameTime >= 60) dump('running')
        if (state.result) dump('end')
        state.premades = this.premades
      } else if (!waitingLogged) {
        waitingLogged = true
        this.deps.log?.(`live data: the game doesn't answer yet (${reason})`)
      }
      this.liveState = state
      this.deps.emit.live(state)
      this.deps.liveEvents?.(state && answer.ok ? parseLiveEvents(answer.data) : [], state)
    }
    this.liveTimer = setTimeout(poll, 0)
  }

  /** Logs what Riot's feed says about the game's course: loading screen, GameStart, GameEnd. */
  private logLiveChanges(previous: LiveGameState | null, state: LiveGameState): void {
    const clock = `clock ${Math.round(state.gameTime)} s`
    if (!previous) this.deps.log?.(`live data: the game answers (${clock}, ${state.started ? 'running' : 'loading screen'})`)
    else if (!previous.started && state.started) this.deps.log?.(`live data: GameStart – the loading screen is over (${clock})`)
    if (state.result && !previous?.result) this.deps.log?.(`live data: GameEnd – ${state.result} (${clock})`)
  }

  private stopLivePolling(): void {
    this.liveGeneration++
    if (this.liveTimer) clearTimeout(this.liveTimer)
    this.liveTimer = null
    if (this.liveState) {
      this.liveState = null
      this.deps.emit.live(null)
    }
  }

  // --- import ---

  async importBuild(
    championId: number,
    role: StatRole | null,
    what: ('runes' | 'items' | 'spells')[] = ['runes', 'items', 'spells'],
    mode: GameMode = 'ranked'
  ): Promise<ImportResult> {
    const result: ImportResult = { errors: [] }
    const client = this.client
    if (!client) return { errors: ['League client is not connected.'] }
    const build = await this.deps.build(championId, role, mode)
    if (!build) return { errors: ['No data for this champion yet – start the crawler.'] }
    const staticData = await this.deps.staticData()
    const championName = staticData.champions[championId]?.name ?? String(championId)

    if (what.includes('runes')) {
      try {
        result.runes = await this.importRunes(client, build, championName)
      } catch (err) {
        result.errors.push(`Runes: ${(err as Error).message}`)
      }
    }
    if (what.includes('items')) {
      try {
        result.items = await this.importItems(client, build, staticData)
      } catch (err) {
        result.errors.push(`Items: ${(err as Error).message}`)
      }
    }
    if (what.includes('spells')) {
      try {
        const order = orderSpells(build.spells[0]?.value ?? [], this.deps.settings().client.flashOn)
        if (order && this.champSelectState?.active) {
          await client.request('PATCH', '/lol-champ-select/v1/session/my-selection', { spell1Id: order[0], spell2Id: order[1] })
          result.spells = order.map((id) => staticData.spells[id]?.name ?? id).join(' + ')
        }
      } catch (err) {
        result.errors.push(`Summoner spells: ${(err as Error).message}`)
      }
    }
    return result
  }

  /** The player's own ARAM: Mayhem games from the client's match history. */
  async personalMayhem(): Promise<MayhemPersonal | null> {
    if (!this.client) return null
    const history = await this.client.get<LcuHistory>('/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=100')
    return personalMayhemStats(history, this.status.summoner?.puuid ?? null)
  }

  private async importRunes(client: LcuClient, build: ChampionBuild, championName: string): Promise<string> {
    const payload = buildRunePagePayload(build, championName)
    if (!payload) throw new Error('no rune data')
    const pages = await client.get<PerkPage[]>('/lol-perks/v1/pages')
    for (const page of pages.filter((page) => isOurRunePage(page.name) && page.isDeletable)) {
      await client.request('DELETE', `/lol-perks/v1/pages/${page.id}`)
    }
    try {
      await client.request('POST', '/lol-perks/v1/pages', payload)
    } catch {
      // page limit reached: replace the currently selected page, like other companion apps do
      const current = pages.find((page) => page.current && page.isDeletable && !isOurRunePage(page.name))
      if (!current) throw new Error('No free rune page available.')
      await client.request('DELETE', `/lol-perks/v1/pages/${current.id}`)
      await client.request('POST', '/lol-perks/v1/pages', payload)
    }
    return payload.name
  }

  private async importItems(client: LcuClient, build: ChampionBuild, data: StaticData): Promise<string> {
    const summoner = await client.get<{ summonerId: number }>('/lol-summoner/v1/current-summoner')
    const path = `/lol-item-sets/v1/item-sets/${summoner.summonerId}/sets`
    const current = await client.get<{ accountId: number; itemSets: StoredItemSet[] | null; timestamp: number }>(path)
    const itemSet = buildItemSet(build, data)
    // every set we made for this champion goes (other modes and roles too), then the new one is added
    const existing = current.itemSets ?? []
    const itemSets = existing.filter((set) => set.uid !== itemSet.uid && !isOurItemSet(set, build.championId))
    const removed = existing.length - itemSets.length
    itemSets.unshift(itemSet)
    await client.request('PUT', path, { ...current, itemSets, timestamp: Date.now() })
    const items = itemSet.blocks.reduce((total, block) => total + block.items.length, 0)
    this.deps.log?.(
      `item set: ${itemSet.title} – ${itemSet.blocks.length} blocks, ${items} items${removed ? `, replaced ${removed} older set${removed === 1 ? '' : 's'}` : ''}`
    )
    // the client keeps the sets on its own; if ours piled up again, the log says how they were stored
    const stored = await client.get<{ itemSets: StoredItemSet[] | null }>(path).catch(() => null)
    const ours = (stored?.itemSets ?? []).filter((set) => isOurItemSet(set, build.championId))
    if (stored && ours.length !== 1)
      this.deps.log?.(
        `item set: the client holds ${ours.length} sets for this champion afterwards (uids ${ours.map((set) => set.uid).join(', ') || '–'})`
      )
    return itemSet.title
  }
}
