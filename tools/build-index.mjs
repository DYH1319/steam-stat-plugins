#!/usr/bin/env node
/**
 * 生成仓库根目录的 index.json：Steam Stat 从 jsDelivr / GitHub Raw 读取它来列出、安装和更新插件。
 * 每个文件都带 SHA-256，客户端下载后逐个校验。
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const PLUGINS = join(ROOT, 'plugins')

const schema = JSON.parse(await readFile(join(ROOT, 'schema/manifest.schema.json'), 'utf8'))
const validator = new Ajv2020({ allErrors: true, strict: false })
validator.addFormat('uri', value => URL.canParse(value))
const validateManifest = validator.compile(schema)
const fileLimit = 900 * 1024

async function walk(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...await walk(path))
    }
    else if (entry.isFile()) {
      files.push(path)
    }
    else {
      throw new Error(`unsupported plugin file: ${relative(PLUGINS, path)}`)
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
  if (!validateManifest(manifest)) {
    throw new Error(`invalid manifest for ${entry.name}: ${validator.errorsText(validateManifest.errors)}`)
  }
  if (manifest.id !== entry.name) {
    throw new Error(`plugin folder ${entry.name} must match manifest id ${manifest.id}`)
  }
  const files = []
  for (const file of (await walk(directory)).sort()) {
    const content = await readFile(file)
    const size = (await stat(file)).size
    if (size > fileLimit) {
      throw new Error(`plugin file exceeds the desktop limit: ${relative(PLUGINS, file)}`)
    }
    files.push({ path: relative(directory, file).split(sep).join('/'), size, sha256: createHash('sha256').update(content).digest('hex') })
  }
  const publishedFiles = new Set(files.map(file => file.path))
  for (const path of [manifest.entry, ...(manifest.data ?? [])]) {
    if (!publishedFiles.has(path)) {
      throw new Error(`${manifest.id} declares a missing file: ${path}`)
    }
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
const indexPath = join(ROOT, 'index.json')
const index = `${JSON.stringify({ schemaVersion: 1, plugins }, null, 2)}\n`
if (process.argv.includes('--check')) {
  if (await readFile(indexPath, 'utf8') !== index) {
    throw new Error('index.json is stale. Run pnpm build:index and commit the result.')
  }
}
else {
  await writeFile(indexPath, index)
}
console.log(`index.json: ${plugins.length} plugins`)
