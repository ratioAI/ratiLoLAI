import type { ChampionBuild, ChampSelectPlayer, ChampSelectState, Platform, Role, StaticData, StaticItem } from '@shared/types'
import { ROLE_LABELS, selectModeOfQueue } from '@shared/types'

const POSITION_TO_ROLE: Record<string, Role> = {
  top: 'TOP',
  jungle: 'JUNGLE',
  middle: 'MIDDLE',
  mid: 'MIDDLE',
  bottom: 'BOTTOM',
  utility: 'UTILITY',
  support: 'UTILITY'
}

export function positionToRole(position: string | undefined | null): Role | null {
  return (position && POSITION_TO_ROLE[position.toLowerCase()]) || null
}

const REGION_TO_PLATFORM: Record<string, Platform> = {
  EUW: 'euw1',
  EUW1: 'euw1',
  EUNE: 'eun1',
  EUN1: 'eun1',
  NA: 'na1',
  NA1: 'na1',
  KR: 'kr',
  BR: 'br1',
  BR1: 'br1',
  LA1: 'la1',
  LAN: 'la1',
  LA2: 'la2',
  LAS: 'la2',
  OC1: 'oc1',
  OCE: 'oc1',
  TR: 'tr1',
  TR1: 'tr1',
  RU: 'ru',
  JP: 'jp1',
  JP1: 'jp1',
  SG2: 'sg2',
  PH2: 'sg2',
  SG: 'sg2',
  PH: 'sg2',
  TH: 'sg2',
  TW: 'tw2',
  TW2: 'tw2',
  VN: 'vn2',
  VN2: 'vn2',
  ME1: 'me1'
}

export function regionToPlatform(region: string | undefined): Platform | null {
  return (region && REGION_TO_PLATFORM[region.toUpperCase()]) || null
}

interface RawCell {
  cellId: number
  championId: number
  championPickIntent?: number
  assignedPosition?: string
  spell1Id?: number
  spell2Id?: number
}

interface RawAction {
  actorCellId: number
  championId: number
  completed: boolean
  type: string
}

export interface RawSession {
  localPlayerCellId: number
  myTeam: RawCell[]
  theirTeam: RawCell[]
  actions: RawAction[][]
}

export function parseChampSelect(
  session: RawSession | null | undefined,
  queueId: number | null = null,
  gameMode: string | null = null
): ChampSelectState | null {
  if (!session || !Array.isArray(session.myTeam)) return null
  const actions = (session.actions ?? []).flat()
  // championPickIntent is the hovered champion before lock-in
  const toPlayer = (cell: RawCell, team: 'ally' | 'enemy'): ChampSelectPlayer => ({
    cellId: cell.cellId,
    championId: cell.championId || cell.championPickIntent || 0,
    role: positionToRole(cell.assignedPosition),
    isLocal: team === 'ally' && cell.cellId === session.localPlayerCellId,
    team,
    spell1Id: cell.spell1Id ?? 0,
    spell2Id: cell.spell2Id ?? 0
  })
  const allies = session.myTeam.map((cell) => toPlayer(cell, 'ally'))
  const enemies = (session.theirTeam ?? []).map((cell) => toPlayer(cell, 'enemy'))
  const localPlayer = allies.find((player) => player.isLocal)
  const locked = actions.some(
    (action) => action.type === 'pick' && action.actorCellId === session.localPlayerCellId && action.completed && action.championId > 0
  )
  const bans = actions
    .filter((action) => action.type === 'ban' && action.completed && action.championId > 0)
    .map((action) => action.championId)
  return {
    active: true,
    queueId,
    mode: selectModeOfQueue(queueId, gameMode),
    myChampionId: localPlayer?.championId ?? 0,
    myRole: localPlayer?.role ?? null,
    locked,
    allies,
    enemies,
    bans
  }
}

// Payloads for importing a build into the client

export const RUNE_PAGE_PREFIX = 'ratioAI: '
/** Prefixes used by versions before the rename, so we still recognise (and replace) those pages. */
export const LEGACY_RUNE_PAGE_PREFIXES = ['RC: ']
export const isOurRunePage = (name: string): boolean =>
  [RUNE_PAGE_PREFIX, ...LEGACY_RUNE_PAGE_PREFIXES].some((prefix) => name.startsWith(prefix))
export const ITEM_SET_UID_PREFIX = 'rift-companion-'
const FLASH = 4

