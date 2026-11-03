import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadPlugin } from '../tools/run-plugin.mjs'

const require = createRequire(import.meta.url)
const root = join(fileURLToPath(import.meta.url), '..', '..', 'plugins', 'isaac-rebirth')
const internals = require(join(root, 'parser.js'))

/** 合成一个最小的 Repentance+ 存档（不提交真实存档，保护隐私） */
function synthSave({ secrets = [], counters = {}, items = [], bestiary = {} } = {}) {
  const parts = []
  const u32 = value => { const b = Buffer.alloc(4); b.writeUInt32LE(value >>> 0); return b }
  const i32 = value => { const b = Buffer.alloc(4); b.writeInt32LE(value); return b }
  parts.push(Buffer.from('ISAACNGSAVE09R  ', 'latin1'), u32(0))
  const chunk = (id, count, size, data) => parts.push(u32(id), u32(size), u32(count), data)
  const bools = (count, on) => { const b = Buffer.alloc(count); for (const i of on) b[i] = 1; return b }
  chunk(1, 642, 642, bools(642, secrets))
  const counterData = Buffer.concat(Array.from({ length: 523 }, (_, i) => i32(counters[i] ?? 0)))
  chunk(2, 523, 523 * 4, counterData)
  chunk(3, 14, 56, Buffer.alloc(56))
  chunk(4, 733, 733 * 4, bools(733, items))
  chunk(5, 7, 28, Buffer.alloc(7))
  chunk(6, 104, 416, bools(104, [1, 6]))
  chunk(7, 46, 184, bools(46, [1, 2, 3]))
  chunk(8, 27, 108, Buffer.alloc(108))
  chunk(9, 2, 8, Buffer.alloc(8))
  chunk(10, 80, 320, Buffer.alloc(80))
  const sections = [4, 2, 3, 1].map((sectionId) => {
    const entries = bestiary[sectionId] ?? []
    const body = Buffer.concat(entries.map(([type, variant, value]) => Buffer.concat([u32((type << 20) | (variant << 8)), u32(value)])))
    return Buffer.concat([u32(sectionId), u32(entries.length * 4), body])
  })
  chunk(11, 4, 0, Buffer.concat(sections))
  parts.push(u32(2), u32(0))
  return new Uint8Array(Buffer.concat(parts))
}

test('parses chunks, marks and the bestiary of a synthetic Repentance+ save', async () => {
  const { plugin, data } = await loadPlugin(root)
  const bytes = synthSave({
    secrets: [1, 2, 637],
    counters: { 1: 5, 10: 42, 27: 2, 41: 1, [423 + 9]: 2 },
    items: [1, 2, 3],
    bestiary: { 2: [[10, 0, 99], [18, 0, 7]], 4: [[10, 0, 3]] },
  })
  // 报告跨 vm 上下文：按 Steam Stat 的结构化克隆语义比较
  const report = JSON.parse(JSON.stringify(plugin.analyze({ apiVersion: 1, locale: 'en-US', file: { name: 'rep+persistentgamedata1.dat', size: bytes.length, modifiedAt: 0, bytes, locationId: null }, data, steam: { achievements: null }, account: null })))
  assert.deepEqual(report.badges.map(b => b.label), ['Repentance+', 'Dead God'])
  const overview = report.sections.find(s => s.id === 'overview').blocks[0].items
  assert.equal(overview.find(i => i.label === 'Secrets').value, '3 / 641')
  assert.equal(overview.find(i => i.label === 'Deaths').value, '42')
  const matrix = report.sections.find(s => s.id === 'marks').blocks[0]
  assert.equal(matrix.rows.length, 34)
  assert.equal(matrix.rows[0].cells.momsHeart.tone, 'gold')
  assert.equal(matrix.rows[0].cells.isaac.tone, 'success')
  assert.equal(matrix.rows[0].cells.satan.tone, 'muted')
  assert.equal(matrix.rows[9].cells.mother.tone, 'gold')
  const table = report.sections.find(s => s.id === 'bestiary').blocks.at(-1)
  const gaper = table.rows.find(r => r.id === '10.0')
  assert.equal(gaper.kills, 99)
  assert.equal(gaper.deaths, 3)
})

test('maps every character to the official event counter ids', () => {
  assert.deepEqual(internals.markCounterIds(0), [27, 41, 55, 69, 83, 97, 116, 130, 144, 173, 423, 457])
  assert.deepEqual(internals.markCounterIds(14), [203, 204, 205, 206, 207, 208, 209, 210, 211, 213, 437, 471])
  assert.deepEqual(internals.markCounterIds(15), [214, 233, 252, 271, 290, 309, 328, 347, 366, 404, 438, 472])
  assert.deepEqual(internals.markCounterIds(33), [232, 251, 270, 289, 308, 327, 346, 365, 384, 422, 456, 490])
  assert.deepEqual(internals.markLevel(0b0110), { solo: 2, online: 1, best: 2 })
  assert.deepEqual(internals.markLevel(0b0100), { solo: 0, online: 1, best: 1 })
})

test('reports a readable error for non-Isaac files', async () => {
  const { plugin, data } = await loadPlugin(root)
  const bytes = new Uint8Array(64)
  const report = plugin.analyze({ apiVersion: 1, locale: 'zh-CN', file: { name: 'x.dat', size: 64, modifiedAt: 0, bytes, locationId: null }, data, steam: { achievements: null }, account: null })
  assert.equal(report.sections[0].id, 'error')
})

test('validates against a real save when ISAAC_SAVE_PATH is set', { skip: !process.env.ISAAC_SAVE_PATH }, async () => {
  const { readFile } = await import('node:fs/promises')
  const save = internals.parseSave(new Uint8Array(await readFile(process.env.ISAAC_SAVE_PATH)))
  assert.ok(save.achievements.length >= 638)
  assert.ok(save.bestiary)
})
