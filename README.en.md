<p align="center">
  <img src="assets/icon-180.png" width="112" height="112" alt="Whale Care icon">
</p>

<h1 align="center">Whale Care</h1>

<p align="center"><strong>Weather advice that remembers who it’s for.</strong></p>
<p align="center"><sub>dsh-whale-care · A personal weather-care plugin for DeepSeek Harness</sub></p>

<p align="center">
  <img alt="Version 1.0.2" src="https://img.shields.io/badge/version-1.0.2-2E5FD0?style=flat-square">
  <img alt="Node.js >=22.19" src="https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-3B6E5C?style=flat-square">
  <img alt="Supports dsh 0.1.2 through 0.4.x" src="https://img.shields.io/badge/dsh-0.1.2_~_0.4.x-42618F?style=flat-square">
  <img alt="Free, no API key" src="https://img.shields.io/badge/free-no_API_key-C43A5C?style=flat-square">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-5C7086?style=flat-square">
</p>

<p align="center">
  <a href="README.md">中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="#showcase">Showcase</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#cards--reminders">Cards &amp; Reminders</a> ·
  <a href="#nine-tools">Nine Tools</a> ·
  <a href="#sources--self-heal">Sources &amp; Self-Heal</a> ·
  <a href="#optional-qq">Optional QQ</a> ·
  <a href="#privacy--dev">Privacy &amp; Dev</a>
</p>

---

Forecasts, air quality, reminders, and mood logs, turned into advice shaped by the user’s habits. **Free, no API key, no account** — preferences, reminders, and mood entries stay strictly on the local machine.

> The plugin’s generated user-facing copy is currently in Chinese. This English README documents the full architecture, contracts, and behavior for readers and contributors.

## Lightweight by Design

Built for always-on bots and servers, so it stays deliberately small:

- **Zero extra runtime third-party dependencies**: `package.json` has no `dependencies`; runtime relies only on Node.js built-ins and the host-provided `@deepseek-ai/dsh-tools` peer, bringing no transitive tree.
- **No web UI, no background process**: no ports, no server, no standing background timers (only bounded per-request timeouts); everything lives behind the 9 tools and runs on demand from the host.
- **Heavy modules load lazily**: card / weekly review / usage aggregation and non-active fallback weather sources are dynamically `import()`ed only when actually used, so text-only care never loads the rendering path.
- **Concurrent requests are deduplicated**: identical in-flight weather requests collapse into a single upstream call and are cleaned up as soon as they settle — no standing cache.
- **Minimal disk IO per query**: profile and context files are read once per tool call instead of repeatedly.
- **Data stays on the machine**: preferences, reminders, mood entries, and cards all live under `$DSH_HOME/whale-weather/` — nothing uploaded, no telemetry.

## Showcase

> **Work out what matters first, then say only what is actually useful.**

<p align="center">
  <img src="assets/screenshot-compare.png" width="664" alt="Raw weather data compared with personalized care output">
</p>

<p align="center">
  <sub>Same weather snapshot, two ways to present it: raw API fields on the left, real profile-aware output on the right.</sub>
</p>

For the same day and profile (Hefei · 2026-11-03 20:00 · feels the cold, bikes, sensitive nose), `weather_care` produces:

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

- **Personal thresholds & wording**: nickname, cold/heat sensitivity, commute mode, umbrella habit, and health notes shape both trigger thresholds and phrasing.
- **Time-aware tone**: commute care in the morning, tomorrow’s forecast and rest reminders after dusk — never sunscreen advice at night.
- **No rules dump**: `care_brief` routes through a sensor → judge pipeline that caps output to the top 3 highest-impact signals.
- **Local-only privacy**: profiles live in `$DSH_HOME/whale-weather/profile.json` and are never uploaded; weather lookups send only the city name or coordinates needed.

<details>
<summary>How preferences adjust wording and thresholds</summary>

| Preference | Effect |
| --- | --- |
| `nickname` | Opens with the user’s preferred name |
| `coldSensitive` | Warns on a 3°C drop, triggers keep-warm at ≤8°C, shifts clothing bands by -2°C |
| `heatSensitive` | Heat warning at ≥28°C, shifts clothing bands by +2°C |
| `commute` = `bike` | Rain warns about slippery roads; wind advises against fighting headwinds |
| `commute` = `walk` | Rain warns to watch for puddles |
| `hasUmbrella` = `false` | Rain reminds the user to pack one since they tend to forget |
| `notes` with 鼻 / 咽 / 哮喘 / 过敏 | Triggers mask advice at European AQI ≥41 (instead of ≥61) |

