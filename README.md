<p align="center">
  <img src="assets/icon-180.png" width="112" height="112" alt="小鲸鱼关心图标">
</p>

<h1 align="center">小鲸鱼关心</h1>

<p align="center"><strong>不只报天气，也记得你怕冷、骑车，以及今天该带伞。</strong></p>
<p align="center"><sub>dsh-whale-care · DeepSeek Harness 个人天气关心插件</sub></p>

<p align="center">
  <img alt="版本 1.0.2" src="https://img.shields.io/badge/version-1.0.2-2E5FD0?style=flat-square">
  <img alt="Node.js >=22.19" src="https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-3B6E5C?style=flat-square">
  <img alt="支持 dsh 0.1.2 至 0.4.x" src="https://img.shields.io/badge/dsh-0.1.2_~_0.4.x-42618F?style=flat-square">
  <img alt="免费，无需 API Key" src="https://img.shields.io/badge/free-no_API_key-C43A5C?style=flat-square">
  <img alt="MIT 许可" src="https://img.shields.io/badge/license-MIT-5C7086?style=flat-square">
</p>

<p align="center">
  <b>中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="#效果预览">效果预览</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#卡片与提醒">卡片与提醒</a> ·
  <a href="#九个工具">九个工具</a> ·
  <a href="#天气源与自救">天气源与自救</a> ·
  <a href="#接入-qq">接入 QQ</a> ·
  <a href="#隐私与开发">隐私与开发</a>
</p>

---

把天气预报、空气质量、日程提醒和情绪记录，说成符合对方习惯的话。**免费、无需 API Key、不绑账号**；个人偏好、提醒与情绪数据全部留在本地。

## 轻量化设计

给常驻的 bot / 服务器用，所以刻意保持小：

- **零额外第三方运行时依赖**：`package.json` 没有 `dependencies`，仅依赖 Node.js 内置模块与宿主提供的 `@deepseek-ai/dsh-tools`，装完即用，不带传递依赖树。
- **零 Web UI、零后台进程**：不监听端口、不起服务、无常驻后台定时器（仅请求期使用有界超时）；全部能力收敛在 9 个工具里，由宿主按需调用。
- **重模块按需懒加载**：天气卡 / 周报 / 用量聚合与备用天气源只在真正用到时才动态 `import()`，日常文字关怀不加载渲染链路。
- **并发请求去重**：同一时刻相同的天气请求在进程内合并为一次上游调用，请求结束立即清理，不留常驻缓存。
- **单次查询精简磁盘 IO**：一次工具调用内档案与上下文只读一次，不重复读盘。
- **数据全留本机**：偏好、提醒、情绪与卡片都写在 `$DSH_HOME/whale-weather/`，不上传、不做遥测。

## 效果预览

> **先算清楚，再只说对你有用的那几句。**

<p align="center">
  <img src="assets/screenshot-compare.png" width="664" alt="同一份天气数据与关心话术对比">
</p>

<p align="center">
  <sub>同一份气象数据，两种表达：左栏是接口原始字段，右栏是结合用户档案生成的真实输出。</sub>
</p>

同一天、同一份偏好（合肥 · 2026-11-03 20:00 · 怕冷 / 骑车 / 有鼻炎），`weather_care` 实际输出：

> 阿宁，晚上好。
> 合肥现在 13.8°C（体感 12.9°C），多云，湿度 78%。
>
> 今晚有雨（96%），出门带把伞。骑车路滑，慢一点。
>
> 明天 9~15°C，比今天低 4°C（你怕冷，外套和长裤都别省）。
> 白天穿夹克或风衣，早晚棉服，围巾戴上。
> · 明天阴，降雨概率 100%，伞先放门口。
> · 空气很差（AQI 83），你鼻子敏感，明天口罩戴好。
>
> 天冷下来了，今晚泡个热水脚再睡。

- **按你的情况说**：称呼、怕冷怕热、出行方式、随身带伞习惯、健康备注，同时影响提醒阈值与措辞。
- **按当前时段说**：早间关注通勤与穿衣，傍晚后预告明日降温与降雨并提醒休息，夜里不劝防晒。
- **不倾倒规则**：短版简报（`care_brief`）经传感器 → 判断层收敛，最多保留三条最高影响重点。
- **偏好留在本机**：档案位于 `$DSH_HOME/whale-weather/profile.json`，不会上传；查询天气仅发送必要城市名或坐标。

