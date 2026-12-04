// 接线冒烟：9 个工具都必须注册上，且名字不能变（宿主提示词和 SAFE_EXACT 都按名字认）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, name, inject } from '../lib/index.js'

test('plugin wiring', () => {
  assert.equal(name, 'whale-care')
  assert.deepEqual(inject, ['tools'])
  const registered = []
  apply({ tools: { register: (tool) => registered.push(tool) } })
  assert.deepEqual(registered.map((t) => t.name).sort(), [
    'care_brief',
    'weather',
    'weather_alert',
    'weather_card',
    'weather_care',
    'weather_mood',
    'weather_profile',
    'weather_reminder',
    'weather_source',
  ])
  for (const tool of registered) {
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 20, tool.name + ' 要有像样的描述')
    assert.equal(typeof tool.execute, 'function')
  }

  // 写状态工具：action 必须收口到 enum，且不能声明成并发安全（2026-11-28 审查 P2）
  const byName = new Map(registered.map((tool) => [tool.name, tool]))
  assert.deepEqual(byName.get('weather_reminder').parameters.properties.action.enum, ['add', 'list', 'remove', 'due'])
  assert.deepEqual(byName.get('weather_mood').parameters.properties.action.enum, ['log', 'list', 'trend'])
  assert.deepEqual(byName.get('weather_profile').parameters.properties.action.enum, ['get', 'set'])
  assert.deepEqual(byName.get('weather_source').parameters.properties.action.enum, ['status', 'probe', 'set', 'reset'])
  assert.equal(byName.get('weather_reminder').isConcurrencySafe({ action: 'due' }), false)
  assert.equal(byName.get('weather_alert').isConcurrencySafe({}), false)
  assert.equal(byName.get('weather_source').isConcurrencySafe({}), false)
  assert.equal(byName.get('weather_mood').isConcurrencySafe({ action: 'list' }), false)
  assert.equal(byName.get('weather_profile').isConcurrencySafe({ action: 'get' }), false)

  // schema 与运行时口径一致（2026-11-28 审查 P3）
  assert.deepEqual(byName.get('weather').parameters.properties.days.enum, [1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(byName.get('weather_reminder').parameters.properties.days.items.enum, [1, 2, 3, 4, 5, 6, 7])
  assert.ok(byName.get('weather_reminder').parameters.properties.time.description.includes('HH:MM'))
  assert.ok(byName.get('weather_profile').parameters.properties.patch.properties.careTime.description.includes('HH:MM'))
  assert.ok(byName.get('care_brief').description.includes('节日/节气计入其中'))
})