</details>

## Quick Start

### Install

Requires Node.js `^22.19.0` or `>=24.0.0`, and DeepSeek Harness (`dsh`) `0.1.2-rc.1` through `0.4.x` (verified on `0.4.0-rc.1`; the version gate is `<0.5.0-0`, so hosts outside that range are rejected by `engines` and peer dependencies).

```bash
dsh plugin --profile web add dsh-whale-care
```

Restart `dsh` after installing. To track the latest repository code directly:

```bash
dsh plugin --profile web add github:fanyingnie2163663/dsh-whale-care
```

> **About proactive messages**: With `dsh` alone, all 9 tools work immediately, but the plugin does not run background timers on its own. Connecting `qq-bridge` or your own host scheduler enables scheduled daily care, on-time reminders, and alerts.

| Setup | Capabilities | Proactive push? |
| --- | --- | --- |
| `dsh` only | All 9 tools available | No; evaluated only when the agent runs |
| `dsh` + `qq-bridge` / host scheduler | All 9 tools + scheduled wake-ups (allowlist required) | Yes; daily care, reminders, and alert windows follow host config |

### Natural Usage

Start by telling the agent about the user:

```text
Remember: I'm in Hefei, call me A-Ning, I feel the cold, I bike to work, and I have a sensitive nose.
```

Then ask naturally:

```text
Do I need an umbrella today?
What should I wear tomorrow?
Which day this week is coldest?
```

- **Learns your habits naturally (no upfront questionnaire)**: on first use, the agent reads your local profile together with any external impression hints, sees what is still missing, and asks 1–2 weather-relevant follow-ups naturally in chat (e.g., cold sensitivity on a cold snap, commute/umbrella habits on a rainy day) and saves answers as you go.
- **Pinpoint location with map coordinates**: for districts, suburbs, or small towns that global city lookups miss, copy coordinates from Amap / Baidu / Tencent / Google Maps (e.g. `31.8639,117.2808`) and send them directly; the agent will also proactively guide you to share coordinates when needed.
- **City belongs to the user**: without a configured city or coordinates, the plugin states it cannot decide rather than silently guessing a default city. One-off city queries work inline (“Umbrella in Shanghai today?”).
- **Travel without overwriting home**: `travelCity` and `travelUntil` (defaults to 3 days) temporarily override the city and auto-revert when expired, temporarily resolving by city name instead of using home coordinates.
- **Optional morning care**: configure `dailyCare` and optionally `careTime` (`HH:MM`); if `careTime` is unset, the host scheduler uses its routine window.

## Cards & Reminders

### Daily Weather Card & Weekly Review Card

<table align="center">
  <tr>
    <td align="center" width="50%">
      <img src="assets/screenshot-card.png" width="340" alt="Daily weather card">
      <br>
      <sub><b>Daily Weather Card</b> (<code>period: "day"</code>)<br>720×980 SVG · Horizon range bar + today/tomorrow + up to 3 single-line tips</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/screenshot-week.png" width="340" alt="Weekly review card">
      <br>
      <sub><b>Weekly Review Card</b> (<code>period: "week"</code>)<br>Dual-direction ISO week: forecast right (today→Sun), mood left (Mon→today)</sub>
    </td>
  </tr>
</table>

- **Daily Card**: Supports early (`05:30–17:30`) / late (`17:30+` promotes tomorrow into a banner) layouts and `dark` / `light` matte-paper themes (`theme: "dark" | "light"`). Saved to `$DSH_HOME/whale-weather/cards/weather-*.svg` (automatically keeps the latest 50 cards); hosts can convert via `ffmpeg` to PNG.
- **Weekly Review Card**: Aggregates weekly weather extremes, daily mood averages, weekly token usage (preferring `$DSH_HOME/whale-weather/usage.json`, falling back to `$DSH_HOME/.dshw-usage.json`, or omitting the cell cleanly if absent), and remaining weekly reminders. Seven-day temperature curves automatically fall back from 3-day `wttr` to `open-meteo` and `metno`, or gracefully degrade to a range bar if fewer than 4 days are available.

### On-Time Reminders & Mood Tracking

<p align="center">
  <img src="assets/screenshot-reminder.png" width="460" alt="Reminder timeline">
