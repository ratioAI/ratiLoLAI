/**
 * Fake IPC API for running the UI in a plain browser (web demo, GitHub Pages, screenshots).
 * Static data still comes live from Data Dragon, but all stats are synthetic and generated from a
 * fixed seed so the demo looks the same every time.
 */
import { buildChampionView, buildTierList } from '@shared/analysis'
import { DDRAGON, loadStaticData } from '@shared/staticData'
import {
  buildMayhemData,
  mayhemPool,
  type AmAugmentRow,
  type AmComboRow,
  type AmFile,
  type AugmentList,
  type CherryAugment
} from '@shared/mayhem'
import { buildSummary, teamBlame, type GameSummary } from '@shared/summary'
import { recapView } from '@shared/recap'
import { leaderboardFromSummaries } from '@shared/leaderboard'
import { encounterStatsFromSummaries, toEncounter } from '@shared/encounters'
import { ACHIEVEMENTS, evaluateAchievements, goalOf } from '@shared/achievements'
import { makeTierLookup, summaryAugmentTiers } from '@shared/mayhem'
import { UNIVERSE } from '@shared/universe'
import { isDiscordWebhook } from '@shared/discordPayload'
import { estimateExportMb, planExport, projectDuration, type EditProject } from '@shared/editProject'
import { DEFAULT_RECORDER, ENCODERS, mergeRecorderSettings, normalizeMontage, type EncoderProbe, type MontageSettings } from '@shared/recorder'
import { buildMontage } from '@shared/montage'
import {
  monthRange,
  pickHighlights,
  cutSeconds,
  scoreHighlight,
  REEL_GAME,
  REEL_MONTH,
  type HighlightPlan,
  type HighlightScope
} from '@shared/highlights'
import type {
  AchievementState,
  AdminApi,
  AdminMinimapSnapshot,
  ChampionRoleStats,
  ChampSelectState,
  CleanupPreview,
  Clip,
  ExportJob,
  ClipGame,
  ClientStatus,
  SessionRecording,
  CrawlerStatus,
  LiveGameState,
  MatchSummary,
  PatchStats,
  ProfileData,
  RcApi,
  RcEvents,
  Role,
  GameMode,
  MayhemData,
  MayhemPersonal,
  StatRole,
  ScoutResult,
  Settings,
  StaticData,
  WG
} from '@shared/types'
import { ROLES } from '@shared/types'

// mulberry32: tiny seeded PRNG, returns floats in [0, 1)
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T>(rand: () => number, items: T[]): T => items[Math.floor(rand() * items.length)]

// games/wins pair with the win rate jittered around baseWr and clamped to 30-70%
function wg(rand: () => number, games: number, baseWr: number, spread = 0.04): WG {
  const g = Math.max(1, Math.round(games))
  const w = Math.round(g * Math.min(0.7, Math.max(0.3, baseWr + (rand() - 0.5) * spread * 2)))
  return { g, w }
}

const ROLE_BY_TAG: Record<string, Role[]> = {
  Marksman: ['BOTTOM'],
  Support: ['UTILITY'],
  Mage: ['MIDDLE', 'UTILITY'],
  Assassin: ['MIDDLE', 'JUNGLE'],
  Fighter: ['TOP', 'JUNGLE'],
  Tank: ['TOP', 'UTILITY', 'JUNGLE']
}

const TREE_BY_TAG: Record<string, [number, number]> = {
  Marksman: [8000, 8100],
  Support: [8400, 8200],
  Mage: [8200, 8300],
  Assassin: [8100, 8000],
  Fighter: [8000, 8400],
  Tank: [8400, 8300]
}

const SPELLS: Record<Role, number[][]> = {
  TOP: [
    [4, 12],
    [4, 14],
    [4, 6]
  ],
  JUNGLE: [
    [4, 11],
    [6, 11]
  ],
  MIDDLE: [
    [4, 14],
    [4, 12],
    [4, 21]
  ],
  BOTTOM: [
    [4, 7],
    [4, 21],
    [4, 1]
  ],
  UTILITY: [
    [4, 14],
    [4, 3],
    [4, 7]
  ]
}

const ARAM_SPELLS = [
  [4, 32],
  [32, 14],
  [4, 14]
]
const ARAM_STARTERS = [
  [1056, 2003, 2003, 1052],
  [1055, 2003, 1036],
  [1054, 1028, 2003]
]

const STARTERS: Record<Role, number[][]> = {
  TOP: [
    [1055, 2003],
    [1054, 2003],
    [1056, 2003]
  ],
  JUNGLE: [
    [1101, 2003],
    [1102, 2003],
    [1103, 2003]
  ],
  MIDDLE: [
    [1056, 2003, 2003],
    [1055, 2003],
    [1082, 2003]
  ],
  BOTTOM: [[1055, 2003], [1083]],
  UTILITY: [[3865, 2003, 2003]]
}

// rough list of completed items that suit a champion class
function itemPool(data: StaticData, tag: string): number[] {
  const completed = Object.values(data.items).filter((item) => item.completed && item.gold >= 2200 && item.gold <= 3500)
  const has = (item: { tags: string[] }, ...wanted: string[]): boolean => wanted.some((name) => item.tags.includes(name))
  let pool: typeof completed
  switch (tag) {
    case 'Marksman':
      pool = completed.filter((i) => has(i, 'CriticalStrike', 'AttackSpeed') && has(i, 'Damage'))
      break
    case 'Mage':
      pool = completed.filter((i) => has(i, 'SpellDamage') && !has(i, 'Health'))
      break
    case 'Support':
      pool = completed.filter((i) => has(i, 'ManaRegen', 'Aura', 'HealthRegen') && !has(i, 'Damage'))
      break
    case 'Tank':
      pool = completed.filter((i) => has(i, 'Health') && has(i, 'Armor', 'SpellBlock') && !has(i, 'Damage', 'SpellDamage'))
      break
    case 'Assassin':
      pool = completed.filter((i) => has(i, 'ArmorPenetration', 'Damage') && !has(i, 'CriticalStrike', 'Armor'))
      break
    default:
      pool = completed.filter((i) => has(i, 'Damage') && has(i, 'Health', 'CooldownReduction', 'AbilityHaste'))
  }
  const ids = pool.map((item) => item.id)
  // too few matches for this class: just use every completed item
  return ids.length >= 6 ? ids : completed.map((item) => item.id)
}

function bootsFor(data: StaticData, tag: string): number[] {
  const all = Object.values(data.items)
    .filter((item) => item.boots)
    .map((item) => item.id)
  const prefer: Record<string, number[]> = {
    Marksman: [3006, 3009],
    Mage: [3020, 3158],
    Support: [3158, 3009, 3111],
    Tank: [3047, 3111],
    Assassin: [3158, 3047, 3111],
    Fighter: [3047, 3111]
  }
  const preferred = (prefer[tag] ?? []).filter((id) => all.includes(id))
  return preferred.length ? preferred : all.slice(0, 2)
}