<details>
<summary>偏好字段如何改变话术与阈值</summary>

| 偏好 | 效果 |
| --- | --- |
| `nickname` | 用对方希望被称呼的名字开头 |
| `coldSensitive` | 降温 3°C 即提醒，最低 ≤8°C 提醒保暖，穿衣温度带下调 2°C |
| `heatSensitive` | 最高 ≥28°C 提醒避暑补水，穿衣温度带上调 2°C |
| `commute` = `bike` | 下雨提醒路滑慢行，大风提醒逆风别硬撑 |
| `commute` = `walk` | 下雨提醒留意积水 |
| `hasUmbrella` = `false` | 下雨改成「你平时老忘带伞，记得塞包里」 |
| `notes` 含「鼻 / 咽 / 哮喘 / 过敏」 | 欧洲 AQI ≥41 即提醒「鼻子敏感，口罩戴好」（普通人群为 ≥61） |

</details>

## 快速开始

### 安装

要求：Node.js `^22.19.0` 或 `>=24.0.0`；DeepSeek Harness（`dsh`）`0.1.2-rc.1` ～ `0.4.x`（已在 `0.4.0-rc.1` 实测验证；版本门禁为 `<0.5.0-0`，超出该范围的宿主会被 `engines` 与 peer 依赖拦下）。

```bash
dsh plugin --profile web add dsh-whale-care
```

安装后重启 `dsh`。如需直接跟踪仓库最新代码：

```bash
dsh plugin --profile web add github:fanyingnie2163663/dsh-whale-care
```

> **关于主动推送**：只安装插件时，全部 9 个工具立即可用，但插件不会在后台自行运行定时器；接入 `qq-bridge` 或宿主自己的定时唤醒后，才能按点推送每日关心、天气提醒与预警。

| 运行方式 | 可用能力 | 会主动推送吗 |
| --- | --- | --- |
| 仅使用 `dsh` | 9 个工具全部可用 | 不会；仅在对话与 agent 运行时检查 |
| `dsh` + `qq-bridge` / 宿主定时 | 9 个工具 + 定时唤醒（需配置工具白名单） | 可以；每日关心、到点提醒与预警时机由宿主配置 |

### 日常对话示例

先让它记住你的情况（偏好保存在本地）：

```text
记住：我在合肥，叫我阿宁，我怕冷，平时骑车上班，有鼻炎。
```

然后直接自然提问：

```text
今天要带伞吗？
明天穿什么？
这周哪天最冷？
```

- **主动渐进了解，不用一次填表**：初次聊天气时，AI 会先查一次本地档案与外部印象线索，只对真正缺少的偏好结合当下天气顺口轻问 1～2 项（如降温问怕不怕冷、下雨问出行与带伞），你随口答了它就自动记下，不甩问卷也不重复打听。
- **发地图坐标，精准到区 / 镇**：如果住在具体区县、郊区或小地名查不准，直接从高德 / 百度 / 腾讯 / Google 地图长按复制经纬度（如 `31.8639,117.2808`）发给它记住即可；查不到小地名或需要更准定位时，AI 也会主动教你这样发。
- **城市由你设置**：未设置城市时会明确提示需要设置城市或坐标，不会偷偷套用默认城市；临时问别的城市直接说「上海今天要带伞吗」。
- **出差临时切换**：设置 `travelCity` 和 `travelUntil`（默认 3 天），到期自动回到默认城市；出差期间临时按出差城市名解析，不会误用家里的自定义坐标。
- **每日一条关心**：通过 `dailyCare` 开关和 `careTime`（`HH:MM`）指定时刻；不设固定时间则交由宿主按作息窗口决定。

## 卡片与提醒

### 天气卡与每周回顾卡

