# 第三方数据

## isaac-rebirth

`plugins/isaac-rebirth/data/collectibles.json`、`achievements.json`、`challenges.json`、`entities.json`
中的名称、描述与图片地址来自 [The Binding of Isaac: Rebirth Wiki](https://bindingofisaacrebirth.fandom.com/)（Fandom）
的 Cargo 数据表，原内容以 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 授权，
本仓库中的这些数据文件同样以 CC BY-SA 3.0 分发。图片不随插件分发，只保存指向 Wiki 的地址。
可用 `npm run build:isaac-data` 重新生成。

存档格式与事件计数编号参考了社区的公开研究（Afterbirth+ 存档编辑器、REPENTOGON 的 SaveFile.h 与 EventCounter 枚举），
解析代码为本仓库独立实现。游戏名称、角色与 Boss 名称归 Edmund McMillen / Nicalis 所有。
