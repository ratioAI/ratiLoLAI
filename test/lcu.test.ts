import { describe, expect, it } from 'vitest'
import { parseCommandLine, parseLockfile } from '../src/main/lcu/credentials'
import {
  buildItemSet,
  buildRunePagePayload,
  isOurItemSet,
  orderSpells,
  parseChampSelect,
  positionToRole,
  regionToPlatform
} from '../src/main/lcu/champSelect'
import { LcuManager } from '../src/main/lcu/manager'
import { parseLiveData } from '../src/main/live/liveClient'
import type { ChampionBuild, Settings, StaticData } from '../src/shared/types'

describe('LCU credentials', () => {
  it('parses the lockfile', () => {
    expect(parseLockfile('LeagueClient:1234:54321:s3cr3t:https')).toEqual({ port: 54321, password: 's3cr3t', protocol: 'https' })
    expect(parseLockfile('garbage')).toBeNull()
  })
  it('parses the LeagueClientUx command line', () => {
    const cmd =
      '"C:/Riot Games/League of Legends/LeagueClientUx.exe" "--riotclient-auth-token=x" "--app-port=61234" "--remoting-auth-token=AbC-123_x" "--install-directory=C:/Riot Games/League of Legends"'
    expect(parseCommandLine(cmd)).toEqual({ port: 61234, password: 'AbC-123_x', protocol: 'https' })
    expect(parseCommandLine('notepad.exe')).toBeNull()
  })
})

describe('champ select', () => {
  const session = {
    localPlayerCellId: 2,
    myTeam: [
      { cellId: 0, championId: 86, assignedPosition: 'top' },
      { cellId: 2, championId: 0, championPickIntent: 103, assignedPosition: 'middle', spell1Id: 4, spell2Id: 14 }
    ],
    theirTeam: [{ cellId: 5, championId: 122 }],
    actions: [
      [{ actorCellId: 0, championId: 157, completed: true, type: 'ban' }],
      [{ actorCellId: 2, championId: 103, completed: false, type: 'pick' }]
    ]
  }
  it('parses my champion, role and bans', () => {
    const s = parseChampSelect(session)!
    expect(s.myChampionId).toBe(103)
    expect(s.myRole).toBe('MIDDLE')
    expect(s.locked).toBe(false)
    expect(s.bans).toEqual([157])
    expect(s.enemies[0].championId).toBe(122)
  })
  it('detects lock-in', () => {
    const locked = { ...session, actions: [[{ actorCellId: 2, championId: 103, completed: true, type: 'pick' }]] }
    expect(parseChampSelect(locked)!.locked).toBe(true)
  })
  it('maps positions and regions', () => {
    expect(positionToRole('utility')).toBe('UTILITY')
    expect(positionToRole('')).toBeNull()
    expect(regionToPlatform('EUW')).toBe('euw1')
    expect(regionToPlatform('??')).toBeNull()
  })
})

