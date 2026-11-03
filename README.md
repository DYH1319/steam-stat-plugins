# Steam Stat 存档分析插件

[Steam Stat](https://github.com/DYH1319/steam-stat) 的存档分析插件仓库。每个插件负责一个游戏：声明存档在哪里、怎么识别，并把原始存档解析成一份**针对这个游戏**的详细报告（例如以撒的结合中每个角色的通关标记、怪物图鉴里击杀最多的怪物）。

Steam Stat 会在应用内列出本仓库的插件，用户可以一键安装和更新（优先 GitHub Raw，国内网络优化时优先 jsDelivr）。

## 目录结构

```
plugins/<插件 id>/
  manifest.json      插件清单（id、版本、存档位置、识别规则、数据文件…）
  parser.js          解析脚本（单文件，无 import）
  data/*.json        名称 / 图片等数据（可选，单个文件 ≤ 900 KB）
  README.md
types/steam-stat-plugin.d.ts   插件契约与报告结构（TypeScript 类型）
schema/manifest.schema.json    清单的 JSON Schema
tools/                         本地运行、生成 index.json、数据构建脚本
index.json                     由 tools/build-index.mjs 生成，客户端据此安装与校验
```

## 运行模型

1. **Host（Steam Stat 后端）** 按 `manifest.locations` 在本机定位原始存档，**只读**读取（共享只读打开，绝不写回）。用户也可以手动选择文件，Host 按 `detect`（文件名通配 + 文件头）匹配插件。
2. **渲染层** 把存档字节、`manifest.data` 中的 JSON 和（可选的）Steam 官方成就文本交给插件。
3. **插件** 在沙箱 iframe 中运行：
   - `sandbox="allow-scripts"`（独立 origin），没有 `window.electron`、Node、存储与 Cookie；
   - CSP `default-src 'none'`：不能联网、不能加载外部脚本或图片；
   - 单次分析有超时（20 秒）。
4. 插件返回**声明式报告**（`SaveReport`），由应用统一渲染，主题、暗色模式、主播打码自动适配。报告中的图片只允许 `https`，且主机必须在 `manifest.imageHosts` 中（Steam CDN 默认允许）。

## 编写插件

`parser.js` 通过全局 `SteamStat.register()` 注册：

```js
(function () {
  SteamStat.register({
    apiVersion: 1,
    analyze(input) {
      const { bytes, name } = input.file      // Uint8Array：原始存档的只读副本
      const zh = input.locale === 'zh-CN'
      return {
        title: zh ? '存档报告' : 'Save report',
        badges: [{ label: 'v1.0', tone: 'info' }],
        sections: [{
          id: 'overview',
          title: zh ? '概览' : 'Overview',
          icon: 'overview',
          blocks: [
            { type: 'stats', items: [{ label: zh ? '文件大小' : 'Size', value: bytes.length, icon: 'info' }] },
          ],
        }],
      }
    },
  })
})()
```

可用的报告块（完整类型见 `types/steam-stat-plugin.d.ts`）：

| 块 | 用途 |
|---|---|
| `stats` | 统计卡片（标签 + 数值） |
| `progress` | 完成度进度条 |
| `matrix` | 行 × 列的状态矩阵（如角色 × 通关标记） |
| `grid` | 收集网格（带图片、已完成 / 未完成筛选与搜索） |
| `table` | 可排序、分页、搜索的表格（列可为文本 / 数字 / 图片） |
| `chart` | 柱状图 / 饼图 |
| `list` / `keyValue` / `text` | 列表、键值对、提示文本 |

图标只能使用固定集合（`overview`、`trophy`、`star`、`skull`、`item`、`character`、`boss`、`monster`、`chart`…），语气色为 `default`、`success`、`warning`、`danger`、`info`、`muted`、`gold`。

报告文本由插件按 `input.locale`（`zh-CN` / `en-US`）自行生成；用户切换界面语言后会重新分析。

### 存档位置

`locations[].root` 可选：`steamUserdata`（逐个遍历 `userdata/<accountId>`，报告会带上对应账号）、`documents`、`appData`、`localAppData`、`localLow`、`savedGames`、`gameInstall`（`appIds` 的安装目录）、`home`、`xdgData`、`xdgConfig`。`path` 为相对路径，`files` 为文件名通配（只支持 `*` 和 `?`，不递归）。

## 本地开发

```bash
# 直接在命令行跑插件（与沙箱相同的输入），输出报告 JSON
node tools/run-plugin.mjs plugins/isaac-rebirth "<存档路径>" zh-CN

# 测试（不提交真实存档；设置 ISAAC_SAVE_PATH 可额外用真实存档验证）
npm test
```

在 Steam Stat 中调试：设置环境变量 `STEAM_STAT_PLUGINS_DIR` 指向本仓库的 `plugins` 目录，应用会直接加载这里的插件（标记为「开发」），改完代码在「存档分析 → 插件」点「重新加载」即可。

测试安装流程：设置 `STEAM_STAT_PLUGIN_REPOSITORY` 指向本仓库根目录（或任意镜像 URL），应用会从这里读取 `index.json`。

## 发布

1. 修改插件并提升 `manifest.json` 的 `version`（语义化版本）。
2. `npm test`
3. `npm run build:index` 重新生成 `index.json`（包含每个文件的 SHA-256，客户端逐个校验）。
4. 提交并推送到 `main`。

## 许可

- 代码：MIT（见 `LICENSE`）。
- 各插件 `data/` 中来自第三方的数据按其原始许可分发，见 `NOTICE.md`。