<table align="center">
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshot-card.png" width="340" alt="单日天气卡">
      <br>
      <sub><b>单日天气卡</b>（<code>period: "day"</code>）<br>720×980 SVG · 一条地平线 + 今日/明日 + 最多 3 条单行建议</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshot-week.png" width="340" alt="每周回顾卡">
      <br>
      <sub><b>每周回顾卡</b>（<code>period: "week"</code>）<br>同一 ISO 周双向展开：温度向右（今天→周日）、情绪向左（周一→今天）</sub>
    </td>
  </tr>
</table>

- **单日天气卡**：内置早版（`05:30–17:30`）/ 晚版（`17:30` 后将明日升为通栏）与深色 / 浅色哑光纸两套主题（`theme: "dark" | "light"`），输出到 `$DSH_HOME/whale-weather/cards/weather-*.svg`（自动保留最近 50 张）。宿主可用 `ffmpeg` 转成 PNG 发送。
- **每周回顾卡**：聚合本周天气极值、每日情绪均值、本周 Token 用量（优先读取 `$DSH_HOME/whale-weather/usage.json` 快照，兜底读取 `$DSH_HOME/.dshw-usage.json` 账本；都没有时整格自动省略）以及本周剩余提醒。7 天温度折线需要支持 7 天的源——默认 `wttr` 仅给 3 天时，周卡会自动依次尝试 `open-meteo` 与 `metno` 补全 7 天数据，仍不足时优雅退化成区间条。

### 到点提醒与情绪记录

<p align="center">
  <img src="assets/screenshot-reminder.png" width="460" alt="到点提醒时间轴">
</p>

<p align="center">
  <sub>时间轴上的两种提醒：天气条件在到点那一刻用最新预报评估（如降雨 ≥40%），普通事项到点即发。</sub>
</p>

- **统一提醒引擎（`weather_reminder`）**：一个提醒 = 时间 + 触发条件 + 内容。支持 **每天 / 每周几（`days`）/ 一次性（`date`）/ 每年（`yearly`，闰年 `02-29` 在平年自动按 `02-28` 触发）** 四种周期，支持固定文本与 5 类天气条件（`rain` / `tempDrop` / `wind` / `swing` / `aqi`）。同天不重复触发，自带 2 小时补发窗口；天气暂时取不到时**不会误标已发**。
- **情绪记录与趋势（`weather_mood`）**：只记录用户主动说出的 1~5 分（1=很差，5=很好，绝不替用户偷打分）。`log` 记录、`list` 回看最近 10 条、`trend` 查看最近 N 天日均与趋势总结，最多保留 500 条于 `mood.json`。

## 九个工具

| 工具 | 什么时候用 |
| --- | --- |
| `weather` | 获取完整数据：当前天气、空气质量、1~7 天预报、常规建议与预警 |
| `weather_care` | 生成一段完整、结合个人偏好、可直接发送的关心话术 |
| `care_brief` | 生成短版简报：最多 3 条高影响重点 + 当天节日/提醒 |
| `weather_profile` | 读写默认/出差城市、坐标、称呼、冷暖敏感度、出行方式、伞、备注与每日关心设置 |
| `weather_reminder` | 新增、列出、删除或检查到点提醒（支持每天 / 周几 / 一次性 / 每年 / 天气触发） |
| `weather_alert` | 基于预报的本地极端天气预警（8 类，当天同类型去重，`peek=true` 仅预览） |
| `weather_card` | 生成 720×980 SVG 单日天气卡或每周回顾卡（支持 `dark` / `light` 主题） |
| `weather_mood` | 记录情绪评分（1~5）、查看近期记录或近 N 天情绪趋势 |
| `weather_source` | 天气源自救：查看状态（`status`）、探活内置源（`probe`）、切源（`set`）或恢复默认链（`reset`） |

<details>
<summary>详细播报示例（weather 工具）</summary>

- 当前温度 / 体感 / 天气现象 / 湿度 / 风速 / 能见度；空气 AQI + PM2.5 + 五档等级（优 / 良 / 中等 / 较差 / 很差）；
- 支持 1~7 天预报（高低温、天气、降雨概率、风力；遇到不提供降雨概率或能见度的源如 `metno` 时自动省略对应项，不输出 `?%`）；建议最多 4 条，仅命中时输出；
- 内置 40+ 条 WWO 与 20+ 条 MET Norway / WMO 中文天气描述映射。

示例输出（合肥 · 2026-11-03 快照）：