function generateStats(data: StaticData, patch: string, mode: GameMode = 'ranked'): PatchStats {
  const aram = mode === 'aram'
  const rand = rng(aram ? 4242 : 1337)
  const stats: PatchStats = {
    patch,
    mode,
    matches: aram ? 61_507 : 48_213,
    updatedAt: Date.now() - 1000 * 60 * 42,
    bans: {},
    champions: {}
  }
  const trees = data.runeTrees
  const shardSets: Record<string, number[][]> = {
    Marksman: [
      [5005, 5008, 5011],
      [5008, 5008, 5011]
    ],
    Mage: [
      [5008, 5008, 5011],
      [5007, 5008, 5011]
    ],
    Support: [
      [5007, 5008, 5011],
      [5008, 5010, 5011]
    ],
    Tank: [
      [5007, 5010, 5011],
      [5008, 5008, 5001]
    ],
    Assassin: [
      [5008, 5008, 5011],
      [5008, 5010, 5011]
    ],
    Fighter: [
      [5008, 5008, 5011],
      [5007, 5008, 5001]
    ]
  }

  for (const champ of Object.values(data.champions)) {
    const tag = champ.tags[0] ?? 'Fighter'
    const roles = [...(ROLE_BY_TAG[tag] ?? ['TOP'])]
    if (champ.tags[1] && ROLE_BY_TAG[champ.tags[1]] && rand() < 0.35) roles.push(ROLE_BY_TAG[champ.tags[1]][0])
    const mainRole = roles[0]
    const secondRole = rand() < 0.4 ? roles.find((other) => other !== mainRole) : undefined
    const popularity = Math.pow(rand(), 2.2)
    const baseWr = 0.47 + rand() * 0.075
    if (!aram) stats.bans[champ.key] = Math.round(stats.matches * Math.pow(rand(), 3) * 0.35)

    const entries: [StatRole | undefined, number][] = aram
      ? [['ARAM', 1]]
      : [
          [mainRole, 1],
          [secondRole, 0.15 + rand() * 0.3]
        ]
    for (const [role, share] of entries) {
      if (!role) continue
      const games = aram ? Math.round(((stats.matches * 10) / 172) * (0.9 + rand() * 0.2)) : Math.round((300 + popularity * 9000) * share)
      const wr = baseWr + (share < 1 ? -0.015 : 0)
      const entry: ChampionRoleStats = {
        championId: champ.key,
        role,
        ...wg(rand, games, wr, 0.005),
        runes: {},
        spells: {},
        starters: {},
        core: {},
        boots: {},
        slots: [{}, {}, {}, {}, {}, {}],
        skillMax: {},
        skillPath: {},
        matchups: {},
        duration: games * (1650 + rand() * 250)
      }

      // four rune pages; the last one swaps primary and secondary tree
      const [primId, subId] = TREE_BY_TAG[tag] ?? [8000, 8400]
      for (let variant = 0; variant < 4; variant++) {
        const primTree = trees.find((tree) => tree.id === (variant === 3 ? subId : primId)) ?? trees[0]
        const subTree = trees.find((tree) => tree.id === (variant === 3 ? primId : subId) && tree.id !== primTree.id) ?? trees[1]
        const primary = primTree.slots.map((slot) => pick(rand, slot).id)
        const subSlots = [1, 2, 3]
          .sort(() => rand() - 0.5)
          .slice(0, 2)
          .sort()
        const secondary = subSlots.map((i) => pick(rand, subTree.slots[i] ?? subTree.slots[1]).id)
        const shards = pick(rand, shardSets[tag] ?? shardSets.Fighter)
        const key = [primTree.id, primary.join(','), subTree.id, secondary.join(','), shards.join(',')].join('|')
        entry.runes[key] = wg(rand, entry.g * [0.46, 0.21, 0.09, 0.05][variant], wr)
      }

      // spells & starters
      const itemRole: Role = role === 'ARAM' ? mainRole : role
      ;(aram ? ARAM_SPELLS : SPELLS[itemRole]).forEach(
        (spellPair, i) => (entry.spells[spellPair.join(',')] = wg(rand, entry.g * [0.78, 0.15, 0.05][i], wr))
      )
      ;(aram ? ARAM_STARTERS : STARTERS[itemRole]).forEach(
        (starter, i) => (entry.starters[[...starter].sort((a, b) => a - b).join(',')] = wg(rand, entry.g * [0.7, 0.2, 0.08][i], wr))
      )

      // items
      const pool = itemPool(data, itemRole === 'UTILITY' && tag !== 'Mage' ? 'Support' : tag)
      const shuffled = [...pool].sort(() => rand() - 0.5)
      // one main core plus a few reorderings / swaps of it
      const coreA = shuffled.slice(0, 3)
      const variants = [coreA, [coreA[0], coreA[2], coreA[1]], [coreA[0], coreA[1], shuffled[3]], [shuffled[4], coreA[0], coreA[1]]]
      variants.forEach((core, i) => (entry.core[core.join(',')] = wg(rand, entry.g * [0.31, 0.16, 0.1, 0.06][i], wr, 0.03)))
      bootsFor(data, tag).forEach((bootsId, i) => (entry.boots[bootsId] = wg(rand, entry.g * ([0.66, 0.22][i] ?? 0.05), wr)))
      for (let slot = 0; slot < 6; slot++) {
        const candidates = slot < 3 ? coreA : shuffled.slice(2, 10)
        candidates.forEach((id, i) => (entry.slots[slot][id] = wg(rand, (entry.g / (slot + 1)) * (0.5 / (i + 1)), wr + 0.02, 0.05)))
      }

      // skills
      const maxOrders = tag === 'Marksman' ? ['QWE', 'QEW', 'WQE'] : tag === 'Tank' ? ['QEW', 'WQE', 'EQW'] : ['QEW', 'QWE', 'EQW']
      maxOrders.forEach((order, i) => {
        entry.skillMax[order] = wg(rand, entry.g * [0.74, 0.18, 0.06][i], wr)
        // standard level 1-15 path for that max order
        const [first, second, third] = [...order]
        const path = `${first}${second}${third}${first}${first}R${first}${second}${first}${second}R${second}${second}${third}${third}`
        entry.skillPath[path] = wg(rand, entry.g * [0.52, 0.12, 0.04][i], wr)
      })
      stats.champions[`${champ.key}:${role}`] = entry
    }
  }

  // matchups within each role
  for (const role of aram ? (['ARAM'] as StatRole[]) : ROLES) {
    const inRole = Object.values(stats.champions).filter((entry) => entry.role === role)
    for (const champStats of inRole) {
      for (const opponent of inRole) {
        if (opponent === champStats || rand() < 0.55) continue
        const games = Math.round(Math.min(champStats.g, opponent.g) * (0.05 + rand() * 0.08))
        if (games < 5) continue
        // own win rate, shifted by how strong the opponent is overall
        champStats.matchups[opponent.championId] = wg(rand, games, champStats.w / champStats.g - (opponent.w / opponent.g - 0.5), 0.06)
      }
    }
  }
  return stats
}

