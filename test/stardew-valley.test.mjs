import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { loadPlugin, runPlugin } from '../tools/run-plugin.mjs'

const directory = resolve(import.meta.dirname, '../plugins/stardew-valley')
const fixture = resolve(import.meta.dirname, 'fixtures/stardew-valley/SaveGameInfo')

test('renders localized farm stats and skills from a fixed save', async () => {
  const en = await runPlugin(directory, fixture, 'en-US')
  const zh = await runPlugin(directory, fixture, 'zh-CN')
  const [stats, details, skills] = en.sections[0].blocks
  assert.equal(en.title, 'Farm profile')
  assert.equal(zh.title, '农场档案')
  assert.equal(stats.items.find(item => item.label === 'In-game date').value, 'Year 2 · Summer 14')
  assert.equal(stats.items.find(item => item.label === 'Wallet').value, '12,345 G')
  assert.equal(details.items.find(item => item.label === 'Farmer').value, 'Robin & Lin')
  assert.equal(details.items.find(item => item.label === 'Farm').value, '春山')
  assert.equal(skills.items.length, 5)
  assert.equal(skills.items.find(item => item.label === 'Foraging').value, 0)
})

test('reports malformed or unsupported files without inventing values', async () => {
  const { plugin } = await loadPlugin(directory)
  for (const value of ['<SaveGame><name>Other</name></SaveGame>', '<Farmer><name>Truncated', '<!DOCTYPE Farmer><Farmer><name>Ignore</name></Farmer>']) {
    const report = plugin.analyze({ locale: 'en-US', file: { bytes: new TextEncoder().encode(value) } })
    assert.equal(report.sections[0].blocks[0].type, 'text')
    assert.equal(report.sections[0].blocks[0].tone, 'warning')
  }
})
