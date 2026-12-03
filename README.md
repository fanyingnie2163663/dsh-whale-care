<p align="center">
  <img src="assets/icon-180.png" width="112" height="112" alt="小鲸鱼关心图标">
</p>

<h1 align="center">小鲸鱼关心</h1>

<p align="center"><strong>不只报天气，也记得你怕冷、骑车，以及今天该带伞。</strong></p>
<p align="center"><sub>dsh-whale-care · DeepSeek Harness 的个人天气关心插件</sub></p>

<p align="center">
  <img alt="版本 0.9.0" src="https://img.shields.io/badge/repo-0.9.0-2E5FD0?style=flat-square"> <img alt="免费，无需 API Key" src="https://img.shields.io/badge/free-no_API_key-C43A5C?style=flat-square"> <img alt="支持 dsh 0.1.2 至 0.2.x" src="https://img.shields.io/badge/dsh-0.1.2_~_0.2.x-42618F?style=flat-square"> <img alt="MIT 许可" src="https://img.shields.io/badge/license-MIT-5C7086?style=flat-square">
</p>

<p align="center"><b>中文</b> · <a href="README.en.md">English</a></p>

把天气预报、空气质量、提醒和情绪记录，说成符合对方习惯的话。免费、无需 API Key、不绑账号；偏好只保存在本机。

## 安装

要求：Node.js `^22.19.0` 或 `>=24`；dsh `0.1.2-rc.1` ～ `0.2.x`。`0.3` 尚未验证，peer 依赖门禁会拒绝不兼容版本。

```bash
dsh plugin --profile web add dsh-whale-care
```

安装后重启 dsh。想跟随仓库最新代码：

```bash
dsh plugin --profile web add github:fanyingnie2163663/dsh-whale-care
```

> **主动提醒需要宿主定时唤醒。** 只安装 dsh 插件时，九个工具都能用，但插件不会在后台自行推送；接入 qq-bridge 或自己的定时器后，才能每天主动关心、到点提醒。

## 快速开始

先让它记住你：

```text
记住：我在合肥，叫我阿宁，我怕冷，平时骑车上班，有鼻炎。
```

然后直接问：

```text
今天要带伞吗？
明天穿什么？
这周哪天最冷？
```

- **城市由你设置**：没设城市时会直说判断不了，不会偷偷套用默认城市；临时换城市直接说「上海今天要带伞吗」。
- **出差不用改默认城市**：设置 `travelCity` 和 `travelUntil`，结束后自动回到家城市。
- **每天一条也可以**：接入带定时唤醒的宿主后，用 `dailyCare` 开关、`careTime` 指定时间；不设时间就跟随作息窗口。

## 它和普通天气查询有什么不同

> 先算清楚，再只说对你有用的那几句。

- **按你的情况说**：称呼、怕冷怕热、出行方式、有没有伞、健康备注，都会影响措辞和提醒阈值。
- **按当前时段说**：早上关心通勤，晚上预告明天、提醒休息，不会在夜里劝你防晒。
- **不倾倒规则**：短版最多三条，按影响排序；需要完整数据时再用详细播报。
- **偏好留在本机**：档案位于 `$DSH_HOME/whale-weather/profile.json`，不会上传；查询天气时只发送必要的城市名或坐标，详见「隐私与许可」。

| 运行方式 | 能用什么 | 会主动推送吗 |
| --- | --- | --- |
| 只有 dsh | 九个工具全部可用 | 不会；只在 agent 运行时检查 |
| dsh + 已配置的 qq-bridge | 九个工具 + 定时唤醒（需配置白名单） | 可以；提醒、预警和每日关心的时间由宿主配置 |

## 看它怎么说

<img src="assets/screenshot-compare.png" width="664" alt="同一份天气数据与关心话术对比">

<sub>同一天气，两种说法：左边是接口原始数据，右边是结合偏好生成的真实输出。</sub>

同一天、同一份偏好（合肥 · 2026-11-03 · 怕冷 / 骑车 / 有鼻炎），它会说：

> 阿宁，晚上好。
> 合肥现在 13.8°C（体感 12.9°C），多云，湿度 78%。
> 明天 9~15°C。
> 白天穿夹克或风衣，早晚棉服，围巾戴上。
> 明天最高只有 15°C，比今天低 4°C，你怕冷，外套和长裤都别省。
> 今晚有雨（96%），出门带把伞。
> 骑车路滑，慢一点。
> 空气很差（AQI 83），你鼻子敏感，明天口罩戴好。
> 明天阴，降雨概率 100%，伞先放门口。
> 早点休息，别熬太晚。