</p>

<p align="center">
  <sub>Two reminder triggers on one timeline: weather conditions evaluated at fire time (e.g., rain ≥40%), and fixed daily/periodic items.</sub>
</p>

- **Unified Reminder Engine (`weather_reminder`)**: Each reminder pairs a schedule, trigger, and message. Supports **daily / weekdays (`days`) / one-off (`date`) / yearly (`yearly`, leap-day `02-29` fires on `02-28` in non-leap years)** schedules, plus 5 weather triggers (`rain`, `tempDrop`, `wind`, `swing`, `aqi`). Deduplicated per day with a 2-hour catch-up window; if weather data is temporarily unavailable, weather reminders stay **unconsumed** for retry rather than being silently dropped.
- **Mood Log & Trend (`weather_mood`)**: Logs explicit user-provided 1–5 scores (1=poor, 5=great; never infers scores automatically). `log` records, `list` shows the last 10 entries, `trend` summarizes recent daily averages; stores up to 500 entries in `mood.json`.

## Nine Tools

| Tool | When to use |
| --- | --- |
| `weather` | Full report: current weather, AQI, 1–7 day forecast, general advice, and alerts |
| `weather_care` | Complete, profile-aware caring message ready to send |
| `care_brief` | Concise brief: up to 3 high-impact priorities plus today’s reminders/festivals |
| `weather_profile` | Read/write city, travel city, coordinates, nickname, sensitivities, commute, umbrella, notes, and daily care |
| `weather_reminder` | Add, list, remove, or evaluate due reminders (daily / weekday / one-off / yearly / weather-triggered) |
| `weather_alert` | Locally estimated severe-weather alerts across 8 categories (deduplicated daily; `peek=true` previews) |
| `weather_card` | Generate 720×980 SVG daily weather card or weekly review card (`dark` / `light` themes) |
| `weather_mood` | Log explicit mood scores (1–5), list recent entries, or summarize multi-day trends |
| `weather_source` | Source self-heal: inspect `status`, `probe` built-in sources, `set` provider order, or `reset` to default |

<details>
<summary>What the detailed report contains (weather tool)</summary>

- Current temperature / feels-like / condition / humidity / wind / visibility, plus European AQI + PM2.5 + 5-tier rating;
- 1–7 day forecast (high/low, condition, rain probability, wind speed; fields unavailable on a fallback like `metno` are cleanly omitted instead of printing `?%`); up to 4 relevant advice lines;
- Ships 40+ Chinese WWO mappings and 20+ MET Norway / WMO mappings.

Sample output (Hefei · 2026-11-03 snapshot):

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
<summary>Profile parameters, travel override & coordinate positioning</summary>

`weather`, `weather_care`, and `care_brief` accept optional `city` and `days` (`1–7` for `weather`, `1–3` for `weather_care` / `care_brief`). `weather_card` accepts `period` (`day` / `week`) and `theme` (`dark` / `light`).

`weather_profile` `patch` fields:

| Field | Description |
| --- | --- |
| `city` | Default city |
| `lat` / `lon` | Decimal coordinates (must be paired) for district/point-level lookup |
| `location` | Pasted coordinate string (e.g. `31.8639,117.2808`), equivalent to setting both `lat` and `lon` |
| `travelCity` / `travelUntil` | Temporary travel city & end date (`YYYY-MM-DD`); auto-reverts after expiration, or pass `""` to clear |
| `nickname` | Preferred name |
| `coldSensitive` / `heatSensitive` | Cold/heat sensitivity flags |
| `commute` | `walk` / `bike` / `transit` / `drive` / `none` |
| `hasUmbrella` | Whether the user carries an umbrella |
| `notes` | Health notes (e.g. 有鼻炎, 哮喘) |
| `dailyCare` / `careTime` | Morning care toggle and `HH:MM` target time (executed by host scheduler) |

**District / point-level coordinates:** Chinese district names (e.g. 蜀山区, 朝阳区) often miss Open-Meteo’s geocoder, so coordinates are the reliable path:

| Source | How to copy |
| --- | --- |
| Amap / Baidu / Tencent Maps | Long-press spot → Details / Share → Copy coordinates (`31.8639,117.2808`) |
| Google Maps / web tools | Right-click → Copy coordinates, or search on latlong.net |