function demoProfile(data: StaticData, riotId: string): ProfileData {
  // seeded from the Riot ID so the same name always gives the same profile
  const rand = rng([...riotId].reduce((hash, char) => hash * 31 + char.charCodeAt(0), 7))
  const champs = Object.values(data.champions)
  const favs = [0, 1, 2, 3].map(() => pick(rand, champs).key)
  const [gameName, tagLine = 'EUW'] = riotId.split('#')
  const matches: MatchSummary[] = Array.from({ length: 15 }, (_, i) => {
    const championId = rand() < 0.75 ? pick(rand, favs) : pick(rand, champs).key
    const win = rand() < 0.56
    const items = [...itemPool(data, data.champions[championId]?.tags[0] ?? 'Fighter')].sort(() => rand() - 0.5).slice(0, 5)
    return {
      matchId: `EUW1_70000${i}`,
      queueId: rand() < 0.8 ? 420 : 440,
      gameCreation: Date.now() - i * 1000 * 60 * 60 * 5 - Math.round(rand() * 1000 * 60 * 60 * 3),
      gameDuration: 1400 + Math.round(rand() * 900),
      win,
      remake: false,
      championId,
      role: 'MIDDLE',
      kills: Math.round(rand() * 12),
      deaths: Math.round(1 + rand() * 7),
      assists: Math.round(rand() * 14),
      cs: Math.round(150 + rand() * 120),
      gold: Math.round(9000 + rand() * 6000),
      damage: Math.round(12000 + rand() * 25000),
      visionScore: Math.round(10 + rand() * 30),
      items: [...items, 0, 3340],
      spells: [4, 14],
      keystone: pick(rand, [8112, 8214, 8010, 8229]),
      subStyle: pick(rand, [8300, 8400, 8200]),
      killParticipation: 0.35 + rand() * 0.4,
      teams: Array.from({ length: 10 }, (_, j) => ({
        championId: j === 0 ? championId : pick(rand, champs).key,
        riotId: j === 0 ? riotId : `Player${Math.floor(rand() * 9999)}#EUW`,
        teamId: j < 5 ? 100 : 200,
        puuid: `p${j}`
      }))
    }
  })
  const summary = new Map<number, { games: number; wins: number; kills: number; deaths: number; assists: number }>()
  for (const match of matches) {
    const totals = summary.get(match.championId) ?? { games: 0, wins: 0, kills: 0, deaths: 0, assists: 0 }
    totals.games++
    totals.wins += match.win ? 1 : 0
    totals.kills += match.kills
    totals.deaths += match.deaths
    totals.assists += match.assists
    summary.set(match.championId, totals)
  }
  return {
    // other players of the demo history (e.g. "simwai#EUW") keep their puuid, so the profile finds your shared games
    puuid: demoHistory()[0].players.find((player) => player.riotId.toLowerCase() === riotId.toLowerCase())?.puuid ?? 'demo',
    gameName,
    tagLine,
    platform: 'euw1',
    summonerLevel: 312,
    profileIconId: 5367,
    ranked: [
      { queueType: 'RANKED_SOLO_5x5', tier: 'DIAMOND', rank: 'II', leaguePoints: 61, wins: 118, losses: 97 },
      { queueType: 'RANKED_FLEX_SR', tier: 'EMERALD', rank: 'I', leaguePoints: 23, wins: 24, losses: 19 }
    ],
    mastery: favs.map((championId, i) => ({ championId, level: 10 + (3 - i) * 4, points: 480_000 - i * 95_000 })),
    matches,
    championSummary: [...summary.entries()]
      .map(([championId, totals]) => ({
        championId,
        games: totals.games,
        wins: totals.wins,
        kda: (totals.kills + totals.assists) / Math.max(1, totals.deaths)
      }))
      .sort((a, b) => b.games - a.games)
  }
}

/** Made-up ARAM: Mayhem champion select (demo, admin tool). */
export function demoChampSelect(data: StaticData): ChampSelectState {
  const byName = (id: string): number => Object.values(data.champions).find((champ) => champ.id === id)?.key ?? 1
  const ally = (cellId: number, champ: string, role: Role, isLocal = false) => ({
    cellId,
    championId: byName(champ),
    role,
    isLocal,
    team: 'ally' as const,
    spell1Id: 4,
    spell2Id: 14
  })
  const enemy = (cellId: number, champ: string) => ({
    cellId,
    championId: byName(champ),
    role: null,
    isLocal: false,
    team: 'enemy' as const,
    spell1Id: 0,
    spell2Id: 0
  })
  // Mayhem has no assigned positions
  const noRole = (seat: ReturnType<typeof ally>) => ({ ...seat, role: null })
  return {
    active: true,
    queueId: 2400,
    mode: 'mayhem',
    myChampionId: byName('Lux'),
    myRole: null,
    locked: false,
    allies: [
      ally(0, 'Garen', 'TOP'),
      ally(1, 'LeeSin', 'JUNGLE'),
      ally(2, 'Lux', 'MIDDLE', true),
      ally(3, 'Jinx', 'BOTTOM'),
      ally(4, 'Thresh', 'UTILITY')
    ].map(noRole),
    enemies: [enemy(5, 'Darius'), enemy(6, 'Vi'), enemy(7, 'Syndra'), enemy(8, 'Kaisa'), enemy(9, 'Nautilus')],
    bans: []
  }
}