<details>
<summary>偏好怎么改话术</summary>

| 偏好 | 效果 |
| --- | --- |
| `nickname` | 用对方希望被称呼的名字开头 |
| `coldSensitive` | 降温 3°C 就提醒，最低 ≤8°C 就保暖 |
| `heatSensitive` | 28°C 就提醒补水避暑 |
| `commute` = `bike` | 下雨说路滑慢点，大风说逆风别硬撑 |
| `commute` = `walk` | 下雨说路上积水绕着走 |
| `hasUmbrella` = false | 下雨改成「你平时老忘带伞，今天记得塞包里」 |
| `notes` 含「鼻 / 咽 / 哮喘 / 过敏」 | 空气差时提醒鼻子敏感、口罩戴好 |

</details>

## 九个工具

| 工具 | 什么时候用 |
| --- | --- |
| `weather` | 要完整数据：当前天气、空气、预报和常规建议 |
| `weather_care` | 要一段完整、结合偏好、可直接发送的关心话术 |
| `care_brief` | 要短版：最多三条重点 + 今天到点的提醒 |
| `weather_profile` | 读写城市、称呼、冷暖、出行、伞、备注和每日关心设置 |
| `weather_reminder` | 每天 / 每周几 / 一次性 / 每年提醒，或按天气条件提醒 |
| `weather_alert` | 查看本地估算的极端天气预警，当天同类型不重复 |
| `weather_card` | 生成单日天气卡或每周回顾卡（720×980 SVG） |
| `weather_mood` | 记录情绪打分，回看最近记录和趋势 |
| `weather_source` | 天气源自救：探活内置源、切到可用源或恢复默认链 |

<details>
<summary>详细播报包含什么</summary>

- 当前温度 / 体感 / 天气现象 / 湿度 / 风速 / 能见度；空气 AQI + PM2.5 + 五档等级（优 / 良 / 中等 / 较差 / 很差）；
- 三天高低温、天气、降雨概率、风力；建议最多 4 条，命中才说（降雨 ≥40%、风 ≥30km/h、温差 ≥10°C、降温 ≥5°C、最低 ≤5°C、紫外线 ≥6、AQI 分档）；
- 中文天气描述内置 40+ 条 WWO 映射，wttr 的 `lang_zh` 实测不翻译。

示例输出（合肥 · 2026-11-03 快照）：

```text
合肥 现在 13.8°C（体感 12.9°C），多云，湿度 78%，风 18km/h
空气质量 很差（AQI 83，PM2.5 62μg/m³）
今天（11-03）13.2~19°C 多云，降雨概率 96%，风 18km/h
明天（11-04）9~15°C 阴，降雨概率 100%，风 24km/h

建议：
· 降雨概率最高 100%，出门记得带伞
· 空气很差，尽量待在室内
```

</details>

<details>
<summary>参数与字段</summary>

`weather`、`weather_care` 都吃 `city`（不传用 profile 里的城市）和 `days`：`weather` 支持 1~7 天，`weather_care` 支持 1~3 天，默认都是 3 天。`weather_profile` 的字段：

| 字段 | 说明 |
| --- | --- |
| `city` | 默认城市 |
| `lat` / `lon` | 经纬度（十进制度，必须成对）：区/点位级定位，见下方「用坐标定位」 |
| `location` | 一次粘贴的坐标串，如 `31.8639,117.2808`；等价于同时给 `lat` 和 `lon` |
| `nickname` | 希望被怎么称呼 |
| `coldSensitive` | 怕冷：降温 3°C 就提醒，最低 ≤8°C 就保暖 |
| `heatSensitive` | 怕热：28°C 就提醒补水避暑 |
| `commute` | `walk` / `bike` / `transit` / `drive` / `none` |
| `hasUmbrella` | 是否随身带伞 |
| `notes` | 健康备注，如「有鼻炎」 |
| `dailyCare` | 每天早上那条主动关心，`false` 关掉（由宿主定时器读取执行，插件本身不定时） |
| `careTime` | 固定时刻 `HH:MM`；不设就跟作息自适应（同上，由宿主定时器读取执行） |

出差另有两个字段：`travelCity`（优先用它查天气）、`travelUntil`（用到哪天，次日自动回退）。出差期间会临时按出差城市名解析（自定义坐标是「家」的，不跟过去）。

**用坐标定位（区 / 点位级）。** 中文区名（蜀山区 / 朝阳区 / 包河区）在 Open-Meteo 的地理编码里查不到，坐标才是可靠的区级定位方式。

