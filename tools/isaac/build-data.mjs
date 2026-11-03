#!/usr/bin/env node
/**
 * 从 The Binding of Isaac: Rebirth Wiki（Fandom，内容以 CC BY-SA 3.0 授权）的 Cargo 数据表
 * 生成以撒插件的名称 / 图片数据：道具、成就、挑战、怪物图鉴实体。
 *
 *   node tools/isaac/build-data.mjs
 *
 * 只在开发时运行；插件运行时不联网（沙箱禁止网络），只读取生成好的 data/*.json。
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const API = 'https://bindingofisaacrebirth.fandom.com/api.php'
const UA = 'SteamStatPluginDataBuilder/1.0 (https://github.com/DYH1319/steam-stat-plugins)'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugins', 'isaac-rebirth', 'data')

const CACHE = join(dirname(fileURLToPath(import.meta.url)), '.cache')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 带磁盘缓存与限流退避的 API 调用（Fandom 会返回 200 + ratelimited 错误） */
async function api(params) {
  const url = `${API}?${new URLSearchParams({ format: 'json', ...params })}`
  const file = join(CACHE, `${createHash('sha1').update(url).digest('hex')}.json`)
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  }
  catch {
    // 未缓存
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await fetch(url, { headers: { 'User-Agent': UA } })
    const body = response.ok ? await response.json() : null
    if (body && !body.error) {
      await mkdir(CACHE, { recursive: true })
      await writeFile(file, JSON.stringify(body))
      await sleep(1200)
      return body
    }
    const wait = 20_000 * (attempt + 1)
    console.warn(`  ${body?.error?.code ?? response.status}, retrying in ${wait / 1000}s`)
    await sleep(wait)
  }
  throw new Error(`Request failed: ${url}`)
}

async function cargo(table, fields, where) {
  const rows = []
  for (let offset = 0; ; offset += 500) {
    const result = await api({ action: 'cargoquery', tables: table, fields, limit: '500', offset: String(offset), ...(where ? { where } : {}) })
    const page = (result.cargoquery ?? []).map(item => item.title)
    rows.push(...page)
    if (page.length < 500) {
      return rows
    }
    await sleep(300)
  }
}

/**
 * Cargo 字段按 DLC 分版本存储：`15►值▼7►旧值`，图片还带 `◆尺寸` 后缀。取第一个（最新版本）。
 */
function latest(value) {
  if (!value) {
    return ''
  }
  const first = String(value).split('▼')[0]
  return first.replace(/^\s*\d+►\s*/, '').replace(/◆.*$/, '').trim()
}

/** 批量把文件名解析为图片 URL（每批 50 个） */
async function imageUrls(fileNames) {
  const unique = [...new Set(fileNames.filter(Boolean))]
  const urls = new Map()
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50)
    const result = await api({ action: 'query', prop: 'imageinfo', iiprop: 'url', titles: batch.map(name => `File:${name}`).join('|') })
    const normalized = new Map((result.query?.normalized ?? []).map(item => [item.to, item.from]))
    for (const page of Object.values(result.query?.pages ?? {})) {
      const url = page.imageinfo?.[0]?.url
      if (!url) {
        continue
      }
      const from = normalized.get(page.title) ?? page.title
      urls.set(from.replace(/^File:/, ''), url)
      urls.set(page.title.replace(/^File:/, ''), url)
    }
    process.stdout.write(`  images ${Math.min(i + 50, unique.length)}/${unique.length}\r`)
    await sleep(250)
  }
  process.stdout.write('\n')
  return urls
}

function lookup(urls, file) {
  if (!file) {
    return undefined
  }
  const normalized = file.charAt(0).toUpperCase() + file.slice(1)
  return urls.get(file) ?? urls.get(normalized) ?? urls.get(normalized.replace(/_/g, ' '))
}

async function main() {
  console.log('collectibles…')
  const collectibleRows = await cargo('collectible', 'id,name,image,quality,dlc')
  const collectibles = collectibleRows
    .map(row => ({ id: Number(row.id), name: latest(row.name), quality: row.quality === '' ? null : Number(latest(row.quality)), image: latest(row.image) }))
    .filter(item => Number.isInteger(item.id) && item.id > 0 && item.name)
  const collectibleById = new Map()
  for (const item of collectibles) {
    if (!collectibleById.has(item.id)) {
      collectibleById.set(item.id, item)
    }
  }

  console.log('achievements…')
  const achievementRows = await cargo('achievements', 'id,name,description,image')
  const achievementById = new Map()
  for (const row of achievementRows) {
    const id = Number(row.id)
    if (Number.isInteger(id) && id > 0 && !achievementById.has(id)) {
      achievementById.set(id, { id, name: latest(row.name), description: latest(row.description), image: latest(row.image) })
    }
  }

  console.log('challenges…')
  const challengeRows = await cargo('challenge', 'number,name')
  const challenges = [...new Map(challengeRows
    .map(row => ({ id: Number(row.number), name: latest(row.name) }))
    .filter(item => Number.isInteger(item.id) && item.id > 0 && item.name)
    .map(item => [item.id, item])).values()].sort((a, b) => a.id - b.id)

  console.log('entities…')
  const entityRows = await cargo('entity', 'id,variant,name,image,is_boss,is_mini_boss')
  const entityByKey = new Map()
  for (const row of entityRows) {
    const type = Number(row.id)
    const variant = row.variant === '' ? 0 : Number(row.variant)
    if (!Number.isInteger(type) || !Number.isInteger(variant)) {
      continue
    }
    const key = `${type}.${variant}`
    if (!entityByKey.has(key)) {
      entityByKey.set(key, { type, variant, name: latest(row.name), image: latest(row.image), boss: row.is_boss === '1' || row.is_mini_boss === '1' })
    }
  }

  console.log('resolving image URLs…')
  const urls = await imageUrls([
    ...[...collectibleById.values()].map(item => item.image),
    ...[...achievementById.values()].map(item => item.image),
    ...[...entityByKey.values()].map(item => item.image),
  ])

  const write = (name, value) => writeFile(join(OUT, name), `${JSON.stringify(value)}\n`)
  await write('collectibles.json', [...collectibleById.values()].sort((a, b) => a.id - b.id)
    .map(item => ({ id: item.id, name: item.name, quality: item.quality, image: lookup(urls, item.image) ?? null })))
  await write('achievements.json', [...achievementById.values()].sort((a, b) => a.id - b.id)
    .map(item => ({ id: item.id, name: item.name, description: item.description, image: lookup(urls, item.image) ?? null })))
  await write('challenges.json', challenges)
  await write('entities.json', [...entityByKey.values()].sort((a, b) => a.type - b.type || a.variant - b.variant)
    .map(item => ({ type: item.type, variant: item.variant, name: item.name, boss: item.boss, image: lookup(urls, item.image) ?? null })))
  console.log(`done: ${collectibleById.size} collectibles, ${achievementById.size} achievements, ${challenges.length} challenges, ${entityByKey.size} entities`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