export function buildRunePagePayload(build: ChampionBuild, championName: string) {
  const page = build.runes[0]?.value
  if (!page) return null
  return {
    name: `${RUNE_PAGE_PREFIX}${championName} ${ROLE_LABELS[build.role]}`.slice(0, 25),
    primaryStyleId: page.primaryStyle,
    subStyleId: page.subStyle,
    selectedPerkIds: [...page.primary, ...page.secondary, ...page.shards],
    current: true
  }
}

/** Returns [spell1Id (D), spell2Id (F)], putting Flash on the preferred key. */
export function orderSpells(spells: number[], flashOn: 'D' | 'F'): [number, number] | null {
  if (spells.length !== 2) return null
  const [first, second] = spells
  if (first !== FLASH && second !== FLASH) return [first, second]
  const other = first === FLASH ? second : first
  return flashOn === 'D' ? [FLASH, other] : [other, FLASH]
}

const pct = (ratio: number): string => `${(ratio * 100).toFixed(1)}%`

/** Title prefixes of our item sets, including the one from before the rename ("RC Yasuo Mid 15.19"). */
const ITEM_SET_TITLE = /^ratioAI\b|^RC .+ \d+\.\d+$/

export interface StoredItemSet {
  uid?: string
  title?: string
  associatedChampions?: number[]
}

/**
 * True for every item set ratioAI made for this champion, in any mode and role – those are replaced on
 * the next import. Recognised by uid or by title, since the uid alone let old sets pile up, and by the
 * champion the set is tied to (a uid prefix match alone would take Yasuo's 157 for Sivir's 15).
 */
export function isOurItemSet(set: StoredItemSet, championId: number): boolean {
  const uid = set.uid ?? ''
  const ours = uid.startsWith(ITEM_SET_UID_PREFIX) || ITEM_SET_TITLE.test(set.title ?? '')
  if (!ours) return false
  if (set.associatedChampions?.length) return set.associatedChampions.includes(championId)
  return uid === `${ITEM_SET_UID_PREFIX}${championId}` || uid === `${ITEM_SET_UID_PREFIX}aram-${championId}`
}

/** Most-bought options of the 4th, 5th and 6th slot, taken in turns so every slot gets its favourites in. */
function interleave(slots: number[][]): number[] {
  const out: number[] = []
  for (let rank = 0; rank < Math.max(0, ...slots.map((slot) => slot.length)); rank++) {
    for (const slot of slots) if (slot[rank] !== undefined) out.push(slot[rank])
  }
  return out
}

const RESIST_TAGS = ['Armor', 'SpellBlock', 'MagicResist']
const DAMAGE_TAGS = ['Damage', 'SpellDamage', 'CriticalStrike', 'AttackSpeed', 'ArmorPenetration', 'MagicPenetration', 'OnHit']
/** Resists (Zhonya's, Death's Dance, Wit's End …) or pure health (Heartsteel); everything else adds damage. */
const isDefensive = (tags: string[]): boolean =>
  tags.some((tag) => RESIST_TAGS.includes(tag)) || (tags.includes('Health') && !tags.some((tag) => DAMAGE_TAGS.includes(tag)))

/**
 * Tier 3 boots (Swiftmarch, Gunmetal Greaves …) count as completed items, but belong with the boots.
 * Gunmetal Greaves lacks the Boots tag, and they are the only completed items under 2000 gold.
 */
const isBootUpgrade = (item: StaticItem): boolean => item.completed && (item.tags.includes('Boots') || item.gold < 2000)

/** Options per situational block, and how many items have to be bought twice before one-offs are left out. */
const OPTIONS_PER_BLOCK = 8
const SOLID_POOL = 10

const HEALTH_POTION = 2003
const ELIXIR_OF_IRON = 2138
const ELIXIR_OF_SORCERY = 2139
const ELIXIR_OF_WRATH = 2140
/** Control Ward, Stealth Ward, Oracle Lens – vision only exists on Summoner's Rift. */
const RIFT_VISION = [2055, 3340, 3364]