| 从哪拿 | 怎么拿 |
| --- | --- |
| 高德 / 百度 / 腾讯地图 App | 长按地点 → 详情 / 分享 → 复制坐标（形如 `31.8639,117.2808`） |
| Google Maps | 右键地点 → 复制坐标 |
| 网页工具（如 latlong.net） | 按地名搜索后复制 |

- 用法：`weather_profile` 的 `lat` / `lon` 成对给，或者直接 `location` 粘一串；set 完 describe 会回显「坐标 31.8639, 117.2808（自定义）」，按城市名解析出来的则显示「（由城市名解析）」；
- **精度说实话**：Open-Meteo 网格约 1–11km，区和区之间气温通常只差 1–2°C，别指望「区级精准」——**空气质量也一样，工业区和公园大概率落在同一个格点**。坐标真正有用的是**跨格点的位置**：城市边缘、山区、湖边、郊区，这些地方和市中心可能差一整格；
- 坐标来源是 GCJ-02（高德 / 腾讯）或 BD-09（百度），与天气服务用的 WGS-84 有 100–700m 偏移 —— 对结果没有影响（几百米落在同一个网格点里），但别把它当成 WGS-84 原值；
- 城市名查不到时它会直接说「找不到城市…」，并告诉你可以换更通用的城市名、或者设 `lat` / `lon`。

</details>

<details>
<summary>预警阈值怎么定</summary>

| 类型 | 黄 / 橙 / 红 |
| --- | --- |
| 暴雨 | 降水 25 / 50 / 100 mm |
| 大风 | 风速 50 / 62 / 75 km/h |
| 高温 | 最高 35 / 37 / 40°C |
| 低温 | 最低 -10 / -20°C（橙 / 红） |
| 寒潮 | 24 小时降温 8 / 12 / 16°C |
| 雷电 · 沙尘 | 天气现象含「雷」「沙尘」记黄 |
| 大雾 | 能见度 ≤1km 黄，≤0.5km 橙 |
| 空气污染 | AQI 60 / 80 / 100（欧洲 AQI 口径） |

按预报本地估算，不是气象台正式预警；同一天同类型只报最高那一级。

</details>

<details>
<summary>换天气源</summary>

| 源 | 说明 |
| --- | --- |
| `wttr`（默认） | wttr.in，中文映射插件自己做，数据全但依赖单点 |
| `metno` | MET Norway，全球可达、免 Key、CC BY 4.0；作为默认第二顺位兜底（不给降雨概率 / 能见度 / UV） |
| `openmeteo` | Open-Meteo，地理编码 + 预报 + 空气，免费无 Key |
| `custom` | 自己写模块，导出 `fetchWeather` 即可 |

优先级：环境变量 `DSH_WEATHER_PROVIDER` > `config.json` 的 `provider` > 默认 `wttr`；失败按 `fallback` 依次重试。**默认兜底链是 `wttr → metno → openmeteo`**：wttr.in 偶发短时 HTTP 500；`api.open-meteo.com` 的预报域在部分网络（如中国大陆）不可达（`geocoding-api` / `air-quality-api` 子域仍可达）；MET Norway 全球可达、免 Key，放在第二顺位接住 wttr 的短时故障。

```json
{
  "provider": "wttr",
  "fallback": ["metno", "openmeteo"],
  "customModule": "$DSH_HOME/whale-weather/providers/my-provider.mjs"
}
```

自定义模块**必须**放在 `$DSH_HOME/whale-weather/providers/` 目录内（`customModule` 只允许指向该目录里的文件，按 realpath 校验）——避免把「偏好目录可写」放大成任意本地代码执行。

自定义源只要返回统一结构（见 `lib/providers.js` 头注释）：

```js
export async function fetchWeather(city, { days = 3 } = {}) {
  return {
    place: city,
    now: { temp: 20, feels: 19, desc: '晴', humidity: 55, wind: 8, visibility: 10, uv: 4 },
    air: { aqi: 45, pm25: 20 },
    days: [{ label: '今天', date: '10-30', min: 12, max: 22, desc: '晴', rain: 10, wind: 12 }],
  };
}
```

</details>

<details>
<summary>天气源自救</summary>

天气源（wttr / metno / openmeteo / 自定义模块）同时失效时，agent 可以自己把当天的天气补回来：