describe('import payloads', () => {
  const build: ChampionBuild = {
    championId: 103,
    role: 'MIDDLE',
    mode: 'ranked',
    patch: '15.19',
    games: 100,
    winRate: 0.52,
    pickRate: 0.1,
    banRate: 0.05,
    tier: 'A',
    availableRoles: [{ role: 'MIDDLE', games: 100 }],
    runes: [
      {
        value: {
          primaryStyle: 8200,
          subStyle: 8300,
          primary: [8214, 8226, 8210, 8237],
          secondary: [8345, 8347],
          shards: [5008, 5008, 5011]
        },
        g: 50,
        w: 27,
        winRate: 0.54,
        pickRate: 0.5
      }
    ],
    spells: [{ value: [4, 14], g: 80, w: 40, winRate: 0.5, pickRate: 0.8 }],
    starters: [{ value: [1056, 2003, 2003], g: 70, w: 35, winRate: 0.5, pickRate: 0.7 }],
    core: [{ value: [6655, 3020, 4645], g: 40, w: 22, winRate: 0.55, pickRate: 0.4 }],
    boots: [{ value: 3020, g: 60, w: 30, winRate: 0.5, pickRate: 0.6 }],
    late: [[{ value: 3089, g: 10, w: 6, winRate: 0.6, pickRate: 0.3 }], [], []],
    items: [],
    skillMax: [],
    skillPath: [],
    counters: [],
    goodAgainst: [],
    avgDuration: 1800
  }
  // a finished item unless the tags say otherwise
  const item = (id: number, ...tags: string[]) => {
    const boots = tags.includes('Boots')
    const basic = boots || tags.some((tag) => ['Consumable', 'Trinket', 'Lane'].includes(tag))
    return { id, name: `item ${id}`, tags, gold: basic ? 500 : 3000, completed: !basic, boots, starter: false }
  }
  const data = {
    champions: { 103: { id: 'Ahri', key: 103, name: 'Ahri', title: '', tags: [] } },
    items: Object.fromEntries(
      [
        item(1056, 'Lane'),
        item(2003, 'Consumable'),
        item(6655, 'SpellDamage', 'Mana'),
        item(3020, 'Boots', 'MagicPenetration'),
        item(3158, 'Boots', 'CooldownReduction'),
        // tier 3 boots: finished, cheap, Gunmetal Greaves without the Boots tag
        { ...item(3175, 'MagicPenetration'), tags: ['Boots', 'MagicPenetration'], gold: 1100 },
        { ...item(3172, 'AttackSpeed', 'LifeSteal'), gold: 1100 },
        item(4645, 'SpellDamage', 'MagicPenetration'),
        item(3089, 'SpellDamage'),
        item(3157, 'SpellDamage', 'Armor'),
        item(3102, 'SpellDamage', 'SpellBlock'),
        item(3135, 'SpellDamage', 'MagicPenetration'),
        item(3084, 'Health', 'HealthRegen'),
        item(4629, 'Health', 'SpellDamage'),
        item(3165, 'SpellDamage'),
        item(3116, 'Health', 'SpellDamage'),
        item(6653, 'Health', 'SpellDamage'),
        item(3003, 'SpellDamage', 'Mana'),
        item(2055, 'Consumable'),
        item(3340, 'Trinket'),
        item(3364, 'Trinket'),
        item(2138, 'Consumable', 'Health'),
        item(2139, 'Consumable', 'SpellDamage'),
        item(2140, 'Consumable', 'Damage')
      ].map((entry) => [entry.id, entry])
    )
  } as unknown as StaticData
  const option = (value: number, g: number) => ({ value, g, w: Math.round(g / 2), winRate: 0.5, pickRate: g / 100 })
  const ids = (set: ReturnType<typeof buildItemSet>, type: string) =>
    set.blocks.find((block) => block.type.startsWith(type))?.items.map((entry) => Number(entry.id)) ?? []

  it('creates a rune page with 9 perks', () => {
    const page = buildRunePagePayload(build, 'Ahri')!
    expect(page.selectedPerkIds).toHaveLength(9)
    expect(page.name.startsWith('ratioAI: ')).toBe(true)
    expect(page.name.length).toBeLessThanOrEqual(25)
  })

  it('creates an item set with starter, core and consumables', () => {
    const set = buildItemSet(build, data)
    expect(set.associatedChampions).toEqual([103])
    expect(set.blocks[0].items).toEqual([
      { id: '1056', count: 1 },
      { id: '2003', count: 2 }
    ])
    expect(set.blocks.some((b) => b.type.startsWith('Core build'))).toBe(true)
  })

  it('adds the items players finish anywhere as defensive and damage options, each item once', () => {
    const set = buildItemSet(
      {
        ...build,
        boots: [option(3020, 60), option(3158, 30)],
        // 3157, 3102 and 3084 were never anyone's 4th to 6th item, but players do buy them
        items: [6655, 4645, 3089, 3157, 3175, 3135, 3102, 4629, 3172, 3084, 3165].map((id, i) => option(id, 40 - i)),
        core: [{ ...option(0, 40), value: [6655, 4645, 3165] }]
      },
      data
    )
    expect(ids(set, 'Core build')).toEqual([6655, 4645, 3165])
    // boot upgrades join the boots instead of the options
    expect(ids(set, 'Boots')).toEqual([3020, 3158, 3175, 3172])
    expect(ids(set, '4th')).toEqual([3089])
    // resists and pure health count as defensive, the rest adds damage
    expect(ids(set, 'Defensive options')).toEqual([3157, 3102, 3084])
    expect(ids(set, 'Damage options')).toEqual([3135, 4629])
    // nothing of the core or the 4th–6th block shows up again
    const listed = ['Core build', '4th', 'Defensive', 'Damage'].flatMap((type) => ids(set, type))
    expect(new Set(listed).size).toBe(listed.length)
    // an AP core gets Elixir of Sorcery, wards only exist on Summoner's Rift
    expect(ids(set, 'Consumables')).toEqual([2003, 2139, 2055, 3340, 3364])
  })

  it('leaves out items the current patch no longer has, and one-offs once there are enough others', () => {
    const many = [3157, 3102, 3084, 3135, 4629, 3165, 3089, 3116, 6653, 3003].map((id) => option(id, 5))
    const set = buildItemSet(
      {
        ...build,
        late: [[], [], []],
        items: [option(999999, 30), ...many, option(4645, 1)],
        core: [{ ...option(0, 40), value: [6655, 3020] }]
      },
      data
    )
    const options = [...ids(set, 'Defensive options'), ...ids(set, 'Damage options')]
    expect(options).not.toContain(999999)
    // ten items were bought at least twice, so the single 4645 purchase is noise
    expect(options).not.toContain(4645)
    expect(options).toContain(3157)
  })

  it('shows the second most common core as a whole path, no wards on the Howling Abyss', () => {
    const set = buildItemSet(
      {
        ...build,
        mode: 'aram',
        role: 'ARAM',
        core: [
          { ...option(0, 40), value: [6655, 4645, 3089] },
          // the same three items in another order isn't an alternative
          { ...option(0, 20), value: [4645, 6655, 3089] },
          { ...option(0, 12), value: [6655, 3135, 3089] }
        ]
      },
      data
    )
    expect(set.map).toBe('HA')
    expect(ids(set, 'Alternative core')).toEqual([6655, 3135, 3089])
    expect(ids(set, 'Consumables')).toEqual([2003, 2139])
  })

  it('recognises every item set ratioAI made for a champion, whatever the client did to its uid', () => {
    expect(isOurItemSet({ uid: 'rift-companion-157', title: 'ratioAI Yasuo Mid 16.19', associatedChampions: [157] }, 157)).toBe(true)
    expect(isOurItemSet({ uid: 'rift-companion-aram-157', title: 'ratioAI Yasuo ARAM 16.19', associatedChampions: [157] }, 157)).toBe(true)
    // a uid the client handed out itself, and the title from before the rename
    expect(
      isOurItemSet({ uid: '5b1c0f7e-3a4d-4c1e-9f0a-1d2e3f4a5b6c', title: 'ratioAI Yasuo Mid 16.19', associatedChampions: [157] }, 157)
    ).toBe(true)
    expect(isOurItemSet({ uid: 'x', title: 'RC Yasuo MIDDLE 15.19', associatedChampions: [157] }, 157)).toBe(true)
    // Sivir (15) must not take Yasuo's (157) set, nor the player's own sets
    expect(isOurItemSet({ uid: 'rift-companion-157', title: 'ratioAI Yasuo Mid 16.19', associatedChampions: [157] }, 15)).toBe(false)
    expect(isOurItemSet({ uid: 'rift-companion-157' }, 15)).toBe(false)
    expect(isOurItemSet({ uid: 'mine', title: 'Yasuo crit', associatedChampions: [157] }, 157)).toBe(false)
    expect(isOurItemSet({ uid: 'mine', title: 'RCs Yasuo', associatedChampions: [157] }, 157)).toBe(false)
  })

  it('replaces all older sets for the champion on import and keeps everything else', async () => {
    const own = { uid: 'mine', title: 'My Yasuo', associatedChampions: [157] }
    const other = { uid: 'rift-companion-15', title: 'ratioAI Sivir Bot 16.19', associatedChampions: [15] }
    const old = [
      { uid: 'rift-companion-157', title: 'ratioAI Yasuo Mid 16.19', associatedChampions: [157] },
      { uid: 'rift-companion-aram-157', title: 'ratioAI Yasuo ARAM 16.19', associatedChampions: [157] },
      { uid: '0d6f5e1a-77aa-4b3c-8e2f-0123456789ab', title: 'ratioAI Yasuo Mid 16.18', associatedChampions: [157] }
    ]
    const stored = { accountId: 1, timestamp: 0, itemSets: [own, ...old, other] as unknown[] }
    const client = {
      get: async (path: string) => (path.includes('current-summoner') ? { summonerId: 42 } : structuredClone(stored)),
      request: async (method: string, path: string, body: typeof stored) => {
        expect([method, path]).toEqual(['PUT', '/lol-item-sets/v1/item-sets/42/sets'])
        stored.itemSets = body.itemSets
      }
    }
    const logs: string[] = []
    const lcu = new LcuManager({
      settings: () => ({}) as Settings,
      staticData: async () =>
        ({ ...data, champions: { 157: { id: 'Yasuo', key: 157, name: 'Yasuo', title: '', tags: [] } } }) as StaticData,
      build: async () => ({ ...build, championId: 157 }),
      liveCurve: () => [],
      log: (message) => logs.push(message),
      emit: {} as never
    })
    ;(lcu as unknown as { client: unknown }).client = client
    const result = await lcu.importBuild(157, 'MIDDLE', ['items'])
    expect(result.errors).toEqual([])
    const titles = (stored.itemSets as { title: string }[]).map((set) => set.title)
    expect(titles).toEqual(['ratioAI Yasuo Mid 15.19', 'My Yasuo', 'ratioAI Sivir Bot 16.19'])
    expect(logs.some((line) => line.includes('replaced 3 older sets'))).toBe(true)
    // the follow-up check finds exactly one set, so it stays quiet
    expect(logs.some((line) => line.includes('the client holds'))).toBe(false)
  })

  it('puts Flash on the preferred key', () => {
    expect(orderSpells([14, 4], 'D')).toEqual([4, 14])
    expect(orderSpells([4, 14], 'F')).toEqual([14, 4])
    expect(orderSpells([11, 6], 'F')).toEqual([11, 6])
  })
})