export function createMockApi(): RcApi {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const emit = <K extends keyof RcEvents>(event: K, payload: RcEvents[K]): void =>
    listeners.get(event)?.forEach((listener) => listener(payload))
  // lets screenshot scripts fire app events in the web demo (e.g. the galaxy jump)
  ;(window as unknown as { __rcEmit: typeof emit }).__rcEmit = emit

  let staticData: Promise<StaticData> | null = null
  const getStatic = (): Promise<StaticData> =>
    (staticData ??= (async () => {
      const get = async <T>(path: string): Promise<T> => (await fetch(`${DDRAGON}${path}`)).json() as Promise<T>
      const version = (await get<string[]>('/api/versions.json'))[0]
      return loadStaticData(get, version, settings.language)
    })())

  const statsPromise: Partial<Record<GameMode, Promise<PatchStats>>> = {}
  const getStats = (mode: GameMode = 'ranked'): Promise<PatchStats> =>
    (statsPromise[mode] ??= getStatic().then((data) => generateStats(data, data.patch, mode)))

  let mayhemPromise: Promise<MayhemData> | null = null
  const getMayhem = (): Promise<MayhemData> =>
    (mayhemPromise ??= (async () => {
      const cdragon = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global'
      const aramMayhem = 'https://arammayhem.com/data/v1/latest'
      const fetchJson = async <T>(url: string): Promise<T> => (await fetch(url)).json() as Promise<T>
      // only the English augment list is required, everything else is optional
      const [augmentsEn, augmentsDe, amAugments, combos, lists] = await Promise.all([
        fetchJson<CherryAugment[]>(`${cdragon}/default/v1/cherry-augments.json`),
        fetchJson<CherryAugment[]>(`${cdragon}/de_de/v1/cherry-augments.json`).catch(() => null),
        fetchJson<AmFile<AmAugmentRow>>(`${aramMayhem}/augments.json`).catch(() => null),
        fetchJson<AmFile<AmComboRow>>(`${aramMayhem}/combos.json`).catch(() => null),
        fetchJson<AugmentList[]>(`${cdragon}/default/v1/augment-lists.json`).catch(() => null)
      ])
      return buildMayhemData(augmentsEn, augmentsDe ?? augmentsEn, amAugments, combos, Date.now(), mayhemPool(lists))
    })())

  let owned: number[] = []
  let settings: Settings = {
    platform: 'euw1',
    language: 'en_US',
    hasApiKey: true,
    hasDiscordWebhook: false,
    leaguePath: '',
    crawler: {
      seedTiers: ['CHALLENGER', 'GRANDMASTER', 'MASTER'],
      extraPlatforms: ['kr'],
      maxMatchesPerRun: 1500,
      matchesPerPlayer: 10,
      minGamesForTierList: 20,
      autoCrawl: true
    },
    overlay: {
      enabled: true,
      hotkey: 'Alt+Shift+A',
      cardFrames: true,
      animation: 'smooth',
      loadingScreen: true,
      showInCapture: false,
      gameDisplayId: null
    },
    minimap: { enabled: true, inhibitors: true, relics: true, scale: 1 },
    ui: { background: 'animated' },
    client: { autoImportRunes: true, autoImportItems: true, autoImportSpells: false, flashOn: 'F', autoAccept: true, acceptDelay: 'human' },
    discord: {
      enabled: false,
      modes: ['mayhem', 'aram'],
      onlyWithPremades: false,
      anonymizeRandoms: true,
      includeQuips: true,
      includeAchievements: true,
      attachBestClip: false,
      uploadLimitMb: 20
    },
    // the demo shows Clips switched on, with a library of test clips
    recorder: { ...DEFAULT_RECORDER, enabled: true }
  }
  // the web demo pretends to run on a PC with an RTX 40 card
  const demoEncoders: EncoderProbe = {
    available: ENCODERS.filter((encoder) => encoder.vendor === 'nvenc').map((encoder) => encoder.id),
    capture: 'gfxcapture',
    ffmpegVersion: 'n8.1 (web demo)',
    testedAt: Date.now()
  }

  let crawler: CrawlerStatus = {
    mode: 'ranked',
    running: false,
    phase: 'done',
    message: 'Done – 1500 new matches',
    patch: null,
    players: 3120,
    playersDone: 412,
    matchesThisRun: 1500,
    matchesTotal: 48_213,
    skippedOldPatch: 311,
    requests: 3322,
    startedAt: Date.now() - 1000 * 60 * 95,
    lastError: null
  }
  let crawlTimer: ReturnType<typeof setInterval> | null = null

  const client: ClientStatus = {
    connected: true,
    phase: 'ChampSelect',
    summoner: { gameName: 'Demo Summoner', tagLine: 'EUW', puuid: 'demo', summonerLevel: 312, profileIconId: 5367, platform: 'euw1' }
  }

  const champSelect = async (): Promise<ChampSelectState> => demoChampSelect(await getStatic())

  /** The demo's highlight video: the demo clips have no game feed or sound, so they are judged by their kind. */
  const demoHighlights = (scope: HighlightScope, options?: Partial<MontageSettings>): { plan: HighlightPlan; project: EditProject | null } => {
    const range = 'month' in scope ? monthRange(scope.month) : null
    const clips = demoClips().filter(
      (clip) => clip.kind !== 'export' && ('gameId' in scope ? clip.gameId === scope.gameId : !!range && clip.createdAt >= range.from && clip.createdAt < range.to)
    )
    const reel = clips.map((clip) => ({
      score: scoreHighlight({ clipId: clip.id, kind: clip.kind, durationMs: clip.durationMs, favorite: clip.favorite, shared: false, gameStart: null, feed: null, game: null, audio: null, baseline: null }),
      recordingId: clip.recordingId,
      gameId: clip.gameId,
      championId: clip.game?.championId ?? null,
      startMs: clip.startMs,
      endMs: clip.endMs,
      createdAt: clip.createdAt
    }))
    const month = 'month' in scope
    const picked = pickHighlights(reel, month ? REEL_MONTH : REEL_GAME)
    const title = month ? `Recap ${scope.month}` : 'Highlights'
    const ids = new Set(picked.map((clip) => clip.score.clipId))
    const project = buildMontage(picked, {
      kind: month ? 'month' : 'game',
      text: { title: title.toUpperCase() },
      settings: normalizeMontage(options, settings.recorder.montage),
      // the demo clips have no sound
      silent: true,
      win: month ? null : true,
      seed: picked.reduce((sum, clip) => sum + clip.score.clipId, 0)
    })
    return {
      plan: {
        scope,
        title,
        subtitle: null,
        clips: reel
          .map(({ score }) => ({ ...score, picked: ids.has(score.clipId) }))
          .sort((a, b) => b.score - a.score)
          .map(({ clipId, score, tier, label, reasons, core, cuts, mood, picked: isPicked }) => ({ clipId, score, tier, label, reasons, core, seconds: Math.round(cutSeconds({ cuts }) * 10) / 10, mood, picked: isPicked })),
        picked: picked.map((clip) => clip.score.clipId),
        seconds: project ? Math.round(projectDuration(project) * 10) / 10 : 0,
        empty: !clips.length ? 'No clips here.' : picked.length ? null : 'Nothing here is worth a highlight video yet.'
      },
      project
    }
  }

  initDemoSessions()
  // '#/games?demo-journey' plays the flight to the next galaxy (screenshots)
  if (window.location.hash.includes('demo-journey')) setTimeout(() => emit('journey', { seed: 1_790_000_123_456 }), 300)
  const api: RcApi = {
    getStatic,
    getSettings: async () => settings,
    saveSettings: async (patch) => {
      settings = {
        ...settings,
        ...patch,
        crawler: { ...settings.crawler, ...patch.crawler },
        client: { ...settings.client, ...patch.client },
        discord: { ...settings.discord, ...patch.discord },
        recorder: mergeRecorderSettings(settings.recorder, patch.recorder)
      }
      return settings
    },
    setApiKey: async () => ({ ok: true, message: 'Web demo: the key is not stored.' }),
    setDiscordWebhook: async (url) => {
      if (url && !isDiscordWebhook(url))
        return { ok: false, message: 'This is not a Discord webhook URL (https://discord.com/api/webhooks/<id>/<token>).' }
      settings = { ...settings, hasDiscordWebhook: !!url }
      return { ok: true, message: url ? 'Web demo: pretending the webhook is saved.' : 'Webhook removed.' }
    },
    testDiscordWebhook: async () => ({ ok: true, message: 'Web demo: nothing is sent to Discord.' }),
    postGameToDiscord: async () => ({ ok: true, message: 'Web demo: nothing is sent to Discord.' }),
    postWillToDiscord: async () => ({ ok: true, message: 'Web demo: nothing is sent to Discord.' }),
    recorderSetup: async () => ({
      ffmpeg: { status: 'ready', version: '8.1' },
      encoders: demoEncoders,
      audioHelper: true,
      folder: 'C:\\Users\\you\\Videos\\ratioAI',
      supported: true
    }),
    installFfmpeg: async () => {
      // the demo plays the download once, so the progress bar can be seen
      for (let step = 0; step <= 10; step++) {
        emit('ffmpeg', { status: 'downloading', progress: step / 10, version: '8.1' })
        await new Promise((resolve) => setTimeout(resolve, 120))
      }
      emit('ffmpeg', { status: 'ready', version: '8.1' })
      return { status: 'ready', version: '8.1' }
    },
    testEncoders: async () => demoEncoders,
    recorderStatus: async () => ({
      state: 'idle',
      message: null,
      mode: settings.recorder.mode,
      encoder: null,
      startedAt: null,
      bytes: 4.2e9,
      quotaBytes: settings.recorder.storage.maxGb * 1e9,
      ringSeconds: 0,
      bookmarks: 0,
      lastClip: null
    }),
    clipNow: async () => null,
    listClips: async () => [...demoClips()],
    updateClip: async (id, patch) => {
      const clip = demoClips().find((entry) => entry.id === id)
      if (!clip) return null
      if (patch.title !== undefined) clip.title = patch.title
      if (patch.favorite !== undefined) clip.favorite = patch.favorite
      return { ...clip }
    },
    deleteClips: async (ids) => {
      const before = demoClips().length
      demoClipList = demoClips().filter((clip) => !ids.includes(clip.id))
      return before - demoClipList.length
    },
    showClipInFolder: async () => undefined,
    clipStorage: async () => {
      const clipBytes = demoClips().reduce((sum, clip) => sum + clip.bytes, 0)
      const sessionBytes = demoSessions.reduce((sum, session) => sum + session.bytes, 0)
      return {
        usedBytes: clipBytes + sessionBytes + 1.1e9,
        quotaBytes: settings.recorder.storage.maxGb * 1e9,
        clipBytes,
        sessionBytes,
        otherBytes: 1.1e9,
        clips: demoClips().length,
        sessions: demoSessions.length
      }
    },
    cleanupPreview: async () => demoCleanup(),
    cleanupRun: async () => {
      const preview = demoCleanup()
      demoSessions = demoSessions.filter((session) => session.kept || (session.expiresAt ?? 0) > Date.now())
      return { ...preview, items: [] }
    },
    listRecordings: async () => demoSessions.map((session) => ({ ...session })),
    gameRecording: async (gameId) => demoSessions.find((session) => session.gameId === gameId) ?? null,
    keepRecording: async (id, keep) => {
      const session = demoSessions.find((entry) => entry.id === id)
      if (!session) return null
      session.kept = keep
      session.expiresAt = keep ? null : session.startedAt + 7 * 86_400_000
      return { ...session }
    },
    deleteRecording: async (id) => {
      demoSessions = demoSessions.filter((session) => session.id !== id)
    },
    clipFromRecording: async (id, startMs, endMs) => {
      const session = demoSessions.find((entry) => entry.id === id)
      if (!session) return null
      const clip: Clip = {
        ...demoClips()[0],
        id: Math.max(0, ...demoClips().map((entry) => entry.id)) + 1,
        gameId: session.gameId,
        recordingId: id,
        createdAt: Date.now(),
        startMs,
        endMs,
        durationMs: endMs - startMs,
        kind: 'manual',
        title: '',
        favorite: false,
        game: session.game
      }
      demoClipList = [clip, ...demoClips()]
      emit('clipSaved', clip)
      return clip
    },
    getEdit: async (clipId) => demoEdits.get(clipId) ?? null,
    saveEdit: async (clipId, project) => {
      demoEdits.set(clipId, project)
    },
    // in the browser a file input stands in for the system dialog; the file never leaves the page
    pickMedia: (kind) =>
      new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = kind === 'music' ? 'audio/*' : 'image/*'
        input.onchange = () => {
          const file = input.files?.[0]
          resolve(file ? { url: URL.createObjectURL(file), path: file.name, name: file.name.replace(/\.[^.]+$/, '') } : null)
        }
        input.oncancel = () => resolve(null)
        input.click()
      }),
    mediaUrl: async (path) => (/^(blob:|data:)/.test(path) ? path : null),
    exportStart: async (request) => {
      // the demo plays an export: the progress bar runs, then a clip "Edited" appears in the library
      const source = demoClips().find((clip) => clip.id === request.clipId) ?? demoClips()[0]
      const seconds = projectDuration(request.project)
      const plan = planExport(request.project)
      const bytes = Math.round((estimateExportMb(request.project, plan) ?? seconds * 1.4) * 1024 * 1024)
      demoJob = { id: (demoJob?.id ?? 0) + 1, state: 'running', progress: 0, preset: request.project.output.preset, title: request.title, message: null, bytes: 0, clip: null }
      const job = demoJob
      const timer = setInterval(() => {
        if (demoJob !== job || job.state !== 'running') return clearInterval(timer)
        job.progress = Math.min(1, job.progress + 0.07)
        if (job.progress >= 1) {
          clearInterval(timer)
          const clip: Clip = {
            ...source,
            id: Math.max(0, ...demoClips().map((entry) => entry.id)) + 1,
            createdAt: Date.now(),
            startMs: 0,
            endMs: seconds * 1000,
            durationMs: seconds * 1000,
            kind: 'export',
            title: request.title || source.title,
            favorite: false,
            bytes
          }
          demoClipList = [clip, ...demoClips()]
          Object.assign(job, { state: 'done', bytes, clip })
          emit('clipSaved', clip)
        }
        emit('exportProgress', { ...job })
      }, 180)
      return { ...job }
    },
    exportCancel: async () => {
      if (demoJob?.state === 'running') {
        demoJob.state = 'cancelled'
        demoJob.message = 'Cancelled.'
        emit('exportProgress', { ...demoJob })
      }
    },
    exportStatus: async () => (demoJob ? { ...demoJob } : null),
    highlightPlan: async (scope, options) => demoHighlights(scope, options).plan,
    highlightDraft: async (scope, options) => {
      const { plan, project } = demoHighlights(scope, options)
      if (!project) throw new Error(plan.empty ?? 'Nothing here is worth a highlight video yet.')
      return { plan, project, clipId: plan.picked[0], title: plan.title, standalone: 'month' in scope }
    },
    shareClipToDiscord: async () => ({ ok: true, message: 'Web demo: nothing is sent to Discord.' }),
    copyClipFile: async () => false,
    saveClipAs: async () => false,
    openClipFolder: async () => undefined,
    chooseClipFolder: async () => null,
    getPatches: async (mode) => {
      const stats = await getStats(mode)
      return [{ patch: stats.patch, matches: stats.matches, updatedAt: stats.updatedAt }]
    },
    getTierList: async (_patch, mode) => buildTierList(await getStats(mode), settings.crawler.minGamesForTierList),
    getChampionBuild: async (_patch, championId, role, mode) => {
      const stats = await getStats(mode)
      return buildChampionView(stats, championId, role, buildTierList(stats, settings.crawler.minGamesForTierList))
    },
    crawlerStart: async (mode) => {
      const stats = await getStats(mode)
      crawler = {
        ...crawler,
        mode,
        running: true,
        phase: 'crawling',
        message: 'Analysing matches (EUW1)',
        matchesThisRun: 0,
        playersDone: 0,
        startedAt: Date.now(),
        patch: stats.patch
      }
      emit('crawler', crawler)
      // pretend to crawl: one match every 700 ms
      crawlTimer = setInterval(() => {
        crawler = {
          ...crawler,
          matchesThisRun: crawler.matchesThisRun + 1,
          matchesTotal: crawler.matchesTotal + 1,
          playersDone: crawler.playersDone + (Math.random() < 0.2 ? 1 : 0),
          requests: crawler.requests + 2
        }
        emit('crawler', crawler)
      }, 700)
    },
    crawlerStop: async () => {
      if (crawlTimer) clearInterval(crawlTimer)
      crawler = { ...crawler, running: false, phase: 'done', message: 'Stopped' }
      emit('crawler', crawler)
    },
    crawlerStatus: async () => ({ ...crawler, patch: (await getStats()).patch }),
    getMayhemData: getMayhem,
    overlayPreview: async (championId) => {
      window.open(`#/overlay?champ=${championId}`, '_blank')
    },
    setOverlayInteractive: () => undefined,
    appInfo: async () => ({ version: 'web-demo', update: { status: 'dev' } }),
    installUpdate: async () => undefined,
    overlayDiagnostics: async () => ({
      gameMode: null,
      queueId: null,
      mayhem: false,
      level: 0,
      dead: false,
      augmentPending: false,
      canOpen: false,
      scanning: false,
      cardsVisible: false,
      overlayVisible: false,
      captureStream: 'off',
      windowMode: null,
      hotkeysFailed: [],
      displays: [],
      notice: null,
      log: ['web demo – no game running']
    }),
    overlayScanNow: async () => undefined,
    listGames: async () =>
      demoHistory().map((summary) => {
        const me = summary.players.find((player) => player.me)!
        return {
          gameId: summary.gameId,
          createdAt: summary.createdAt,
          duration: summary.duration,
          queueId: summary.queueId,
          mode: summary.mode,
          win: summary.win,
          championId: me.championId,
          kda: [me.kills, me.deaths, me.assists] as [number, number, number],
          blamedPremade: teamBlame(summary)?.riotId ?? null,
          cosmos: summary.cosmos ?? summary.gameId
        }
      }),
    getGame: async (gameId) => demoHistory().find((summary) => summary.gameId === gameId) ?? demoHistory()[0],
    fillGameEffort: async (gameId) => demoHistory().find((summary) => summary.gameId === gameId) ?? demoHistory()[0],
    getLeaderboard: async () => leaderboardFromSummaries(demoHistory()),
    getRecap: async (year, month) => recapView(demoHistory(), year, month),
    getAchievements: async (): Promise<AchievementState[]> => {
      const [mayhem, statics] = await Promise.all([getMayhem(), getStatic()]).catch(() => [null, null] as const)
      const tierOf = mayhem && statics ? makeTierLookup(mayhem, statics) : null
      const results = evaluateAchievements(
        demoHistory(),
        // the demo has been around: a few flights and 30 galaxies
        { flights: { ...demoAchievements.flights }, galaxiesVisited: UNIVERSE.slice(0, 30).map((galaxy) => galaxy.id) },
        { augTiers: tierOf ? (summary) => summaryAugmentTiers(summary, tierOf) : undefined }
      )
      return ACHIEVEMENTS.map((def, i) => {
        const result = results[i]
        const manual = demoAchievements.manual.get(def.id)
        // '...?demo-unlocked' lights every constellation (screenshots of the star map)
        const unlocked = result.unlocked || manual !== undefined || window.location.hash.includes('demo-unlocked')
        return {
          id: def.id,
          name: def.name,
          description: def.description,
          category: def.category,
          rank: def.rank,
          secret: !!def.secret,
          unlocked,
          unlockedAt: manual ?? result.at ?? (unlocked ? Date.now() - 3 * 86_400_000 : null),
          gameId: manual !== undefined ? demoHistory()[0].gameId : (result.gameId ?? null),
          seen: !unlocked || demoAchievements.seen.has(def.id) || manual === undefined,
          progress: unlocked ? goalOf(def) : result.progress,
          goal: goalOf(def)
        }
      })
    },
    markAchievementsSeen: async (ids) => ids.forEach((id) => demoAchievements.seen.add(id)),
    recordFlight: async (variant) => {
      demoAchievements.flights[variant] = (demoAchievements.flights[variant] ?? 0) + 1
    },
    getPlayerHistory: async (puuid, riotId) => {
      const stats = encounterStatsFromSummaries(demoHistory(), 'p0', [puuid]).get(puuid)
      if (!stats) return null
      return {
        encounter: toEncounter(stats, riotId ?? ''),
        gameIds: demoHistory()
          .filter((summary) => summary.players.some((player) => player.puuid === puuid))
          .map((summary) => summary.gameId)
      }
    },
    // minimap timers only exist in the '#...demo-live' preview
    getMapTimers: async () =>
      window.location.hash.includes('demo-live')
        ? {
            gameTime: 612,
            measuredAt: Date.now(),
            rect: { x: 0.84, y: 0.72, w: 0.15, h: 0.26 },
            inhibitors: [{ team: 'CHAOS' as const, respawnAt: 700, pos: { x: 0.75, y: 0.25 } }],
            relics: [
              {
                id: 'order-inner',
                team: 'ORDER' as const,
                kind: 'inner' as const,
                pos: { x: 0.37, y: 0.69 },
                state: 'up' as const,
                at: null
              },
              {
                id: 'order-outer',
                team: 'ORDER' as const,
                kind: 'outer' as const,
                pos: { x: 0.46, y: 0.59 },
                state: 'spawn' as const,
                at: 655
              },
              {
                id: 'chaos-outer',
                team: 'CHAOS' as const,
                kind: 'outer' as const,
                pos: { x: 0.59, y: 0.47 },
                state: 'spawn' as const,
                at: 634
              },
              {
                id: 'chaos-inner',
                team: 'CHAOS' as const,
                kind: 'inner' as const,
                pos: { x: 0.69, y: 0.39 },
                state: 'up' as const,
                at: null
              }
            ]
          }
        : null,
    getOwnedAugments: async () => {
      // '?owned=30,48' in the hash pre-selects augments for screenshots
      const ownedParam = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('owned')
      if (ownedParam) owned = ownedParam.split(',').filter(Boolean).map(Number)
      return owned
    },
    setOwnedAugments: async (ids) => {
      owned = ids
      emit('augmentsOwned', ids)
    },
    overlayTestScan: async () => ({ captureMs: 0, screens: [] }),
    openDiagnosticsFolder: async () => undefined,
    getMayhemPersonal: async (): Promise<MayhemPersonal> => {
      const mayhem = await getMayhem()
      const rand = rng(99)
      const ids = Object.values(mayhem.augments)
        .filter((augment) => augment.pickRate != null)
        .map((augment) => augment.id)
      const data = await getStatic()
      const champs = Object.values(data.champions)
      const recent = Array.from({ length: 12 }, (_, i) => ({
        gameId: i,
        championId: pick(rand, champs).key,
        win: rand() < 0.58,
        augments: [0, 1, 2, 3].map(() => pick(rand, ids.slice(0, 40))),
        createdAt: Date.now() - i * 1000 * 60 * 60 * 7
      }))
      const perAugment = new Map<number, number>()
      for (const game of recent) for (const id of game.augments) perAugment.set(id, (perAugment.get(id) ?? 0) + 1)
      return {
        games: recent.length,
        wins: recent.filter((game) => game.win).length,
        augments: [...perAugment.entries()].map(([id, games]) => ({ id, games })).sort((a, b) => b.games - a.games),
        champions: [],
        recent
      }
    },
    resetStats: async () => undefined,
    exportStats: async () => {
      throw new Error('Web demo: the statistics here are made up, there is nothing to export.')
    },
    importStats: async () => {
      throw new Error('Web demo: files can only be imported in the desktop app.')
    },
    clientStatus: async () => client,
    champSelect: async () => (window.location.hash.includes('demo-live') ? null : champSelect()),
    importBuild: async (championId) => {
      const data = await getStatic()
      return {
        runes: `ratioAI: ${data.champions[championId]?.name}`,
        items: `RC ${data.champions[championId]?.name}`,
        errors: []
      }
    },
    // '#/live?demo-live&owned=30,48' shows an example ARAM: Mayhem game (screenshots)
    liveGame: async (): Promise<LiveGameState | null> => {
      const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '')
      if (!params.has('demo-live')) return null
      owned = (params.get('owned') ?? '').split(',').filter(Boolean).map(Number)
      const player = (riotId: string, championName: string, team: 'ORDER' | 'CHAOS', items: number[], kills: number) => ({
        riotId,
        championName,
        team,
        level: 9,
        kills,
        deaths: 2,
        assists: 7,
        creepScore: 41,
        items,
        spells: ['Flash', 'Mark'],
        position: '',
        isDead: false,
        respawnTimer: 0
      })
      return {
        active: true,
        started: true,
        result: null,
        gameMode: 'KIWI',
        gameTime: 612,
        activePlayer: 'Axel Fungus#EUW',
        activeChampion: 'Lux',
        activeChampionKey: 'Lux',
        players: [
          player('Axel Fungus#EUW', 'Lux', 'ORDER', [3285, 3020, 3089], 6),
          player('blackbird#EUW', 'Garen', 'ORDER', [3071, 3047], 4),
          player('Doulul#EUW', 'Thresh', 'ORDER', [3190, 3117], 1),
          player('Toni#EUW', 'Jinx', 'CHAOS', [3031, 3006, 3094], 5),
          player('ratio#EUW', 'Ryze', 'CHAOS', [3003, 3158], 3)
        ],
        premades: ['blackbird#EUW'],
        events: [{ name: 'ChampionKill', time: 598, text: 'Axel Fungus killed Toni' }]
      }
    },
    lookupProfile: async (riotId) => demoProfile(await getStatic(), riotId),
    scoutActiveGame: async (): Promise<ScoutResult | null> => {
      const select = await champSelect()
      const tiers = ['DIAMOND', 'EMERALD', 'MASTER', 'DIAMOND', 'PLATINUM']
      return {
        gameId: 1,
        gameMode: 'CLASSIC',
        gameStartTime: Date.now() - 1000 * 60 * 4,
        players: [...select.allies, ...select.enemies].map((seat, i) => ({
          puuid: `p${i}`,
          riotId: i === 2 ? 'Demo Summoner#EUW' : `Player${1000 + i * 137}#EUW`,
          championId: seat.championId,
          teamId: i < 5 ? 100 : 200,
          spells: [4, [12, 11, 14, 7, 3][i % 5]],
          ranked: {
            queueType: 'RANKED_SOLO_5x5',
            tier: tiers[i % 5],
            rank: ['I', 'II', 'III', 'IV'][i % 4],
            leaguePoints: (i * 17) % 100,
            wins: 60 + i * 7,
            losses: 55 + i * 5
          },
          recent: null
        }))
      }
    },
    openExternal: async (url) => void window.open(url, '_blank'),
    logDiag: (message) => console.info('[diag]', message),
    admin: import.meta.env.DEV ? mockAdmin(emit) : undefined,
    on(event, callback) {
      const set = listeners.get(event) ?? new Set()
      set.add(callback as (payload: unknown) => void)
      listeners.set(event, set)
      return () => set.delete(callback as (payload: unknown) => void)
    }
  }
  return api
}