1. `weather` / `weather_care` / `care_brief` 报「所有天气源都失败了」时，先用 `weather_source` 的 `action="probe"`（可传 `city`）看哪个源可用、延迟多少、样温多少；
2. 按建议调用 `action="set"`，`order` 给一个可用源顺序（例如 `["metno","wttr","openmeteo"]`），然后重试原来的天气工具；
3. 全部不可用时，用宿主已有的安全联网搜索/抓取临时查真实天气（qq-bridge 上是 `mcp__web-search-safe__web_search` / `web_fetch`），**注明是临时来源、不编数字、不假装有卡片**；
4. `action="reset"` 恢复默认链 `wttr → metno → openmeteo`。

- 切换只写 `$DSH_HOME/whale-weather/config.json` 的 `provider` / `fallback`，保留 `customModule` 与其他键；不会写入/启用任何新代码。
- 环境变量 `DSH_WEATHER_PROVIDER` / `DSH_WEATHER_FALLBACK` 优先于 config：存在时 `set` 会返回警告，需要先移除环境变量才会立即生效。
- 探活只打内置源（与正常取数同一批域名，每源一次，单源 8s 超时），不访问任何新第三方域名。

</details>

<details>
<summary>接入别的插件的印象</summary>

定义：写在本机 `$DSH_HOME/whale-weather/user-context.json` 的**外部插件用户印象快照**，本插件只读不写，也不依赖它；没有这个文件一切正常。

- `profile.json` 的值永远优先，快照只补没填的字段：出行方式、怕冷怕热、健康备注；`version` 不是 1、缺 `updatedAt`、或超过 7 天没更新一律当没有（示例里的毫秒值照抄迟早过期，写文件时换成 `Date.now()`）；
- 只做关键词匹配（骑车 / 步行 / 公交 / 开车，怕冷 / 怕热，鼻炎 / 过敏），匹配不上就不猜；写快照是宿主的事。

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

## 卡片与提醒
<p align="center"><img src="assets/screenshot-card.png" width="384" alt="天气卡"></p>

不是一屏数据，是一张卡：今天、明天、最多三条建议。

- 当前温度、今天区间、温差 / 降雨 / 空气、穿衣与带伞、明日预告；
- 存到 `$DSH_HOME/whale-weather/cards/weather-*.svg`，宿主用 `ffmpeg` 转 PNG 再发；没有 ffmpeg 或字体时返回可读错误，不影响文字播报。

<sub>720×980 的天气卡，宿主转成图片直接发到聊天里。</sub>

<p align="center"><img src="assets/screenshot-week.png" width="384" alt="每周回顾卡"></p>

周卡（`weather_card` 的 `period: "week"`）：在一个 ISO 周里，温度往右长（今天→周日）、情绪往左长（周一→今天），最右边是本周 token 用量（没有 usage 快照、本机也没有账本时，这一格整格省略、事实带退回两栏）。7 天温度带需要能给 7 天的源（open-meteo）；默认源只给 3 天时会退化成一条区间条，其余照常。

<sub>同一份冻结样本：合肥 · 2026-11-18。</sub>

提醒不是另一套东西，是同一张卡的时间版。

<img src="assets/screenshot-reminder.png" width="384" alt="到点提醒">

- 一个提醒 = 时间 + 触发条件 + 内容；天气条件在到期那一刻用最新预报评估；
- 时间表四选一：每天 / 每周几（`days`）/ 一次性（`date`）/ 每年（`yearly`）；存 `reminders.json`，同一天不重复，有 2 小时补发窗口。

<sub>到点自己响：带伞、吃药、生日，只在命中时说。</sub>

情绪：`weather_mood` 把「今天怎么样」变成可回看的趋势，`action=log` 打分 1~5（1=很差，5=很好），`action=list` 最近 10 条，`action=trend` 最近 N 天均分；存 `mood.json`，最多 500 条。

每日关心：**插件只负责存这两个字段，发不发、几点发由宿主决定。** 接了 qq-bridge（或自己的定时器）时，宿主每天早上读 `profile.json` 的 `dailyCare` / `careTime`，按固定时刻或作息窗口调用 `weather_care`；只有 dsh、没有定时器时不会主动推送，只会在 agent 醒来时顺带检查。

## 接入 QQ
只有想让 agent 在 QQ 上说话时才需要这一步；只用 dsh 可以跳过整节。

本插件不依赖 qq-bridge，它只是可选宿主：多给两样东西——执行期工具白名单、定时唤醒。qq-bridge 的 `qq-chat-v2` preset 默认拒绝非 MCP 工具，把九个工具名加进 `SAFE_EXACT`：