```text
合肥 现在 13.8°C（体感 12.9°C），多云，湿度 78%，风 18km/h（3 级）
空气质量 很差（AQI 83，PM2.5 62μg/m³）
今天（11-03）13.2~19°C 多云，降雨概率 96%，风 18km/h（3 级）
明天（11-04）9~15°C 阴，降雨概率 100%，风 24km/h（4 级）

建议：
· 降雨概率最高 100%，出门记得带伞
· 空气很差，尽量待在室内
```

</details>

<details>
<summary>参数字段、出差切换与坐标定位（区 / 点位级）</summary>

`weather`、`weather_care`、`care_brief` 均可传 `city`（不传则用档案城市或坐标）与 `days`（`weather` 支持 1~7 天，`weather_care` / `care_brief` 支持 1~3 天）。`weather_card` 支持 `period`（`day` / `week`）与 `theme`（`dark` / `light`）。

`weather_profile` 支持的 `patch` 字段：

| 字段 | 说明 |
| --- | --- |
| `city` | 默认城市 |
| `lat` / `lon` | 经纬度（十进制度，必须成对）；用于区/点位级定位 |
| `location` | 一次粘贴坐标串（如 `31.8639,117.2808`），等价于同时设置 `lat` 与 `lon` |
| `travelCity` / `travelUntil` | 出差城市与截止日期（`YYYY-MM-DD`），到期次日自动回退；传空串可提前结束 |
| `nickname` | 希望被怎么称呼 |
| `coldSensitive` / `heatSensitive` | 怕冷 / 怕热敏感度开关 |
| `commute` | `walk` / `bike` / `transit` / `drive` / `none` |
| `hasUmbrella` | 是否随身带伞 |
| `notes` | 健康备注，如「有鼻炎」「哮喘」 |
| `dailyCare` / `careTime` | 每日关心开关与固定时刻（`HH:MM`），由宿主定时器读取执行 |

**用坐标定位（区 / 点位级）**

中文区名（如「蜀山区」「朝阳区」）在 Open-Meteo 地理编码中常查不到，用坐标可直接按点位取数：

| 来源 | 获取方式 |
| --- | --- |
| 高德 / 百度 / 腾讯地图 App | 长按地点 → 详情 / 分享 → 复制坐标（如 `31.8639,117.2808`） |
| Google Maps / 网页工具 | 右键地点复制坐标，或通过 latlong.net 搜索 |

- **精度说明**：气象服务网格约 1–11 km，相邻城区气温通常只差 1–2°C，空气质量往往也落在同一格点；坐标在**跨格点位置**（郊区、湖边、山区、城市边缘）最能体现差异。
- **坐标系差异**：高德/腾讯（GCJ-02）与百度（BD-09）相比 WGS-84 有 100–700m 偏移，均落在同一气象网格内，不影响预报结果。

</details>

<details>
<summary>极端天气预警阈值（weather_alert）</summary>

| 类型 | 黄 / 橙 / 红 阈值 |
| --- | --- |
| 暴雨 | 降水 25 / 50 / 100 mm |
| 大风 | 风速 50 / 62 / 75 km/h |
| 高温 | 最高 35 / 37 / 40°C |
| 低温 | 最低 -10 / -20°C（橙 / 红） |
| 寒潮 | 24 小时降温 8 / 12 / 16°C |
| 雷电 · 沙尘 | 天气现象含「雷」「沙尘」记黄 |
| 大雾 | 能见度 ≤1km 黄，≤0.5km 橙 |
| 空气污染 | 欧洲 AQI 60 / 80 / 100 |

以上为基于预报的本地阈值估算，非气象台官方预警；同天同类型仅保留最高等级并去重。

</details>

## 天气源与自救

插件内置三级免费免 Key 天气源，默认兜底链为 **`wttr → metno → openmeteo`**，单源超时 12s、总预算 45s：

