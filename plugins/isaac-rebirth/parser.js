/**
 * The Binding of Isaac: Rebirth 存档分析插件（Steam Stat apiVersion 1）。
 *
 * persistentgamedata*.dat 格式（小端、未加密）：
 *   0x00  16 字节头部 "ISAACNGSAVE09R  "（06R = Rebirth，08R = Afterbirth，09R = Afterbirth+ / Repentance / Repentance+）
 *   0x10  4 字节当前对局校验值（0 = 没有进行中的对局）
 *   0x14  若干数据块：[块 ID][块大小][元素数][数据]
 *         1 秘密(bool)  2 事件计数(int32)  3 关卡计数(int32)  4 道具图鉴(bool)  5 小 Boss(bool)  6 Boss(bool)
 *         7 挑战(bool)  8 过场动画(int32)  9 游戏设置(int32)  10 特殊种子(bool)  11 怪物图鉴
 *         bool / int32 块的元素大小固定为 1 / 4 字节（块大小字段对部分块并不准确，按元素数计算）。
 *   怪物图鉴：4 个分区（4 死亡、2 击杀、3 命中、1 遭遇），分区为 [分区 ID][大小][条目…]，
 *         条目 8 字节 = (type << 20 | variant << 8) + 计数，条目数 = 大小 / 4。
 *   文件末尾 8 字节为加载计数与校验和。
 * 通关标记保存在事件计数中（PROGRESSION_* 系列），值低 2 位为单机难度（1 普通，2/3 困难），
 * Repentance+ 的 2~3 位为联机难度。
 *
 * 插件只读取传入的字节副本，不会也不能修改原始存档。
 */
