# Changelog

## [1.0.2] - 2027-01-01

### Added
- **DSH `0.4.x` 适配与双语元数据**：新增 `locale/zh.json`、`locale/en.json`（含 `meta.title`、`meta.description` 与分语言 `meta.detail`）及顶层 `icon` 声明，适配 DSH `0.4` 插件管理器与详情页展示；发布包保持轻量不打包 README 截图。
- **远程执行主机与取消信号支持**：9 个工具统一声明 `host: 'independent'`（支持 DSH `0.4` SSH 远程执行主机模式），7 个联网工具与 `probeProviders` 透传 `exec?.signal` 以即时响应宿主取消/超时。
- **兼容与取消回归测试**：新增 `test/plugin-compat.test.js`，覆盖 `host` 声明、清单/locale 元数据、semver 区间与取消信号（含 `weather_reminder` 取消时不误标已发）。

### Changed
- `engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh-tools"]` 兼容范围扩展至 `0.1.2-rc.1` ～ `0.4.x`（上界 `<0.5.0-0`），并补充 `peerDependenciesMeta["@deepseek-ai/dsh-tools"].optional: true` 消除隔离 profile 安装时的缺失 peer 告警。
- 升级 `scripts/smoke-dsh.mjs` 补齐 DSH `0.4` 专属校验（零 peer 告警、`evaluatePluginCompatibility` 兼容预检、`readPluginMeta`、`readPackageDocument`、PTC `jsonSchemaToTs` 投影与取消信号实测）。
- 同步 `README.md`、`README.en.md` 兼容范围说明及 `lib/metno.js` UA 版本至 `1.0.2`。

## [1.0.1] - 2026-12-26

### Added
- **渐进式主动关心引导**：`weather_profile(action="get" / "set")` 返回结果新增「待了解」精简清单（基于已合并外部印象后的视图，仅列出尚未了解的偏好，核心偏好齐备后自动隐藏；出差期间按常住城市判断且不诱导覆写家里坐标），并在 `weather_profile` / `weather_care` / `care_brief` 工具描述中指导 AI 结合天气顺口轻问 1～2 项、切忌一次盘问。
- **精确坐标主动引导**：在 `weather_profile`、`weather_care`、`weather` 的工具描述及未设城市报错提示中，补充引导 AI 在遇具体区/县/镇或定位不准时，主动教用户从地图 App 复制经纬度并通过 `patch.location` 保存。

### Changed
- 双语 `README.md` / `README.en.md` 将「主动渐进了解」与「发地图坐标精准定位」提至「快速开始」显眼位置，并同步 `lib/metno.js` UA 与版本号至 `1.0.1`。

## [1.0.0] - 2026-12-26

### Added
- **DSH `0.3.x` 宽版本适配**：`engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh-tools"]` 扩展至 `0.1.2-rc.1` ～ `0.3.x`（`<0.4.0`），补齐 `dsh.kind`、`dsh.capabilities` 与 `publishConfig`。
- **真实 DSH 隔离冒烟脚本**：新增零依赖 `scripts/smoke-dsh.mjs`，在一次性隔离 `$DSH_HOME` 中实测 `npm pack` 白名单、`dsh plugin add`、`--dump-config`、9 工具注册与离线工具调用（已在 DSH `0.3.0-rc.4` 通过 12 项检查）。
- **并发请求去重**：`lib/providers.js` 为 `fetchWeather` 增加进程内 in-flight 去重 Map（按规范化查询、provider 函数版本与超时预算建键，结束即清理，零常驻内存增长），并返回深克隆结果防止并发调用方或 MET Norway 缓存被互相篡改。
- **专项回归测试**：新增 `test/dedupe.test.js`、`test/lazy.test.js`、`test/upgrade.test.js`，覆盖并发去重、深层克隆隔离、启动模块图懒加载、profile 复用与 0.8/0.9 旧状态文件平滑读写升级。

### Changed
- **面向 Bot 服务器的轻量化优化**：
  - `lib/tools/card.js` 与 `lib/providers.js` 改为按需动态 `import()` 重型卡片/周报/用量模块与非活跃天气源，启动期少加载约 86.6 KB 源码模块；
  - `lib/tools/shared.js` 新增 `resolvePlaceWithProfile`，消除 `weather_care` / `care_brief` / `weather_card` / `weather_reminder` 单次执行中的重复读盘；`weather_source status` 复用已读配置；
  - `lib/providers.js` 所有超时与重试 timer 补齐 `unref()`。
- **关怀话术与展示升级（整合原 0.9.3 未提交改动）**：
  - 重构 `lib/engine/voice.js` 分段排版（开场 / 今晚 / 明天 / 提醒 / 收尾）与口语化动态收尾；
  - 升级 `lib/metno.js` User-Agent 版本号至 `1.0.0`；
  - 同步升级中英文 `README.md` / `README.en.md` 至 `v1.0.0`，按新排版重绘 `assets/screenshot-compare.png`，并校准自定义模块目录边界与隐私域名说明（补列 `api.open-meteo.com`）。

### Fixed
- 修复 `test/reminders.test.js` 硬编码 `2026-12-25` 跨日过期导致单测失败的问题，改为动态未来日期。
- 修复红色预警被 `alertTopicsForCare` 抑制后，`closingOf` 误判好天气并输出「顺路晒晒太阳」的矛盾话术。
- 修复「局部有雨 / 可能有雷雨」在低概率下被渲染为确定「有雨」的问题。
- 修复无明日降温数据时的单日低温晚间收尾误说「明天变凉」的问题。
- 加固 `lib/profile.js` 跨版本未知字段保留逻辑：显式屏蔽 `__proto__` / `constructor` / `prototype`，修复 `clear` 单边清除经纬度时留下孤立半坐标及抹除 `updatedAt` 的问题。
