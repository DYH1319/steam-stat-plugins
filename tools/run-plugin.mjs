#!/usr/bin/env node
/**
 * 本地运行插件：node tools/run-plugin.mjs <插件目录> <存档文件> [zh-CN|en-US]
 * 以与 Steam Stat 沙箱相同的输入调用 analyze()，把报告 JSON 打印到标准输出。
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import vm from 'node:vm'

export async function loadPlugin(directory) {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'))
  const code = await readFile(join(directory, manifest.entry), 'utf8')
  let registered = null
  // 与沙箱一致：只提供 SteamStat.register，不提供 require / module / 网络
  const context = vm.createContext({ TextDecoder, SteamStat: { register: (plugin) => { registered = plugin } } })
  vm.runInContext(code, context, { filename: manifest.entry, timeout: 5000 })
  if (!registered || registered.apiVersion !== 1 || typeof registered.analyze !== 'function') {
    throw new Error('plugin did not register an apiVersion 1 analyzer')
  }
  const data = {}
  for (const path of manifest.data ?? []) {
    data[path] = JSON.parse(await readFile(join(directory, path), 'utf8'))
  }
  return { manifest, plugin: registered, data }
}

export async function runPlugin(directory, file, locale = 'zh-CN') {
  const { plugin, data } = await loadPlugin(directory)
  const bytes = new Uint8Array(await readFile(file))
  const info = await stat(file)
  return plugin.analyze({
    apiVersion: 1,
    locale,
    file: { name: basename(file), size: bytes.length, modifiedAt: Math.floor(info.mtimeMs / 1000), bytes, locationId: null },
    data,
    steam: { achievements: null },
    account: null,
  })
}

if (process.argv[1]?.endsWith('run-plugin.mjs')) {
  const [directory, file, locale] = process.argv.slice(2)
  if (!directory || !file) {
    console.error('usage: node tools/run-plugin.mjs <plugin-dir> <save-file> [zh-CN|en-US]')
    process.exit(2)
  }
  runPlugin(resolve(directory), resolve(file), locale).then(report => console.log(JSON.stringify(report, null, 2)))
}