export function buildItemSet(build: ChampionBuild, data: StaticData) {
  const champion = data.champions[build.championId]
  const blocks: { type: string; items: { id: string; count: number }[] }[] = []
  // the stats can be a few patches old: items removed since would show up as empty slots in the shop
  const exists = (id: number): boolean => Boolean(data.items[id])
  /** A finished item the shop still sells, boots aside. */
  const finished = (id: number): boolean => {
    const item = data.items[id]
    return Boolean(item?.completed) && !isBootUpgrade(item)
  }
  // duplicate ids become one entry with a count (e.g. 2x Doran's Ring)
  const addBlock = (type: string, ids: number[]) => {
    const counted = new Map<number, number>()
    for (const id of ids) counted.set(id, (counted.get(id) ?? 0) + 1)
    const items = [...counted.entries()].map(([id, count]) => ({ id: String(id), count }))
    if (items.length) blocks.push({ type, items })
  }
  // every item at most once across the core, 4th–6th and situational blocks
  const shown = new Set<number>()
  const fresh = (ids: number[], limit: number): number[] => {
    const out: number[] = []
    for (const id of ids) {
      if (out.length >= limit) break
      if (shown.has(id) || !finished(id)) continue
      shown.add(id)
      out.push(id)
    }
    return out
  }

  // starters can hold items the map's shop has but Data Dragon's Summoner's Rift list doesn't, so they aren't filtered
  build.starters
    .slice(0, 2)
    .forEach((starter, i) => addBlock(`${i ? 'Alternative start' : 'Starting items'} (${pct(starter.winRate)} WR)`, starter.value))
  // the core is shown as bought, a boot upgrade bought as 3rd item included
  const core = build.core[0]
  if (core) addBlock(`Core build (${pct(core.winRate)} WR, ${core.g} games)`, core.value.filter(exists))
  for (const id of core?.value ?? []) shown.add(id)
  // the usual boots, then the upgrades players buy for them late
  const upgrades = build.items.map((option) => option.value).filter((id) => data.items[id] && isBootUpgrade(data.items[id]))
  addBlock('Boots', [
    ...build.boots
      .map((option) => option.value)
      .filter((id) => data.items[id]?.boots)
      .slice(0, 3),
    ...upgrades.filter((id) => !shown.has(id)).slice(0, 2)
  ])
  addBlock('4th – 6th item', fresh(interleave(build.late.map((slot) => slot.map((option) => option.value))), 6))

  // everything else players of this champion finish, most bought first; one-offs only while the data is thin
  const pool = build.items.filter((option) => finished(option.value) && !shown.has(option.value))
  const minGames = pool.filter((option) => option.g >= 2).length >= SOLID_POOL ? 2 : 1
  const candidates = pool.filter((option) => option.g >= minGames).map((option) => option.value)
  const defensive = candidates.filter((id) => isDefensive(data.items[id].tags))
  addBlock('Defensive options', fresh(defensive, OPTIONS_PER_BLOCK))
  addBlock(
    'Damage options',
    fresh(
      candidates.filter((id) => !defensive.includes(id)),
      OPTIONS_PER_BLOCK
    )
  )

  // another common core as a whole path – the first one with other items, not the same three in another order
  const alternative = build.core.slice(1).find((option) => option.g >= 2 && option.value.some((id) => !(core?.value ?? []).includes(id)))
  if (alternative) addBlock(`Alternative core (${pct(alternative.winRate)} WR, ${alternative.g} games)`, alternative.value.filter(exists))

  // the elixirs that fit the core build: Sorcery for ability power, Wrath for attack damage, Iron for everyone but mages
  const coreTags = new Set((core?.value ?? []).flatMap((id) => data.items[id]?.tags ?? []))
  const elixirs = [
    ...(coreTags.has('SpellDamage') ? [ELIXIR_OF_SORCERY] : [ELIXIR_OF_IRON]),
    ...(coreTags.has('Damage') ? [ELIXIR_OF_WRATH] : [])
  ]
  const vision = build.mode === 'aram' ? [] : RIFT_VISION
  addBlock('Consumables & trinkets', [HEALTH_POTION, ...elixirs, ...vision].filter(exists))

  return {
    title: `ratioAI ${champion?.name ?? build.championId} ${ROLE_LABELS[build.role]} ${build.patch}`,
    uid: `${ITEM_SET_UID_PREFIX}${build.mode === 'aram' ? 'aram-' : ''}${build.championId}`,
    type: 'custom',
    map: build.mode === 'aram' ? 'HA' : 'SR',
    mode: 'any',
    associatedChampions: [build.championId],
    // map 11 is Summoner's Rift, 12 is Howling Abyss
    associatedMaps: build.mode === 'aram' ? [12] : [11],
    blocks,
    sortrank: 0,
    startedFrom: 'blank',
    preferredItemSlots: []
  }
}