/** Achievement state of the web demo (only lives as long as the page). */
// --- Clips: a small library of test clips for the web demo ---
//
// The videos are FFmpeg's test pictures (public/demo, see the README there): nothing recorded from
// a game, nothing copyrighted. Each clip hangs on one of the demo games, so champion, K/D/A and
// result show up like in the real library.

const DEMO_VIDEOS = [
  { file: 'clip-a', ms: 8000, bytes: 46e6 },
  { file: 'clip-b', ms: 6000, bytes: 31e6 },
  { file: 'clip-c', ms: 7000, bytes: 38e6 }
]
const DEMO_CLIP_KINDS: [Clip['kind'], string, boolean][] = [
  ['auto:penta', 'PENTAKILL', true],
  ['manual', '', false],
  ['auto:ace', '', false],
  ['bookmark', 'that Flash', true],
  ['auto:triple', '', false],
  ['export', 'Montage: best of Mayhem', true],
  ['manual', '1v3 under tower', false],
  ['auto:quadra', '', false],
  ['auto:firstBlood', '', false],
  ['manual', '', false],
  ['auto:triple', 'triple into the fountain', false],
  ['bookmark', '', false]
]

function demoClipGame(summary: GameSummary): ClipGame {
  const me = summary.players.find((player) => player.me) ?? summary.players[0]
  return {
    championId: me.championId,
    kda: [me.kills, me.deaths, me.assists],
    win: summary.win,
    mode: summary.mode,
    queueId: summary.queueId,
    createdAt: summary.createdAt
  }
}