describe('live client data', () => {
  it('parses the Live Client Data API payload', () => {
    const state = parseLiveData({
      activePlayer: { riotId: 'Me#EUW' },
      gameData: { gameTime: 600, gameMode: 'CLASSIC' },
      allPlayers: [
        {
          riotId: 'Me#EUW',
          championName: 'Ahri',
          team: 'ORDER',
          level: 9,
          position: 'MIDDLE',
          isDead: false,
          respawnTimer: 0,
          scores: { kills: 3, deaths: 1, assists: 2, creepScore: 90 },
          items: [
            { itemID: 3020, slot: 1 },
            { itemID: 6655, slot: 0 }
          ],
          summonerSpells: { summonerSpellOne: { displayName: 'Flash' }, summonerSpellTwo: { displayName: 'Ignite' } }
        }
      ],
      events: { Events: [{ EventName: 'ChampionKill', EventTime: 500, KillerName: 'Me', VictimName: 'You' }] }
    })!
    expect(state.players[0].items).toEqual([6655, 3020])
    expect(state.events[0].text).toContain('Me')
    expect(parseLiveData({})).toBeNull()
  })
})

describe('auto-accept delay', () => {
  it('is random within the chosen range, never instant unless asked', async () => {
    const { acceptDelayMs } = await import('../src/main/lcu/acceptDelay')
    expect(acceptDelayMs('instant')).toBe(0)
    const human = Array.from({ length: 500 }, () => acceptDelayMs('human'))
    expect(Math.min(...human)).toBeGreaterThanOrEqual(2000)
    expect(Math.max(...human)).toBeLessThanOrEqual(6000)
    expect(new Set(human).size).toBeGreaterThan(400)
    expect(acceptDelayMs('slow', 0, () => 0)).toBe(4000)
    expect(acceptDelayMs('slow', 0, () => 1)).toBe(8000)
  })
  it('still accepts in time when the popup was noticed late', async () => {
    const { acceptDelayMs } = await import('../src/main/lcu/acceptDelay')
    expect(acceptDelayMs('slow', 5, () => 1)).toBe(4500)
  })
})