- **Precision note**: Weather model grids span ~1–11 km, so adjacent districts usually differ by 1–2°C and share air-quality cells. Coordinates help most at cell boundaries (suburbs, lakesides, mountains, city edges).
- **Datum offset**: GCJ-02 (Amap/Tencent) and BD-09 (Baidu) offsets of 100–700 m against WGS-84 stay well within a single weather grid cell.

</details>

<details>
<summary>Local severe-weather alert thresholds (weather_alert)</summary>

| Type | Yellow / Orange / Red |
| --- | --- |
| Rainstorm | Precipitation 25 / 50 / 100 mm |
| Gale | Wind 50 / 62 / 75 km/h |
| Heat | High 35 / 37 / 40°C |
| Cold | Low -10 / -20°C (orange / red) |
| Cold wave | 24h drop 8 / 12 / 16°C |
| Thunder · Dust | Condition contains 雷 / 沙尘 (yellow) |
| Fog | Visibility ≤1km yellow, ≤0.5km orange |
| Air pollution | European AQI 60 / 80 / 100 |

Estimated locally from forecast data (not official meteorological warnings); deduplicated to the highest level per type per day.

</details>

## Sources & Self-Heal

Built-in 3-tier keyless weather fallback chain: **`wttr → metno → openmeteo`** (12s per-source timeout, 45s total budget):

| Source | Notes |
| --- | --- |
| `wttr` (default) | wttr.in — richest current fields (rain %, visibility, UV) with 40+ local Chinese mappings; up to 3 days |
| `metno` (default 2nd) | MET Norway Locationforecast 2.0 — globally reachable, keyless, CC BY 4.0, 15-min coordinate cache, up to 7 days (no rain %, visibility, or UV) |
| `openmeteo` | Open-Meteo geocoding + 7-day forecast + hourly air quality (`api.open-meteo.com` may be unreachable on some restricted networks) |
| `custom` | User-supplied `.mjs` module inside `$DSH_HOME/whale-weather/providers/` exporting `fetchWeather` |

<details>
<summary>Source configuration, security boundary & self-heal workflow</summary>

Priority: `DSH_WEATHER_PROVIDER` env > `$DSH_HOME/whale-weather/config.json` > default `wttr`.

```json
{
  "provider": "wttr",
  "fallback": ["metno", "openmeteo"],
  "customModule": "/absolute/path/to/dsh-home/whale-weather/providers/my-provider.mjs"
}
```

- **Custom module path boundary**: `customModule` must be an explicit absolute path (`$DSH_HOME` is not expanded automatically) and is verified via `realpath` to reside strictly inside `$DSH_HOME/whale-weather/providers/`, preventing arbitrary path loading from a writable config directory. Because the module executes as trusted Node.js code with the host’s permissions, this directory check is **not a permission sandbox** — load only admin-trusted modules.
- **Self-heal (`weather_source`)**:
  1. When weather tools report that all sources failed, call `weather_source(action="probe")` to test built-in sources concurrently (8s per source, no new third-party domains);
  2. Call `weather_source(action="set", order=["metno", "wttr", "openmeteo"])` using working sources and retry;
  3. If every source is down, fall back to the host’s safe web search/fetch, **clearly citing the temporary source without inventing numbers**;
  4. `weather_source(action="reset")` restores the default chain. If `DSH_WEATHER_PROVIDER` / `DSH_WEATHER_FALLBACK` env overrides exist, `set` returns an explicit warning.

</details>

<details>
<summary>Optional host impression snapshot (user-context.json)</summary>

The plugin optionally reads `$DSH_HOME/whale-weather/user-context.json` written by companion host plugins (read-only, never required):

- Explicit fields in `profile.json` always take precedence; the snapshot only fills missing commute, cold/heat, and health note fields;
- Snapshots with `version !== 1`, missing `updatedAt`, or older than 7 days are ignored;
- Uses strict keyword extraction and text sanitization (strips control chars and markup), never injecting raw external text directly into messages.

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

## Optional QQ

Only needed if you run the agent through `qq-bridge`; plain `dsh` users can skip this section.

`qq-bridge`’s `qq-chat-v2` preset blocks non-MCP tools unless listed in `SAFE_EXACT`. Add the 9 tool names and restart `dsh`:

```js
const SAFE_EXACT = new Set([
  'ask_user_question', 'todo_write',
  'weather', 'weather_care', 'care_brief', 'weather_profile',
  'weather_reminder', 'weather_alert', 'weather_card', 'weather_mood',
  'weather_source',
])
```