let demoClipList: Clip[] | null = null
function demoClips(): Clip[] {
  demoClipList ??= DEMO_CLIP_KINDS.map(([kind, title, favorite], index) => {
    const video = DEMO_VIDEOS[index % DEMO_VIDEOS.length]
    // two or three clips per game, so the game pages have something to show
    const summary = demoHistory()[Math.floor(index / 2)]
    const startMs = 120_000 + index * 95_000
    return {
      id: 200 - index,
      gameId: summary.gameId,
      recordingId: 1,
      createdAt: summary.createdAt + startMs,
      startMs,
      endMs: startMs + video.ms,
      durationMs: video.ms,
      kind,
      title,
      favorite,
      bytes: video.bytes,
      url: `demo/${video.file}.mp4`,
      thumbUrl: `demo/${video.file}.jpg`,
      game: demoClipGame(summary)
    }
  })
  return demoClipList
}

const demoEdits = new Map<number, EditProject>()
let demoJob: ExportJob | null = null
let demoSessions: SessionRecording[] = []
function initDemoSessions(): void {
  if (demoSessions.length) return
  demoSessions = [0, 3, 7].map((gameIndex, index) => {
    const summary = demoHistory()[gameIndex]
    // the third one is two weeks old, so "Clean up" has something to show
    const startedAt = index === 2 ? Date.now() - 14 * 86_400_000 : summary.createdAt
    return {
      id: index + 1,
      gameId: summary.gameId,
      startedAt,
      durationMs: summary.duration * 1000,
      bytes: Math.round((summary.duration / 60) * 52e6),
      kept: index === 0,
      expiresAt: index === 0 ? null : startedAt + 7 * 86_400_000,
      url: `demo/${DEMO_VIDEOS[index].file}.mp4`,
      game: demoClipGame(summary)
    }
  })
}

