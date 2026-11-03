/**
 * Steam Stat 存档分析插件契约（apiVersion 1）。
 *
 * 插件是一个不含 import 的脚本（parser.js），运行在 Steam Stat 渲染层的沙箱 iframe 中：
 * - 独立 origin，没有 window.electron、Node、存储与 Cookie；
 * - CSP default-src 'none'：不能联网、不能加载外部脚本 / 图片；
 * - 单次分析有超时（默认 20 秒）。
 *
 * 插件通过全局 `SteamStat.register()` 注册，Steam Stat 只读读取原始存档后调用 `analyze()`，
 * 插件返回声明式报告（SaveReport），由应用统一渲染（主题、暗色、主播打码自动适配）。
 */

export type Locale = 'zh-CN' | 'en-US'

export interface SaveFileInput {
  /** 文件名（不含目录） */
  name: string
  size: number
  /** 修改时间（Unix 秒） */
  modifiedAt: number
  /** 原始存档字节（只读副本） */
  bytes: Uint8Array
  /** 命中的 manifest locations[].id；用户手动选择的文件为 null */
  locationId: string | null
}

export interface SteamAchievementInput {
  /** Steam 成就 API 名（以撒为秘密 ID，如 "1"） */
  apiName: string
  name: string
  description: string
  icon: string | null
  iconGray: string | null
  unlocked: boolean
  unlockTime: number | null
  globalPercent: number | null
}

export interface AnalyzeInput {
  apiVersion: 1
  locale: Locale
  file: SaveFileInput
  /** manifest.data 中声明的 JSON 文件，键为相对路径（如 "data/collectibles.json"） */
  data: Record<string, unknown>
  /** manifest.steamAchievements 为 true 且已登录时提供（名称为当前界面语言的 Steam 官方文本） */
  steam: { achievements: SteamAchievementInput[] | null }
  /** 存档所属账号（由 steamUserdata 定位得到时提供） */
  account: { steamId: string } | null
}

export type Tone = 'default' | 'success' | 'warning' | 'danger' | 'info' | 'muted' | 'gold'

/** 固定图标集（应用内置，插件不能使用任意图标名） */
export type ReportIcon =
  | 'overview' | 'trophy' | 'star' | 'skull' | 'heart' | 'item' | 'character' | 'boss' | 'monster'
  | 'chart' | 'clock' | 'calendar' | 'coin' | 'key' | 'bomb' | 'dice' | 'flag' | 'list' | 'grid'
  | 'shop' | 'fire' | 'map' | 'book' | 'gift' | 'info'

export interface StatItem { label: string, value: string | number, hint?: string, icon?: ReportIcon, tone?: Tone }
export interface ProgressItem { label: string, value: number, max: number, hint?: string, tone?: Tone }
export interface MatrixCell { tone: Tone, label?: string, tooltip?: string }
export interface MatrixColumn { key: string, label: string, image?: string }
export interface MatrixRow { key: string, label: string, image?: string, group?: string, cells: Record<string, MatrixCell> }
export interface GridItem { id: string | number, label: string, image?: string, done: boolean, tone?: Tone, caption?: string, tooltip?: string, group?: string }
export interface TableColumn { key: string, label: string, align?: 'left' | 'right', kind?: 'text' | 'number' | 'image' }

export type ReportBlock =
  | { type: 'stats', title?: string, items: StatItem[] }
  | { type: 'progress', title?: string, items: ProgressItem[] }
  | { type: 'matrix', title?: string, description?: string, columns: MatrixColumn[], rows: MatrixRow[], legend?: { tone: Tone, label: string }[] }
  | { type: 'grid', title?: string, description?: string, items: GridItem[], filter?: boolean, size?: 'sm' | 'md' | 'lg' }
  | { type: 'table', title?: string, columns: TableColumn[], rows: Record<string, string | number | null>[], pageSize?: number, defaultSort?: { key: string, desc?: boolean } }
  | { type: 'chart', title?: string, chart: 'bar' | 'pie', items: { label: string, value: number }[], unit?: string }
  | { type: 'list', title?: string, items: { title: string, subtitle?: string, image?: string, value?: string | number, tone?: Tone }[] }
  | { type: 'keyValue', title?: string, items: { label: string, value: string | number }[] }
  | { type: 'text', title?: string, text: string, tone?: Tone }

export interface ReportSection { id: string, title: string, icon?: ReportIcon, blocks: ReportBlock[] }

export interface SaveReport {
  title?: string
  subtitle?: string
  badges?: { label: string, tone?: Tone }[]
  sections: ReportSection[]
}

export interface SaveAnalysisPlugin {
  apiVersion: 1
  analyze: (input: AnalyzeInput) => SaveReport | Promise<SaveReport>
}

declare global {
  const SteamStat: { register: (plugin: SaveAnalysisPlugin) => void }
}
