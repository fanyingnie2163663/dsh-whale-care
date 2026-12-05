// 传感器与判断层：只验证「哪些信号会被收上来、谁排在前面」。
import test from 'node:test'
import assert from 'node:assert/strict'
import { collectWeatherSignals } from '../lib/engine/sensors/weather.js'
import { collectCalendarSignals } from '../lib/engine/sensors/calendar.js'
import { judge } from '../lib/engine/judge.js'

const data = {
  place: '合肥',
  now: { temp: 8, humidity: 25 },
  air: { aqi: 160 },
  days: [
    { label: '今天', min: 1, max: 12, rain: 80, wind: 34, hours: { h15: 9 } },
    { label: '明天', min: -3, max: 5, rain: 10, wind: 12 },
  ],
};

test('sensor: 信号来自数据，不编造', () => {
  const topics = collectWeatherSignals(data, { coldSensitive: true }).map((s) => s.topic).sort()
  assert.deepEqual(topics, ['air', 'aqi', 'cold', 'dry', 'rain', 'swing', 'temp-drop', 'wind'].filter((t) => t !== 'air').sort())
})

test('judge: 去重、排序、限量', () => {
  const signals = [
    { topic: 'rain', weight: 80 },
    { topic: 'rain', weight: 60 },
    { topic: 'wind', weight: 50 },
    { topic: 'dry', weight: 20 },
    { topic: 'uv', weight: 10 },
  ]
  const result = judge(signals, { limit: 2 })
  assert.deepEqual(result.chosen.map((s) => s.topic), ['rain', 'wind'])
  assert.equal(result.chosen[0].weight, 80)
  assert.equal(result.rest.length, 2)
})

test('judge: 必须说的事不被挤掉', () => {
  const med = { topic: 'med', weight: 0, hint: '吃药' }
  const result = judge([{ topic: 'rain', weight: 90 }], { limit: 0, must: [med] })
  assert.deepEqual(result.chosen, [med])
})

test('sensor: null 字段不当作 0°C 或 0% 湿度', () => {
  const topics = collectWeatherSignals({
    place: '合肥',
    now: { temp: 18, humidity: null },
    air: { aqi: null },
    days: [{ label: '今天', min: null, max: 20, rain: null, wind: null }],
  }).map((s) => s.topic)
  assert.deepEqual(topics, [])
})

test('sensor: 欧洲 AQI 口径（普通 ≥61 / 鼻炎敏感 ≥41）', () => {
  const base = { place: '合肥', now: { temp: 20, humidity: 55 }, days: [{ label: '今天', min: 15, max: 22, rain: 0, wind: 10 }] }
  assert.ok(!collectWeatherSignals({ ...base, air: { aqi: 45 } }, {}).some((s) => s.topic === 'aqi'))
  assert.ok(collectWeatherSignals({ ...base, air: { aqi: 45 } }, { notes: '有鼻炎' }).some((s) => s.topic === 'aqi'))
  assert.ok(collectWeatherSignals({ ...base, air: { aqi: 65 } }, {}).some((s) => s.topic === 'aqi'))
})

test('sensor: care_brief 结合偏好、风级、雪雾与节气贴士', () => {
  const bikeSnowFog = collectWeatherSignals(
    {
      place: '合肥',
      now: { temp: 2, humidity: 65, visibility: 0.8, desc: '雾' },
      days: [
        { label: '今天', min: 0, max: 8, desc: '小雪', rain: 30, wind: 34 },
        { label: '明天', min: -1, max: 5, desc: '阴', rain: 10, wind: 10 },
      ],
    },
    { commute: 'bike', coldSensitive: true },
  )
  const byTopic = new Map(bikeSnowFog.map((s) => [s.topic, s]))
  assert.ok(byTopic.get('rain')?.text.includes('小雪'))
  assert.ok(byTopic.get('rain')?.hint.includes('改公交'))
  assert.ok(byTopic.get('wind')?.text.includes('5 级风'))
  assert.ok(byTopic.get('wind')?.hint.includes('逆风'))
  assert.ok(byTopic.get('temp-drop')?.hint.includes('你怕冷'))
  assert.ok(byTopic.get('fog')?.text.includes('0.8km'))

  const term = collectCalendarSignals({ now: new Date(2026, 10, 7, 9, 0) })
  assert.equal(term.length, 1)
  assert.ok(term[0].hint.includes('入冬'))

  const thinFogRoundWind = collectWeatherSignals({
    place: '合肥',
    now: { temp: 12, visibility: 10, desc: '薄雾' },
    days: [{ label: '今天', min: 8, max: 16, desc: '薄雾', rain: 0, wind: 38.6 }],
  })
  const tfMap = new Map(thinFogRoundWind.map((s) => [s.topic, s]))
  assert.equal(tfMap.get('fog')?.text, '今天有雾')
  assert.ok(tfMap.get('wind')?.text.includes('6 级风（39km/h）'))
  assert.equal(tfMap.get('wind')?.hint, '风大，围巾戴上')

  const warmWind = collectWeatherSignals({
    place: '合肥',
    now: { temp: 22, desc: '晴' },
    days: [{ label: '今天', min: 18, max: 26, desc: '晴', rain: 0, wind: 32 }],
  })
  assert.equal(warmWind.find((s) => s.topic === 'wind')?.hint, '风大，出门注意防风')
})
