// weather_source：天气源自救工具——探活 / 切换 / 重置。
// 逻辑都在 lib/providers.js；这里只负责把结果说给 agent，并给出可复制的下一步。
import { defineTool } from '@deepseek-ai/dsh-tools';
import { loadProviderConfig, probeProviders, providersConfigPath, resetProviderChain, setProviderChain } from '../providers.js';
import { readJson } from '../store.js';
import { TEXT_OUT, resolvePlace } from './shared.js';

const PREFERRED = ['wttr', 'metno', 'openmeteo', 'custom'];
const DEFAULT_ORDER = ['wttr', 'metno', 'openmeteo'];

/** 把 { provider, fallback } 说成可读的链。 */
function chainText(chain) {
  const names = [chain && chain.provider, ...(Array.isArray(chain && chain.fallback) ? chain.fallback : [])].filter(Boolean);
  return names.length ? names.join(' → ') : '（空）';
}

/** 当前进程里的 env 覆盖项（为空表示没有覆盖）。 */
function envLines() {
  const lines = [];
  if (process.env.DSH_WEATHER_PROVIDER) lines.push('DSH_WEATHER_PROVIDER=' + process.env.DSH_WEATHER_PROVIDER);
  if (process.env.DSH_WEATHER_FALLBACK) lines.push('DSH_WEATHER_FALLBACK=' + process.env.DSH_WEATHER_FALLBACK);
  return lines;
}

function envWarnText(envWarnings) {
  return Array.isArray(envWarnings) && envWarnings.length ? '\n注意：' + envWarnings.join('\n') : '';
}

/** action=status：当前链、来源、customModule、env 覆盖。 */
async function statusText() {
  // 只读一次 config.json：raw 同时用于判断来源，并传给 loadProviderConfig 复用，避免重复读盘
  const raw = await readJson(providersConfigPath(), null);
  const cfg = await loadProviderConfig(raw);
  const hasFileChain = raw && typeof raw === 'object' && !Array.isArray(raw) && (raw.provider || raw.fallback);
  const env = envLines();
  const source = env.length ? '环境变量' : (hasFileChain ? 'config.json' : '默认');
  const lines = [
    '天气源状态',
    '当前生效链：' + chainText({ provider: cfg.provider, fallback: cfg.fallback }) + '（来源：' + source + '）',
    '默认链：' + DEFAULT_ORDER.join(' → '),
    'customModule：' + (cfg.customModule || '未配置（custom 不可用）'),
    '配置文件：' + providersConfigPath(),
  ];
  if (env.length) lines.push('环境变量覆盖：' + env.join('，') + '（压过 config，切换后不会立即生效）');
  lines.push('下一步：action="probe" 看哪个源可用；action="set" + order 切过去；action="reset" 恢复默认。');
  return lines.join('\n');
}

/** action=probe：逐源输出可用性/延迟/样温，并给出建议链。 */
async function probeText(cityArg, signal) {
  const { city, lat, lon } = await resolvePlace(cityArg);
  const probe = await probeProviders(city, { lat, lon, days: 1, signal });
  const lines = ['天气源探活（' + city + '）', '当前链：' + chainText(probe.chain)];
  for (const result of probe.results) {
    if (result.skipped) {
      lines.push('⏭️ ' + result.name + '：未配置（跳过）');
      continue;
    }
    if (result.ok) {
      const sample = result.sample && result.sample.temp != null
        ? ' · 样温 ' + result.sample.temp + '°C' + (result.sample.desc ? ' ' + result.sample.desc : '')
        : '';
      lines.push('✅ ' + result.name + '：' + result.ms + 'ms' + sample);
    } else {
      lines.push('❌ ' + result.name + '：' + (result.error || '失败'));
    }
  }
  const available = probe.results
    .filter((r) => r.ok && !r.skipped)
    .map((r) => r.name)
    .sort((a, b) => {
      const ai = PREFERRED.indexOf(a);
      const bi = PREFERRED.indexOf(b);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
  lines.push('');
  if (available.length) {
    lines.push('建议：weather_source(action="set", order=[' + available.map((n) => '"' + n + '"').join(', ') + '])，然后重试 weather / weather_care。');
    lines.push('（wttr 不可用时 metno 是默认第二顺位；切过去后卡片会少降雨概率/能见度，属正常降级。）');
  } else {
    lines.push('全部不可用：先 action="reset" 恢复默认再试一次；仍失败就用宿主的安全联网搜索/抓取临时查真实天气，注明来源和「临时来源」，不要编造数字。');
  }
  if (probe.env.provider || probe.env.fallback) {
    const names = [probe.env.provider ? 'DSH_WEATHER_PROVIDER' : '', probe.env.fallback ? 'DSH_WEATHER_FALLBACK' : ''].filter(Boolean);
    lines.push('注意：检测到环境变量覆盖（' + names.join(' / ') + '），set 只改 config，本轮仍按环境变量取源。');
  }
  return lines.join('\n');
}

/** action=set：写 provider/fallback，返回切换前后与 env 警告。 */
async function setText(order) {
  const result = await setProviderChain(order);
  const lines = [
    '天气源已切换：' + chainText(result.before) + ' → ' + chainText(result.after),
    '现在可以直接重试 weather / weather_care。',
  ];
  return lines.join('\n') + envWarnText(result.envWarnings);
}

/** action=reset：恢复默认链。 */
async function resetText() {
  const result = await resetProviderChain();
  return '天气源已恢复默认：' + DEFAULT_ORDER.join(' → ') + '（切换前：' + chainText(result.before) + '）' + envWarnText(result.envWarnings);
}

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'weather_source',
    description: '内部天气源自救工具：探活内置源（wttr / metno / openmeteo / 已配置 custom）、切换顺序或恢复默认链。仅当 weather / weather_care / care_brief 报“所有天气源都失败了”时调用：先 action=probe 看可用源，再 action=set 切过去重试；全挂时再使用宿主安全联网搜索临时查询。正常对话无需向用户展示探活细节；若使用了临时联网来源，需明确注明“临时来源”。action 不传默认 status。',
    parameters: {
      action: { type: 'string', enum: ['status', 'probe', 'set', 'reset'], description: 'status 当前链 / probe 探活 / set 切换（配合 order）/ reset 恢复默认；不传默认 status' },
      order: { type: 'array', description: 'action=set 时的源顺序，如 ["metno","wttr","openmeteo"]；只允许内置源与已配置 custom', items: { type: 'string' } },
      city: { type: 'string', description: 'action=probe 要探活的城市；不传用 profile 里的默认城市' },
    },
    output: TEXT_OUT,
    host: 'independent',
    // 会写 config.json：不能声明成并发安全
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const action = String(args?.action ?? 'status').toLowerCase();
      if (action === 'status') return { text: await statusText() };
      if (action === 'probe') return { text: await probeText(args?.city, exec?.signal) };
      if (action === 'set') {
        if (!Array.isArray(args?.order) || !args.order.length) {
          throw new Error('action=set 需要 order，例如 ["metno","wttr","openmeteo"]');
        }
        return { text: await setText(args.order) };
      }
      if (action === 'reset') return { text: await resetText() };
      throw new Error('action 必须是 status / probe / set / reset（收到「' + (args?.action ?? '') + '」）');
    },
  }));
}
