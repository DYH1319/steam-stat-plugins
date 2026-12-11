(() => {
  'use strict'

  const fieldsOfInterest = new Set([
    'name', 'farmName', 'yearForSaveGame', 'seasonForSaveGame', 'dayOfMonthForSaveGame',
    'money', 'millisecondsPlayed', 'farmingLevel', 'fishingLevel', 'foragingLevel', 'miningLevel', 'combatLevel',
  ])
  const namedEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

  function decodeText(text) {
    return text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (entity) => {
      const key = entity.slice(1, -1)
      if (!key.startsWith('#')) return namedEntities[key] ?? entity
      const hex = key.startsWith('#x')
      const code = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10)
      return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : entity
    })
  }

  // SaveGameInfo 是 Farmer 的 XML 摘要。只读根节点的标量字段，跳过装备等嵌套资料。
  function readFields(xml) {
    const tokens = /<!--[^]*?-->|<\?[^]*?\?>|<!\[CDATA\[([^]*?)\]\]>|<(\/?)([\w:.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g
    const fields = new Map()
    const stack = []
    let rootSeen = false
    let currentText
    for (const token of xml.matchAll(tokens)) {
      const [raw, cdata, closing, name, attributes, text] = token
      if (raw.startsWith('<!--') || raw.startsWith('<?')) continue
      if (text != null || cdata != null) {
        if (stack.length === 0 && raw.trim()) return null
        if (stack.length === 2 && currentText != null) currentText += cdata ?? decodeText(text)
        continue
      }
      if (!name) return null
      if (closing) {
        if (stack.pop() !== name || attributes.trim()) return null
        if (stack.length === 1 && currentText != null && currentText.trim()) fields.set(name, currentText.trim())
        continue
      }
      if (stack.length === 0) {
        if (rootSeen || name !== 'Farmer') return null
        rootSeen = true
      }
      else if (stack.length === 1) {
        currentText = fieldsOfInterest.has(name) ? '' : undefined
      }
      else {
        currentText = undefined
      }
      if (!attributes.trimEnd().endsWith('/')) stack.push(name)
    }
    return rootSeen && stack.length === 0 && fields.size ? fields : null
  }

  function integer(fields, key) {
    const raw = fields.get(key)
    if (!/^\d+$/.test(raw ?? '')) return null
    const value = Number(raw)
    return Number.isSafeInteger(value) ? value : null
  }

  function analyze({ locale, file }) {
    const zh = locale === 'zh-CN'
    const title = zh ? '农场档案' : 'Farm profile'
    const fields = readFields(new TextDecoder().decode(file.bytes))
    if (!fields) {
      return { title, sections: [{
        id: 'overview', title: zh ? '概览' : 'Overview', icon: 'overview', blocks: [{
          type: 'text', tone: 'warning', text: zh ? '无法读取此文件。请选择农场存档文件夹里的 SaveGameInfo。' : 'This file could not be read. Choose SaveGameInfo from a farm save folder.',
        }],
      }] }
    }

    const seasons = zh ? ['春季', '夏季', '秋季', '冬季'] : ['Spring', 'Summer', 'Fall', 'Winter']
    const seasonRaw = fields.get('seasonForSaveGame')
    const seasonIndex = /^[0-3]$/.test(seasonRaw ?? '') ? Number(seasonRaw) : ['spring', 'summer', 'fall', 'winter'].indexOf(seasonRaw?.toLowerCase())
    const season = seasons[seasonIndex]
    const day = integer(fields, 'dayOfMonthForSaveGame')
    const year = integer(fields, 'yearForSaveGame')
    const money = integer(fields, 'money')
    const elapsed = integer(fields, 'millisecondsPlayed')
    const format = new Intl.NumberFormat(zh ? 'zh-CN' : 'en-US')
    const items = []
    if (year > 0 && day > 0 && day <= 28 && season) {
      items.push({ label: zh ? '游戏内日期' : 'In-game date', value: zh ? `第 ${year} 年 · ${season} ${day} 日` : `Year ${year} · ${season} ${day}`, icon: 'calendar' })
    }
    if (money != null) items.push({ label: zh ? '持有资金' : 'Wallet', value: `${format.format(money)} G`, icon: 'coin', tone: 'gold' })
    if (elapsed != null) {
      const minutes = Math.floor(elapsed / 60000)
      const hours = format.format(Math.floor(minutes / 60))
      items.push({ label: zh ? '存档时长' : 'Save playtime', value: zh ? `${hours} 小时 ${minutes % 60} 分` : `${hours} hr ${minutes % 60} min`, icon: 'clock' })
    }

    const skills = [
      ['farmingLevel', '耕种', 'Farming'], ['fishingLevel', '钓鱼', 'Fishing'],
      ['foragingLevel', '采集', 'Foraging'], ['miningLevel', '采矿', 'Mining'], ['combatLevel', '战斗', 'Combat'],
    ].flatMap(([key, cn, en]) => {
      const value = integer(fields, key)
      return value == null ? [] : [{ label: zh ? cn : en, value, max: Math.max(10, value) }]
    })
    const details = [[zh ? '农场' : 'Farm', fields.get('farmName')], [zh ? '角色' : 'Farmer', fields.get('name')]]
      .flatMap(([label, value]) => value ? [{ label, value }] : [])
    const blocks = []
    if (items.length) blocks.push({ type: 'stats', items })
    if (details.length) blocks.push({ type: 'keyValue', items: details })
    if (skills.length) blocks.push({ type: 'progress', title: zh ? '技能' : 'Skills', items: skills })
    return { title, sections: [{ id: 'overview', title: zh ? '概览' : 'Overview', icon: 'overview', blocks }] }
  }

  SteamStat.register({ apiVersion: 1, analyze })
})()