function demoCleanup(): CleanupPreview {
  initDemoSessions()
  const expired = demoSessions.filter((session) => !session.kept && (session.expiresAt ?? 0) <= Date.now())
  const items: CleanupPreview['items'] = [
    { name: '2026-11-16T20-41-07', type: 'replay', bytes: 0.4e9, at: Date.now() - 86_400_000 },
    ...expired.map((session) => ({
      name: new Date(session.startedAt).toISOString().slice(0, 19).replace(/:/g, '-') + '.mp4',
      type: 'session' as const,
      bytes: session.bytes,
      at: session.startedAt
    }))
  ]
  const freedBytes = items.reduce((sum, item) => sum + item.bytes, 0)
  return { items, freedBytes, usedAfter: 3.1e9, overQuota: false }
}

const demoAchievements = {
  flights: { wormhole: 2, slingshot: 1 } as Partial<Record<'wormhole' | 'slingshot', number>>,
  seen: new Set<string>(),
  /** unlocked by hand in the admin tool, with the time */
  manual: new Map<string, number>()
}

let history: GameSummary[] | null = null
/** Made-up game history for the demo: the thrown game below plus older games with shuffled stats. */
function demoHistory(): GameSummary[] {
  history ??= Array.from({ length: 24 }, (_, index) => demoSummary(index))
  return history
}

