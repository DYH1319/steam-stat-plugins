#!/usr/bin/env node
/**
 * 生成仓库根目录的 index.json：Steam Stat 从 jsDelivr / GitHub Raw 读取它来列出、安装和更新插件。
 * 每个文件都带 SHA-256，客户端下载后逐个校验。
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const PLUGINS = join(ROOT, 'plugins')

async function walk(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...await walk(path))
    }
    else {
      files.push(path)
    }
  }
  return files
}

const plugins = []
for (const entry of await readdir(PLUGINS, { withFileTypes: true })) {
  if (!entry.isDirectory()) {
    continue
  }
  const directory = join(PLUGINS, entry.name)
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'))
  if (manifest.id !== entry.name) {
    throw new Error(`plugin folder ${entry.name} must match manifest id ${manifest.id}`)
  }
  const files = []
  for (const file of (await walk(directory)).sort()) {
    const content = await readFile(file)
    files.push({ path: relative(directory, file).split(sep).join('/'), size: (await stat(file)).size, sha256: createHash('sha256').update(content).digest('hex') })
  }
  plugins.push({
    id: manifest.id,
    version: manifest.version,
    apiVersion: manifest.apiVersion,
    name: manifest.name,
    description: manifest.description,
    author: manifest.author,
    appIds: manifest.appIds,
    path: `plugins/${entry.name}`,
    files,
  })
}
plugins.sort((a, b) => a.id.localeCompare(b.id))
await writeFile(join(ROOT, 'index.json'), `${JSON.stringify({ schemaVersion: 1, plugins }, null, 2)}\n`)
console.log(`index.json: ${plugins.length} plugins`)