```js
const SAFE_EXACT = new Set([
  'ask_user_question', 'todo_write',
  'weather', 'weather_care', 'care_brief', 'weather_profile',
  'weather_reminder', 'weather_alert', 'weather_card', 'weather_mood',
  'weather_source',
])
```

改完重启 dsh，否则模型会收到 `工具 "weather" 不在 QQ 桥接白名单内`。宿主侧的定时能力用环境变量配：

```text
QQ_WEATHER_ALERT_TIMES=07:00,18:00
QQ_WEATHER_ALERT_TARGET=private:123456789
QQ_WEATHER_ALERT_ENABLED=false
```

## 隐私与许可

| 用途 | 服务 | 发送的数据 |
| --- | --- | --- |
| 天气（主源） | [wttr.in](https://wttr.in) | 城市名或坐标（设了 lat/lon 就发坐标） |
| 天气（兜底） | [MET Norway](https://www.met.no/) | 经纬度 |
| 城市名解析 | [geocoding-api.open-meteo.com](https://open-meteo.com) | 城市名（设了坐标就不发） |
| 空气质量 | [open-meteo.com](https://open-meteo.com) | 经纬度 |

不发送账号、密钥或聊天内容，插件也不收集任何使用数据。

`weather_source` 的探活请求与正常取数走同一批内置源：按当前配置把城市名或坐标发给对应服务，只在你或 agent 显式调用时发生，不新增第三方域名。

三个服务都免注册、无需 API Key：wttr.in 是社区服务可能限流；Open-Meteo 免费额度仅限非商业用途；MET Norway（挪威气象局）数据采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可，归属 Norwegian Meteorological Institute / MET Norway，请勿高频滥用。

MIT，天气数据版权归上述三家所有。

## 开发
```bash
npm run check                             # 类型 + lint + 单测，不需要网络
node scripts/demo.mjs                     # 详细播报（城市取 profile.json）
node scripts/demo.mjs <城市>               # 详细播报（临时指定城市）
node scripts/demo.mjs <城市> care          # 关心版
```

目录：

```text
lib/weather.js     纯逻辑：wttr 解析 + 中文映射 + 详细建议
lib/metno.js       MET Norway 兜底源：符号映射 + 预报解析 + 15 分钟缓存
lib/openmeteo.js   Open-Meteo：地理编码 + 预报 + 空气质量
lib/providers.js   天气源抽象：选择 / 降级 / 自定义模块
lib/care.js        关心层：传感器 → 判断 → 说话（engine/ 是判断层）
lib/profile.js     偏好读写（$DSH_HOME/whale-weather/profile.json）
lib/user-context.js  可选：读其他插件的用户印象快照（只读、7 天过期）
lib/reminders.js   统一提醒：时间表、去重、天气条件评估
lib/alerts.js      极端天气预警：阈值分级 + 当天去重
lib/festivals.js   节日 / 节气表（2026–2027）；lib/mood.js 情绪记录
lib/card.js        天气卡 SVG（720×980）
lib/index.js       dsh 适配：只做接线；lib/tools/*.js 九个工具各一个文件
scripts/           demo.mjs 演示脚本；render-readme-assets.mjs 渲染 README 四张图
test/*.test.js     node --test 单测（只跑本地、离线；无内建定时器）
```

<details>
<summary>Roadmap</summary>

- [x] 当前天气 / 三天预报 / 空气质量
- [x] 带伞、加衣、防风、温差、紫外线、AQI 建议
- [x] 关心版话术 + 本地偏好档案（称呼、怕冷怕热、出行、伞、备注）
- [x] 出行方式中性化（不止「上班」）
- [x] 统一提醒引擎：定时 + 天气条件 + 宿主定时唤醒
- [x] 分时段温度（9 / 15 / 21 点）
- [x] 极端天气预警八类
- [x] 可切换天气源（wttr / metno / openmeteo / 自定义，内置三级兜底）
- [x] 天气源自救（探活 / 切源 / 全挂时联网兜底）
- [x] 穿衣建议（按温度带分白天 / 早晚）
- [x] 每日主动关心（可开关、跟随作息；由宿主定时器触发）
- [x] 可选的用户印象接入
- [x] 上架 awesome-dsh-plugin 插件市场
- [x] 一次性 / 每年提醒（生日与纪念日）+ 逐小时降雨峰值
- [x] 多城市 / 临时切换（出差、旅行自动回退）
- [x] 天气卡片（SVG，宿主转图发送）
- [x] 情绪记录与趋势（weather_mood）
- [ ] 农历生日 / 农历节日
- [ ] 英文输出（i18n）

</details>