/** Made-up ARAM: Mayhem game for the post-game summary demo. Game 0 is a big early lead that gets thrown. */
export function demoSummary(index = 0): GameSummary {
  const rand = rng(977 + index * 13)
  const won = index > 0 && rand() < 0.55
  // [name, championId, is me, premade with me]
  const names: [string, number, boolean, boolean][] = [
    ['Axel Fungus', 412, true, false],
    ['blackbird', 86, false, true],
    ['Doulul', 99, false, true],
    ['Toni', 222, false, false],
    ['ratio', 103, false, false],
    ['simwai', 157, false, false],
    ['Psychedelic Bard', 432, false, false],
    ['Guido', 25, false, false],
    ['Splitter', 11, false, false],
    ['NOATAQQ', 54, false, false]
  ]
  // kills, deaths, assists, damage to champions, damage taken, healing on teammates
  const stats = [
    [3, 7, 21, 14200, 31000, 9000],
    [9, 9, 11, 28100, 22000, 0],
    [4, 11, 9, 16900, 18000, 1200],
    [11, 6, 12, 33800, 15000, 0],
    [5, 8, 14, 21000, 26000, 3800],
    [12, 5, 14, 35100, 17000, 0],
    [6, 7, 20, 18800, 29000, 11000],
    [14, 6, 9, 31900, 14000, 0],
    [3, 7, 19, 15200, 38000, 2100],
    [6, 7, 16, 22400, 21000, 0]
  ]
  if (index > 0) {
    // older games: deal the stat lines out differently within each team, and Toni joins the group now and then
    for (const offset of [0, 5]) {
      for (let i = 4; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1))
        ;[stats[offset + i], stats[offset + j]] = [stats[offset + j], stats[offset + i]]
      }
    }
    names[3][3] = index % 3 !== 0
    names[2][3] = index % 4 !== 1
  }
  const augments = [
    [1011, 2107, 1349],
    [1180, 2139, 1149],
    [1072, 2034],
    [1238, 1401, 2102],
    [1013, 1353],
    [1205, 1305],
    [1328, 1358, 1421],
    [1098, 2080],
    [1020, 2032],
    [1054, 1325]
  ]
  const game = {
    gameId: 7300000001 - index,
    gameCreation: Date.now() - (40 + index * 310) * 60_000,
    gameDuration: 19 * 60 + 12,
    queueId: 2400,
    gameMode: 'KIWI',
    participants: names.map(([, champ], i) => ({
      participantId: i + 1,
      championId: champ,
      teamId: i < 5 ? 100 : 200,
      stats: {
        win: i < 5 === won,
        kills: stats[i][0],
        deaths: stats[i][1],
        assists: stats[i][2],
        totalDamageDealtToChampions: stats[i][3],
        totalDamageTaken: stats[i][4],
        damageSelfMitigated: Math.round(stats[i][4] * 0.4),
        totalHealsOnTeammates: stats[i][5],
        goldEarned: 9000 + stats[i][0] * 350,
        champLevel: 18,
        ...Object.fromEntries([3020, 3089, 3157, 4645, 3135, 3165, 3340].map((itemId, slot) => [`item${slot}`, itemId])),
        ...Object.fromEntries(augments[i].map((augmentId, slot) => [`playerAugment${slot + 1}`, augmentId]))
      }
    })),
    participantIdentities: names.map(([name], i) => ({
      participantId: i + 1,
      player: { puuid: `p${i}`, gameName: name, tagLine: 'EUW' }
    }))
  }
  // our gold lead per minute
  const thrown = [0, 300, 900, 1600, 2400, 3100, 3800, 4200, 3900, 3300, 2600, 1800, 900, 200, -700, -1500, -2300, -3200, -4100, -5000]
  const lead = index === 0 ? thrown : thrown.map((gold, minute) => Math.round((won ? 1 : -1) * (minute * 260 + gold * (rand() - 0.5))))
  const timeline = {
    frames: lead.map((goldLead, minute) => ({
      timestamp: minute * 60_000,
      participantFrames: Object.fromEntries(
        names.map((_, i) => [String(i + 1), { totalGold: 500 + minute * 600 + (i < 5 ? goldLead / 5 : 0) }])
      ),
      // one kill per minute (ours until minute 9, theirs after) plus an extra enemy kill every third minute
      events:
        minute > 0
          ? [
              {
                type: 'CHAMPION_KILL',
                timestamp: minute * 60_000 - 20_000,
                killerId: minute < 9 ? 1 + (minute % 5) : 6 + (minute % 5),
                victimId: 3
              },
              ...(minute % 3 === 0
                ? [{ type: 'CHAMPION_KILL', timestamp: minute * 60_000 - 5_000, killerId: 6 + (minute % 5), victimId: 2 }]
                : []),
              // turrets: ours take two while ahead, theirs two on the way back (teamId = the side that loses it)
              ...([5, 8, 16, 18].includes(minute)
                ? [
                    {
                      type: 'BUILDING_KILL',
                      timestamp: minute * 60_000 - 10_000,
                      killerId: minute < 9 ? 2 : 7,
                      teamId: minute < 9 ? 200 : 100
                    }
                  ]
                : [])
            ]
          : []
    }))
  }
  const premades = new Set(names.flatMap(([, , , premade], i) => (premade ? [`p${i}`] : [])))
  return { ...buildSummary(game, timeline, 'p0', premades), cosmos: 1_790_000_000_000 - index * 7_654_321 }
}

/**
 * The admin tool on the web demo's dev server: flights and app events work, everything that needs
 * the desktop (overlay windows, screen capture, the game database) doesn't. The minimap snapshot is
 * a picture served next to the page (admin-fixture.png), for working on the calibration view.
 */
function mockAdmin(emit: <K extends keyof RcEvents>(event: K, payload: RcEvents[K]) => void): AdminApi {
  const desktopOnly = async (): Promise<never> => {
    throw new Error('Only in the desktop app (npm run dev).')
  }
  const snapshot = async (): Promise<AdminMinimapSnapshot> => {
    const base: AdminMinimapSnapshot = {
      map: 12,
      mapName: null,
      inGame: false,
      display: { id: 1, width: 1920, height: 1080, scaleFactor: 1 },
      rect: { x: 0.8392, y: 0.7222, w: 0.1484, h: 0.2639 },
      image: null,
      pads: [
        { id: 'order-inner', team: 'ORDER', kind: 'inner', pos: { x: 0.37, y: 0.692 }, seen: 'present' },
        { id: 'order-outer', team: 'ORDER', kind: 'outer', pos: { x: 0.462, y: 0.594 }, seen: 'absent' },
        { id: 'chaos-outer', team: 'CHAOS', kind: 'outer', pos: { x: 0.589, y: 0.472 }, seen: 'unclear' },
        { id: 'chaos-inner', team: 'CHAOS', kind: 'inner', pos: { x: 0.686, y: 0.386 }, seen: 'present' }
      ],
      source: 'built-in',
      patch: 0.065
    }
    try {
      const bitmap = await createImageBitmap(await (await fetch('admin-fixture.png')).blob())
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext('2d')!
      context.drawImage(bitmap, 0, 0)
      const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height)
      return { ...base, image: { width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data.buffer) } }
    } catch {
      return { ...base, error: 'Only in the desktop app (npm run dev).' }
    }
  }
  return {
    acceptMatch: async () => emit('journey', { seed: Date.now() }),
    emit: async (event, payload) => emit(event, payload),
    simStart: desktopOnly,
    simAction: async () => null,
    simState: async () => null,
    simStop: async () => undefined,
    showMinimapDemo: desktopOnly,
    showFrames: desktopOnly,
    showLoading: desktopOnly,
    showHistoryLobby: desktopOnly,
    hideOverlays: async () => undefined,
    saveTestGame: desktopOnly,
    deleteTestGames: async () => 0,
    unlockAchievement: async (id) => {
      demoAchievements.manual.set(id, Date.now())
      demoAchievements.seen.delete(id)
      emit('achievementsUnlocked', [id])
    },
    discordPreview: async () => ({ gameId: null, payload: null, skip: 'Only in the desktop app (npm run dev).' }),
    resetAchievements: async () => {
      demoAchievements.manual.clear()
      demoAchievements.seen.clear()
      return 0
    },
    recorderReloadFfmpeg: desktopOnly,
    recorderTestCapture: desktopOnly,
    recorderTestRecording: desktopOnly,
    recorderRing: async () => ({ segments: 0, from: 0, to: 0, bytes: 0, pending: [], bookmarks: 0, offset: null }),
    log: async () => ['12:00:00.000 admin: web demo – the log is only kept by the desktop app'],
    minimapSnapshot: snapshot,
    classifyPads: async (pads) => pads.map(() => null),
    measuredPads: async () => ({}),
    savePads: async () => ({})
  }
}