| 源 | 说明 |
| --- | --- |
| `wttr`（默认） | wttr.in，字段最全（含降雨概率 / 能见度 / UV），插件内置 40+ 条中文映射；最多 3 天 |
| `metno`（默认第二顺位） | 挪威气象局 MET Norway，全球可达、免 Key、CC BY 4.0，内置 15 分钟经纬度缓存，最多 7 天（不提供降雨概率 / 能见度 / UV） |
| `openmeteo` | Open-Meteo 地理编码 + 预报 + 空气质量，最多 7 天（部分网络环境下预报域 `api.open-meteo.com` 可能不可达） |
| `custom` | 自定义扩展模块，需放置在 `$DSH_HOME/whale-weather/providers/` 内并导出 `fetchWeather` |

<details>
<summary>天气源切换、自定义模块安全边界与自救流程</summary>

优先级：`DSH_WEATHER_PROVIDER` 环境变量 > `$DSH_HOME/whale-weather/config.json` > 默认 `wttr`。

```json
{
  "provider": "wttr",
  "fallback": ["metno", "openmeteo"],
  "customModule": "/absolute/path/to/dsh-home/whale-weather/providers/my-provider.mjs"
}
```

- **自定义模块目录边界校验**：`customModule` 需填写实际绝对路径（不自动展开 `$DSH_HOME`），并经 `realpath` 校验必须位于 `$DSH_HOME/whale-weather/providers/` 目录内，防止配置目录可写被放大为任意路径加载。注意：该模块直接以宿主进程权限作为 Node.js 模块运行，目录校验**不构成权限沙箱**，只应放置管理员信任的代码。
- **自救流程（`weather_source`）**：
  1. 天气工具报「所有天气源都失败了」时，调用 `weather_source(action="probe")` 并发探活内置源（单源 8s 超时，不访问新第三方域名）；
  2. 按可用源顺序调用 `weather_source(action="set", order=["metno", "wttr", "openmeteo"])` 并重试；
  3. 仍全挂时，使用宿主安全联网搜索/抓取临时查询真实天气，并**注明「临时来源」、不编造数字**；
  4. 调用 `weather_source(action="reset")` 可一键恢复默认链。若环境变量 `DSH_WEATHER_PROVIDER` / `DSH_WEATHER_FALLBACK` 存在覆盖，工具会主动提示警告。

</details>

<details>
<summary>接入其他插件的用户印象快照（可选）</summary>

本插件支持只读 `$DSH_HOME/whale-weather/user-context.json` 外部用户印象快照（不写入、不强依赖，无此文件一切正常）：

- `profile.json` 中由用户明确设置的值永远优先，外部快照仅补全未填写的出行方式、冷暖偏好与健康备注；
- `version !== 1`、缺少 `updatedAt` 或超过 7 天未更新的快照会被自动忽略；
- 仅做可信关键词匹配与文本清洗（去除控制字符与特殊符号），不把外部自由文本直接拼入话术。

```json
{
  "version": 1,
  "updatedAt": 1794960000000,
  "source": "qq-bridge",
  "user": {
    "qq": "100000001",
    "displayName": "示例用户",
    "traits": ["平时骑车上班", "有鼻炎"],
    "interactionCount": 3,
    "lastSeenAt": 1794864000000
  }
}
```

</details>

## 接入 QQ

仅在需要让 agent 通过 `qq-bridge` 在 QQ 上对话或推送时才需要此步骤；单独使用 `dsh` 可跳过。

`qq-bridge` 的 `qq-chat-v2` preset 默认拒绝未列入白名单的非 MCP 工具，请将以下 9 个工具名加入 `SAFE_EXACT` 并重启 `dsh`：

```js
const SAFE_EXACT = new Set([
  'ask_user_question', 'todo_write',
  'weather', 'weather_care', 'care_brief', 'weather_profile',
  'weather_reminder', 'weather_alert', 'weather_card', 'weather_mood',
  'weather_source',
])
```

宿主侧的定时推送能力通过环境变量配置：

```text
QQ_WEATHER_ALERT_TIMES=07:00,18:00
QQ_WEATHER_ALERT_TARGET=private:123456789
QQ_WEATHER_ALERT_ENABLED=false
```

## 隐私与开发

### 隐私与数据归属