(function () {
  'use strict'

  const CHUNK = { achievements: 1, counters: 2, levelCounters: 3, collectibles: 4, minibosses: 5, bosses: 6, challenges: 7, cutscenes: 8, settings: 9, specialSeeds: 10, bestiary: 11 }
  const INT_CHUNKS = new Set([CHUNK.counters, CHUNK.levelCounters, CHUNK.cutscenes, CHUNK.settings])
  const BESTIARY_SECTIONS = { 4: 'deaths', 2: 'kills', 3: 'hits', 1: 'encounters' }

  // 通关标记对应的事件计数 ID：前 14 个角色 / 遗骸 / Repentance 新角色与堕化角色（共 19 个）
  const MARKS_CLASSIC = [27, 41, 55, 69, 83, 97, 116, 130, 144, 173]
  const MARKS_FORGOTTEN = [203, 204, 205, 206, 207, 208, 209, 210, 211, 213]
  const MARKS_REPENTANCE = [214, 233, 252, 271, 290, 309, 328, 347, 366, 404]
  const MOTHER_BASE = 423
  const BEAST_BASE = 457
  const GREED_COINS_CLASSIC = 159
  const GREED_COINS_FORGOTTEN = 212
  const GREED_COINS_REPENTANCE = 385

  class SaveFormatError extends Error {}

  // ---------------------------------------------------------------------------
  // 二进制解析
  // ---------------------------------------------------------------------------

  function parseSave(bytes) {
    if (bytes.length < 0x20) {
      throw new SaveFormatError('tooShort')
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const header = String.fromCharCode(...bytes.subarray(0, 16)).trimEnd()
    if (!header.startsWith('ISAACNGSAVE')) {
      throw new SaveFormatError('badHeader')
    }
    const u32 = (offset) => {
      if (offset < 0 || offset + 4 > bytes.length) {
        throw new SaveFormatError('truncated')
      }
      return view.getUint32(offset, true)
    }
    const chunks = new Map()
    let offset = 0x14
    let bestiary = null
    while (offset + 12 <= bytes.length) {
      const id = u32(offset)
      if (id < 1 || id > 11 || chunks.has(id)) {
        break
      }
      const declaredSize = u32(offset + 4)
      const count = u32(offset + 8)
      offset += 12
      if (id === CHUNK.bestiary) {
        bestiary = { deaths: new Map(), kills: new Map(), hits: new Map(), encounters: new Map() }
        for (let section = 0; section < 4; section++) {
          const sectionId = u32(offset)
          const size = u32(offset + 4)
          offset += 8
          const target = bestiary[BESTIARY_SECTIONS[sectionId]]
          const entries = Math.floor(size / 4)
          for (let index = 0; index < entries; index++) {
            const key = u32(offset + index * 8)
            const value = u32(offset + index * 8 + 4)
            if (target) {
              target.set(`${key >>> 20}.${(key >>> 8) & 0xFFF}`, value)
            }
          }
          offset += entries * 8
        }
        chunks.set(id, { offset, count, declaredSize })
        continue
      }
      const elementSize = INT_CHUNKS.has(id) ? 4 : 1
      const length = count * elementSize
      if (offset + length > bytes.length) {
        throw new SaveFormatError('truncated')
      }
      chunks.set(id, { offset, count, elementSize })
      offset += length
    }
    if (!chunks.has(CHUNK.achievements) || !chunks.has(CHUNK.counters)) {
      throw new SaveFormatError('noChunks')
    }
    const bools = (id) => {
      const chunk = chunks.get(id)
      return chunk ? bytes.subarray(chunk.offset, chunk.offset + chunk.count) : new Uint8Array(0)
    }
    const ints = (id) => {
      const chunk = chunks.get(id)
      if (!chunk) {
        return []
      }
      const values = Array.from({ length: chunk.count })
      for (let index = 0; index < chunk.count; index++) {
        values[index] = view.getInt32(chunk.offset + index * 4, true)
      }
      return values
    }
    return {
      header,
      ongoingRun: u32(0x10) !== 0,
      achievements: bools(CHUNK.achievements),
      counters: ints(CHUNK.counters),
      collectibles: bools(CHUNK.collectibles),
      bosses: bools(CHUNK.bosses),
      challenges: bools(CHUNK.challenges),
      bestiary,
    }
  }

  function editionOf(save) {
    const version = save.header.slice(11, 13)
    if (version === '06') {
      return { key: 'rebirth', label: 'Rebirth', characters: 11 }
    }
    if (version === '08') {
      return { key: 'afterbirth', label: 'Afterbirth', characters: 12 }
    }
    const secrets = save.achievements.length - 1
    if (secrets >= 641) {
      return { key: 'repentancePlus', label: 'Repentance+', characters: 34 }
    }
    if (secrets >= 637) {
      return { key: 'repentance', label: 'Repentance', characters: 34 }
    }
    return { key: 'afterbirthPlus', label: 'Afterbirth+', characters: 15 }
  }

  /** 每个角色每个标记的事件计数 ID（index 为角色序号 0~33） */
  function markCounterIds(index) {
    const ten = index < 14
      ? MARKS_CLASSIC.map(base => base + index)
      : index === 14
        ? MARKS_FORGOTTEN
        : MARKS_REPENTANCE.map(base => base + index - 15)
    return [...ten, MOTHER_BASE + index, BEAST_BASE + index]
  }

  function greedCoinsCounterId(index) {
    if (index < 14) {
      return GREED_COINS_CLASSIC + index
    }
    return index === 14 ? GREED_COINS_FORGOTTEN : GREED_COINS_REPENTANCE + index - 15
  }

  /** 0 = 未完成，1 = 普通，2 = 困难（单机与联机取较好者） */
  function markLevel(value) {
    const level = (bits) => (bits === 0 ? 0 : bits === 1 ? 1 : 2)
    return { solo: level(value & 3), online: level((value >> 2) & 3), best: Math.max(level(value & 3), level((value >> 2) & 3)) }
  }

  // ---------------------------------------------------------------------------
  // 报告
  // ---------------------------------------------------------------------------

  function analyze(input) {
    const zh = input.locale === 'zh-CN'
    const t = (zhText, enText) => (zh ? zhText : enText)
    const name = (item) => (zh ? item.zh || item.en : item.en)
    const fmt = (value) => Number(value).toLocaleString(zh ? 'zh-CN' : 'en-US')

    let save
    try {
      save = parseSave(input.file.bytes)
    }
    catch (error) {
      const reason = error instanceof SaveFormatError ? error.message : 'unknown'
      const messages = {
        tooShort: t('文件太短，不是有效的以撒存档。', 'The file is too short to be an Isaac save.'),
        badHeader: t('文件头不是 ISAACNGSAVE，不是以撒的 persistentgamedata 存档。', 'Missing the ISAACNGSAVE header; this is not an Isaac persistentgamedata save.'),
        truncated: t('存档数据不完整（可能被截断）。', 'The save data is incomplete (possibly truncated).'),
        noChunks: t('存档中找不到秘密与事件计数数据块。', 'The save has no secrets / event counter chunks.'),
        unknown: t('解析失败：未知格式。', 'Failed to parse: unknown format.'),
      }
      return {
        title: t('无法解析存档', 'Unable to parse this save'),
        badges: [{ label: t('解析失败', 'Parse failed'), tone: 'danger' }],
        sections: [{ id: 'error', title: t('错误', 'Error'), icon: 'info', blocks: [{ type: 'text', tone: 'danger', text: messages[reason] ?? messages.unknown }] }],
      }
    }

    const data = input.data
    const statics = data['data/static.json']
    const collectibleList = data['data/collectibles.json'] ?? []
    const achievementList = data['data/achievements.json'] ?? []
    const challengeList = data['data/challenges.json'] ?? []
    const entityList = data['data/entities.json'] ?? []
    const steamAchievements = new Map((input.steam?.achievements ?? []).map(item => [item.apiName, item]))
    const counter = (id) => (id < save.counters.length ? save.counters[id] : 0)
    const hasCounter = (id) => id < save.counters.length
    const edition = editionOf(save)

    // --- 秘密（成就） ---
    const wikiAchievements = new Map(achievementList.map(item => [item.id, item]))
    const secretTotal = save.achievements.length - 1
    const secrets = []
    for (let id = 1; id <= secretTotal; id++) {
      const steam = steamAchievements.get(String(id))
      const wiki = wikiAchievements.get(id)
      const unlocked = save.achievements[id] === 1
      secrets.push({
        id,
        label: steam?.name || wiki?.name || `#${id}`,
        image: (unlocked ? steam?.icon : steam?.iconGray || steam?.icon) || wiki?.image || undefined,
        done: unlocked,
        caption: `#${id}`,
        tooltip: steam?.description || wiki?.description || undefined,
      })
    }
    const secretsUnlocked = secrets.filter(item => item.done).length
    const deadGod = save.achievements[statics.deadGodAchievement] === 1

    // --- 道具图鉴 ---
    const items = collectibleList
      .filter(item => item.id < save.collectibles.length)
      .map(item => ({
        id: item.id,
        label: item.name,
        image: item.image || undefined,
        done: save.collectibles[item.id] === 1,
        caption: `#${item.id}`,
        tooltip: item.quality != null ? t(`品质 ${item.quality}`, `Quality ${item.quality}`) : undefined,
        group: item.quality != null ? t(`品质 ${item.quality}`, `Quality ${item.quality}`) : undefined,
      }))
    const itemsSeen = items.filter(item => item.done).length

    // --- 通关标记 ---
    const characters = statics.characters.slice(0, edition.characters)
    const markColumns = statics.marks
      .map((mark, index) => ({ ...mark, index, counterId: markCounterIds(0)[index] }))
      .filter(mark => hasCounter(mark.counterId))
    let marksNormal = 0
    let marksHard = 0
    let marksTotal = 0
    let fullHardCharacters = 0
    const markRows = characters.map((character, index) => {
      const ids = markCounterIds(index)
      const cells = {}
      let hardCount = 0
      for (const mark of markColumns) {
        const id = ids[mark.index]
        if (!hasCounter(id)) {
          continue
        }
        marksTotal++
        const level = markLevel(counter(id))
        if (level.best >= 1) {
          marksNormal++
        }
        if (level.best === 2) {
          marksHard++
          hardCount++
        }
        const difficulty = [t('未完成', 'Not done'), mark.key === 'greed' ? t('贪婪模式', 'Greed') : t('普通', 'Normal'), mark.key === 'greed' ? t('贪婪至极', 'Greedier') : t('困难', 'Hard')][level.best]
        const online = level.online > level.solo ? t('（联机）', ' (online)') : ''
        cells[mark.key] = {
          tone: level.best === 2 ? 'gold' : level.best === 1 ? 'success' : 'muted',
          label: level.best === 2 ? t('困', 'H') : level.best === 1 ? t('普', 'N') : '',
          tooltip: `${name(character)} · ${name(mark)}：${difficulty}${online}`,
        }
      }
      if (markColumns.length && hardCount === markColumns.length) {
        fullHardCharacters++
      }
      return { key: character.key, label: name(character), group: character.tainted ? t('堕化角色', 'Tainted characters') : t('普通角色', 'Characters'), cells }
    })

    // --- Boss / 挑战 ---
    const bossItems = []
    for (let id = 1; id < save.bosses.length; id++) {
      const label = statics.bosses[String(id)]
      if (label) {
        bossItems.push({ id, label, done: save.bosses[id] === 1, caption: `#${id}` })
      }
    }
    const challengeNames = new Map(challengeList.map(item => [item.id, item.name]))
    const challengeItems = []
    for (let id = 1; id < save.challenges.length; id++) {
      challengeItems.push({ id, label: challengeNames.get(id) ?? t(`挑战 #${id}`, `Challenge #${id}`), done: save.challenges[id] === 1, caption: `#${id}` })
    }
    const challengesDone = challengeItems.filter(item => item.done).length

    // --- 统计 ---
    const statBlocks = statics.statGroups.map(group => ({
      type: 'stats',
      title: name(group),
      items: group.items.filter(item => hasCounter(item.id)).map(item => ({ label: name(item), value: fmt(counter(item.id)) })),
    })).filter(block => block.items.length)
    const greedRows = characters
      .map((character, index) => ({ character: name(character), coins: hasCounter(greedCoinsCounterId(index)) ? counter(greedCoinsCounterId(index)) : null }))
      .filter(row => row.coins != null)

    // --- 怪物图鉴 ---
    const entities = new Map(entityList.map(item => [`${item.type}.${item.variant}`, item]))
    const bestiaryRows = []
    if (save.bestiary) {
      const keys = new Set([...save.bestiary.encounters.keys(), ...save.bestiary.kills.keys(), ...save.bestiary.deaths.keys(), ...save.bestiary.hits.keys()])
      for (const key of keys) {
        const entity = entities.get(key) ?? entities.get(`${key.split('.')[0]}.0`)
        bestiaryRows.push({
          image: entity?.image ?? null,
          name: entity ? (entity.variant === Number(key.split('.')[1]) ? entity.name : `${entity.name} (${key})`) : t(`实体 ${key}`, `Entity ${key}`),
          id: key,
          encounters: save.bestiary.encounters.get(key) ?? 0,
          kills: save.bestiary.kills.get(key) ?? 0,
          deaths: save.bestiary.deaths.get(key) ?? 0,
          hits: save.bestiary.hits.get(key) ?? 0,
        })
      }
    }
    const top = (field, limit = 10) => bestiaryRows.filter(row => row[field] > 0).sort((a, b) => b[field] - a[field]).slice(0, limit).map(row => ({ label: row.name, value: row[field] }))
    const sum = field => bestiaryRows.reduce((total, row) => total + row[field], 0)

    // --- 组装 ---
    const badges = [{ label: edition.label, tone: 'info' }]
    if (deadGod) {
      badges.push({ label: 'Dead God', tone: 'gold' })
    }
    if (save.ongoingRun) {
      badges.push({ label: t('有进行中的对局', 'Run in progress'), tone: 'warning' })
    }
    const sections = [
      {
        id: 'overview',
        title: t('概览', 'Overview'),
        icon: 'overview',
        blocks: [
          {
            type: 'stats',
            items: [
              { label: t('秘密', 'Secrets'), value: `${secretsUnlocked} / ${secretTotal}`, icon: 'trophy', tone: deadGod ? 'gold' : 'default' },
              { label: t('道具图鉴', 'Item collection'), value: `${itemsSeen} / ${items.length}`, icon: 'item' },
              { label: t('困难标记', 'Hard marks'), value: `${marksHard} / ${marksTotal}`, icon: 'star' },
              { label: t('挑战', 'Challenges'), value: `${challengesDone} / ${challengeItems.length}`, icon: 'flag' },
              { label: t('死亡次数', 'Deaths'), value: fmt(counter(10)), icon: 'skull' },
              { label: t('击败妈妈', 'Mom kills'), value: fmt(counter(1)), icon: 'boss' },
              { label: t('最佳连胜', 'Best streak'), value: fmt(counter(23)), icon: 'fire' },
              { label: t('伊甸币', 'Eden tokens'), value: fmt(counter(21)), icon: 'coin' },
            ],
          },
          {
            type: 'progress',
            title: t('完成度', 'Completion'),
            items: [
              { label: t('秘密', 'Secrets'), value: secretsUnlocked, max: secretTotal, tone: deadGod ? 'gold' : 'success' },
              { label: t('道具图鉴', 'Item collection'), value: itemsSeen, max: items.length },
              { label: t('通关标记（任意难度）', 'Completion marks (any difficulty)'), value: marksNormal, max: marksTotal },
              { label: t('通关标记（困难）', 'Completion marks (hard)'), value: marksHard, max: marksTotal, tone: 'gold' },
              { label: t('全困难完成的角色', 'Characters with every hard mark'), value: fullHardCharacters, max: characters.length },
              { label: t('挑战', 'Challenges'), value: challengesDone, max: challengeItems.length },
              { label: t('Boss 图鉴', 'Bosses defeated'), value: bossItems.filter(item => item.done).length, max: bossItems.length },
            ],
          },
          {
            type: 'keyValue',
            title: t('存档信息', 'Save info'),
            items: [
              { label: t('版本', 'Edition'), value: edition.label },
              { label: t('文件', 'File'), value: input.file.name },
              { label: t('文件头', 'Header'), value: save.header },
              { label: t('大小', 'Size'), value: `${fmt(input.file.size)} B` },
              { label: t('Dead God', 'Dead God'), value: deadGod ? t('已解锁', 'Unlocked') : t('未解锁', 'Locked') },
            ],
          },
        ],
      },
      {
        id: 'marks',
        title: t('通关标记', 'Completion marks'),
        icon: 'character',
        blocks: [{
          type: 'matrix',
          description: t('每个角色击败各终局 Boss 的记录（悬停查看难度）。', 'Final bosses defeated per character (hover for difficulty).'),
          columns: markColumns.map(mark => ({ key: mark.key, label: name(mark) })),
          rows: markRows,
          legend: [
            { tone: 'gold', label: t('困难 / 贪婪至极', 'Hard / Greedier') },
            { tone: 'success', label: t('普通 / 贪婪', 'Normal / Greed') },
            { tone: 'muted', label: t('未完成', 'Not done') },
          ],
        }],
      },
      {
        id: 'secrets',
        title: t('秘密', 'Secrets'),
        icon: 'trophy',
        blocks: [{
          type: 'grid',
          filter: true,
          size: 'sm',
          description: steamAchievements.size
            ? t('名称与图标来自 Steam 官方成就。', 'Names and icons come from Steam achievements.')
            : t('名称与图标来自 Isaac Wiki（登录 Steam 后显示官方本地化名称）。', 'Names and icons come from the Isaac Wiki (sign in to Steam for official localized names).'),
          items: secrets,
        }],
      },
      {
        id: 'collection',
        title: t('道具图鉴', 'Item collection'),
        icon: 'item',
        blocks: [{ type: 'grid', filter: true, size: 'sm', description: t('已在图鉴中点亮的道具（图片与名称来自 Isaac Wiki）。', 'Items lit up in the collection page (images and names from the Isaac Wiki).'), items }],
      },
      {
        id: 'bosses',
        title: t('Boss 与挑战', 'Bosses & challenges'),
        icon: 'boss',
        blocks: [
          { type: 'grid', title: t('Boss', 'Bosses'), filter: true, size: 'sm', items: bossItems },
          { type: 'grid', title: t('挑战', 'Challenges'), filter: true, size: 'md', items: challengeItems },
        ],
      },
      {
        id: 'stats',
        title: t('游戏统计', 'Game stats'),
        icon: 'chart',
        blocks: [
          ...statBlocks,
          ...(greedRows.length
            ? [{
                type: 'table',
                title: t('贪婪捐款机（按角色）', 'Greed donation machine (by character)'),
                columns: [{ key: 'character', label: t('角色', 'Character') }, { key: 'coins', label: t('硬币', 'Coins'), align: 'right', kind: 'number' }],
                rows: greedRows,
                defaultSort: { key: 'coins', desc: true },
                pageSize: 34,
              }]
            : []),
        ],
      },
    ]
    if (save.bestiary && bestiaryRows.length) {
      sections.push({
        id: 'bestiary',
        title: t('怪物图鉴', 'Bestiary'),
        icon: 'monster',
        blocks: [
          {
            type: 'stats',
            items: [
              { label: t('已记录怪物', 'Monsters recorded'), value: fmt(bestiaryRows.length), icon: 'monster' },
              { label: t('总击杀', 'Total kills'), value: fmt(sum('kills')), icon: 'skull' },
              { label: t('被击杀', 'Killed by monsters'), value: fmt(sum('deaths')), icon: 'heart' },
              { label: t('被命中', 'Hits taken'), value: fmt(sum('hits')), icon: 'bomb' },
            ],
          },
          { type: 'chart', chart: 'bar', title: t('击杀最多', 'Most killed'), items: top('kills') },
          { type: 'chart', chart: 'bar', title: t('最常击杀你的怪物', 'Killed you most'), items: top('deaths') },
          {
            type: 'table',
            title: t('全部怪物', 'All monsters'),
            columns: [
              { key: 'image', label: '', kind: 'image' },
              { key: 'name', label: t('怪物', 'Monster') },
              { key: 'id', label: 'ID' },
              { key: 'encounters', label: t('遭遇', 'Encounters'), align: 'right', kind: 'number' },
              { key: 'kills', label: t('击杀', 'Kills'), align: 'right', kind: 'number' },
              { key: 'deaths', label: t('被其击杀', 'Deaths'), align: 'right', kind: 'number' },
              { key: 'hits', label: t('被其命中', 'Hits'), align: 'right', kind: 'number' },
            ],
            rows: bestiaryRows,
            defaultSort: { key: 'kills', desc: true },
            pageSize: 20,
          },
        ],
      })
    }

    return {
      title: t('以撒的结合：重生 · 存档报告', 'The Binding of Isaac: Rebirth · Save report'),
      subtitle: t(
        `秘密 ${secretsUnlocked}/${secretTotal} · 困难标记 ${marksHard}/${marksTotal} · 道具 ${itemsSeen}/${items.length}`,
        `Secrets ${secretsUnlocked}/${secretTotal} · Hard marks ${marksHard}/${marksTotal} · Items ${itemsSeen}/${items.length}`,
      ),
      badges,
      sections,
    }
  }

  const plugin = { apiVersion: 1, analyze }
  if (typeof SteamStat !== 'undefined') {
    SteamStat.register(plugin)
  }
  // 供插件仓库的 Node 测试与命令行工具使用（沙箱中不存在 module）
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ...plugin, parseSave, markCounterIds, markLevel, editionOf }
  }
})()
