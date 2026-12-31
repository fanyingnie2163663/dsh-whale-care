// weather_mood：情绪打分与趋势
import { defineTool } from '@deepseek-ai/dsh-tools';
import { addMood, loadMoods, moodTrend, moodSummary, describeMood } from '../mood.js';
import { TEXT_OUT } from './shared.js';

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'weather_mood',
    description: '记录和回看用户主动表达的情绪评分（1=很差，5=很好），严禁推断或替用户打分。用户明确给出分数或认可你确认的分数后用 action=log（可附 note）；只说“好累/开心/有点烦”但没给分数时先温和询问，不要自行打分。action=list 看最近 10 条，action=trend 看近期走势与均分；回复趋势时贴合对方状态自然回应，不必生硬逐行念流水账。',
    parameters: {
      action: { type: 'string', required: true, enum: ['log', 'list', 'trend'], description: 'log 记录 / list 最近记录 / trend 趋势' },
      score: { type: 'integer', description: 'action=log 时的分数：1~5（1=很差，5=很好）' },
      note: { type: 'string', description: 'action=log 时的备注，如「加班到十点」' },
      days: { type: 'integer', description: 'action=trend 的回看天数，默认 14' },
    },
    output: TEXT_OUT,
    host: 'independent',
    // 读改写 mood.json：不能声明成并发安全（2026-11-28 审查 P2）
    isConcurrencySafe: () => false,
    async execute(args) {
      const action = String(args?.action ?? 'log').toLowerCase();
      if (!['log', 'list', 'trend'].includes(action)) {
        throw new Error(`action 必须是 log / list / trend（收到「${args?.action ?? ''}」）`);
      }
      if (action === 'log') {
        const entry = await addMood({ score: args?.score, note: args?.note });
        const summary = moodSummary(moodTrend(await loadMoods()));
        return { text: `记下了：${describeMood(entry)}。${summary}` };
      }
      const entries = await loadMoods();
      if (action === 'trend') {
        const days = Math.max(1, Math.min(90, Number(args?.days) || 14));
        const trend = moodTrend(entries, { days });
        if (!trend.length) return { text: `最近 ${days} 天还没有情绪记录。` };
        const lines = trend.map((d) => `${d.date} ${d.avg} 分${d.count > 1 ? `（${d.count} 次）` : ''}`);
        return { text: `${moodSummary(trend, { days })}\n${lines.join('\n')}` };
      }
      if (!entries.length) return { text: '还没有情绪记录。' };
      const recent = entries.slice(-10).reverse();
      return { text: recent.map(describeMood).join('\n') };
    },
  }));
}