Configure host-side scheduled push via environment variables:

```text
QQ_WEATHER_ALERT_TIMES=07:00,18:00
QQ_WEATHER_ALERT_TARGET=private:123456789
QQ_WEATHER_ALERT_ENABLED=false
```

## Privacy & Dev

### Privacy & Data Attribution

| Purpose | Service | Data Sent |
| --- | --- | --- |
| Weather (primary) | [wttr.in](https://wttr.in) | City name or coordinates (when `lat`/`lon` are set) |
| Weather (fallback) | [MET Norway](https://www.met.no/) | Latitude / longitude |
| Weather (3rd fallback / 7-day weekly fill) | [api.open-meteo.com](https://open-meteo.com) | Latitude / longitude (only when primary/MET Norway fail or weekly card needs 7 days) |
| Geocoding | [geocoding-api.open-meteo.com](https://open-meteo.com) | City name (skipped when coordinates are set) |
| Air quality | [air-quality-api.open-meteo.com](https://open-meteo.com) | Latitude / longitude |

No accounts, API keys, telemetry, or chat logs are transmitted. All upstream services are free and keyless: wttr.in is community-operated and may rate-limit; Open-Meteo’s free tier is for non-commercial use; MET Norway data is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), attributed to Norwegian Meteorological Institute / MET Norway. Plugin code is MIT-licensed.

### Development & Layout

```bash
npm run check                               # TypeScript check + oxlint + offline unit tests
node scripts/demo.mjs                       # Detailed report (reads city from profile.json)
node scripts/demo.mjs 合肥 care             # Caring output demo
node scripts/render-readme-assets.mjs       # Re-render README screenshots and icon PNG
node scripts/smoke-dsh.mjs --require-dsh    # Real-dsh smoke test in an isolated $DSH_HOME (install / tool registration / offline calls)
```

```text
lib/
  index.js              dsh bundle wiring (registers 9 tools)
  tools/*.js            One module per DSH tool
  weather.js            wttr parser, WWO Chinese mappings & detailed formatter
  metno.js              MET Norway fallback: symbol mapping, 15-min cache, 7-day support
  openmeteo.js          Open-Meteo geocoding, 7-day forecast & daily max AQI
  providers.js          Provider chain, timeouts, in-flight dedupe, lazy loading, probing & directory-confined custom modules
  care.js               Care pipeline entry (sensors → judge → voice)
  engine/               3-layer care engine (sensors/weather|care|calendar → judge → voice)
  profile.js            User profile persistence, travel override & validation
  user-context.js       Read-only external impression adapter (7-day TTL)
  reminders.js          Unified reminder engine (schedules, dedupe, weather conditions)
  alerts.js             Local severe-weather estimator (8 categories + daily dedupe)
  festivals.js          Solar/lunar holidays & 2026–2027 24 solar terms
  mood.js               Mood scoring & multi-day trend aggregator
  card.js               Daily weather card SVG (720×980, matte-paper skin)
  card-week.js          Weekly review card SVG (720×980, dual-direction ISO week)
  weekly.js             Pure data aggregator for weekly reviews
  usage.js              Weekly token usage reader (snapshot + local ledger fallback)
  geo.js                Coordinate parsing & local geocoding cache
  store.js              Atomic JSON writes, corrupt-file quarantine & file locks
scripts/                demo.mjs, render-readme-assets.mjs, and smoke-dsh.mjs (real-dsh smoke test)
test/*.test.js          Offline node --test suites (including golden snapshots)
```

<details>
<summary>Roadmap</summary>

- [x] Current weather / forecast / AQI (`wttr → metno → openmeteo` keyless chain)
- [x] Caring phrasing + local profile (nickname, cold/heat, commute, umbrella, notes, travel city, coordinates)
- [x] Unified reminder engine (daily / weekday / one-off / yearly + 5 weather triggers + 2h catch-up)
- [x] Local severe-weather alerts (8 types, yellow/orange/red, daily dedupe)
- [x] Source self-heal (`weather_source` probe / switch / reset + directory-confined custom modules)
- [x] SVG daily weather card & weekly review card (day/night, dark/light, mood trend, token usage)
- [x] Mood log & multi-day trend (`weather_mood`)
- [x] Optional host impression snapshot & `qq-bridge` compatibility
- [ ] Lunar birthdays / dynamic multi-year lunar holiday calculation
- [ ] English user-facing output (i18n)

</details>