| 用途 | 服务 | 发送数据 |
| --- | --- | --- |
| 天气（主源） | [wttr.in](https://wttr.in) | 城市名或经纬度（设了 `lat`/`lon` 时发坐标） |
| 天气（兜底） | [MET Norway](https://www.met.no/) | 经纬度 |
| 天气（第三兜底 / 周卡 7 天补齐） | [api.open-meteo.com](https://open-meteo.com) | 经纬度（仅前两源失败或周卡补齐 7 天时） |
| 城市地理编码 | [geocoding-api.open-meteo.com](https://open-meteo.com) | 城市名（设了坐标时不发） |
| 空气质量 | [air-quality-api.open-meteo.com](https://open-meteo.com) | 经纬度 |

插件不收集遥测或使用数据，不发送账号、密钥或聊天记录。三个服务均免费免注册：wttr.in 为社区服务可能限流；Open-Meteo 免费额度仅限非商业用途；MET Norway（挪威气象局）数据采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可，归属 Norwegian Meteorological Institute / MET Norway，请勿高频滥用。本插件代码基于 MIT 许可开源。

### 本地开发与目录结构

```bash
npm run check                               # 类型检查 + oxlint + 全部离线单测
node scripts/demo.mjs                       # 详细播报（城市取 profile.json）
node scripts/demo.mjs 合肥 care             # 关心版演示
node scripts/render-readme-assets.mjs       # 重新渲染 README 展示图与图标 PNG
node scripts/smoke-dsh.mjs --require-dsh    # 隔离 $DSH_HOME 的真实 dsh 冒烟（安装 / 工具注册 / 离线调用）
```

```text
lib/
  index.js              dsh 插件接线入口（注册 9 个工具）
  tools/*.js            9 个 DSH 工具实现（各管各的）
  weather.js            wttr 解析、WWO 中文映射与详细播报格式化
  metno.js              MET Norway 兜底源：符号映射、15 分钟缓存、7 天支持
  openmeteo.js          Open-Meteo 地理编码、7 天预报与逐日最大 AQI
  providers.js          天气源抽象、主备链超时控制、并发请求去重、按需加载与目录受限的自定义模块加载
  care.js               关心层总入口（串联 sensors → judge → voice）
  engine/               三层关心引擎（sensors/weather|care|calendar → judge → voice）
  profile.js            用户档案读写、出差城市切换与坐标校验
  user-context.js       外部插件用户印象快照只读适配（7 天过期）
  reminders.js          统一提醒引擎（周期校验、去重、天气条件评估）
  alerts.js             本地极端天气预警估算（8 类分级 + 当天去重）
  festivals.js          公历/农历大节与 2026–2027 二十四节气表
  mood.js               情绪打分与近期趋势聚合
  card.js               单日天气卡 SVG（720×980，哑光纸质感）
  card-week.js          每周回顾卡 SVG（720×980，ISO 周双窗趋势）
  weekly.js             周卡纯数据聚合层
  usage.js              本周 Token 用量聚合（契约快照 + 本地账本只读兼容）
  geo.js                坐标解析与城市地理编码本地缓存
  store.js              原子写 JSON、坏文件隔离与进程内文件锁
scripts/                demo.mjs 演示脚本；render-readme-assets.mjs 素材渲染；smoke-dsh.mjs 真实 dsh 冒烟
test/*.test.js          node --test 离线单测（含 golden 行为锁）
```

<details>
<summary>Roadmap</summary>

- [x] 当前天气 / 预报 / 空气质量（`wttr → metno → openmeteo` 三级免费免 Key 链）
- [x] 关心版话术 + 本地偏好档案（称呼、冷暖敏感度、出行、伞、健康备注、出差城市、坐标定位）
- [x] 统一提醒引擎（每天 / 每周几 / 一次性 / 每年 + 5 类天气条件触发 + 2 小时补发）
- [x] 本地极端天气预警（8 类黄/橙/红分级与当天去重）
- [x] 天气源自救（`weather_source` 探活 / 切换 / 重置 + 目录受限的自定义模块加载）
- [x] SVG 单日天气卡 & 每周回顾卡（昼夜/深浅主题、情绪趋势、Token 用量聚合）
- [x] 情绪记录与趋势分析（`weather_mood`）
- [x] 可选外部用户印象接入与 `qq-bridge` 宿主兼容
- [ ] 农历生日 / 完整跨年农历节日计算
- [ ] 英文输出（i18n）

</details>
