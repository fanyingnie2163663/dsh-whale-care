import test from 'node:test'
import nodeAssert from 'node:assert/strict'
import { makeChecker } from './harness.js'

// 离线单测：存储层的原子写与坏文件隔离（2026-11-28 审查 P1-2 的回归）。
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { readJson, writeJson, withFileLock } = await import('../lib/store.js')

const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-whale-care-store-'))
const file = path.join(dir, 'state.json')

const { ok: assert, total } = makeChecker()

test('store', async () => {
  // 文件不存在 → 默认值（不抛错、不落盘）
  assert((await readJson(file, { items: [] })).items.length === 0, '文件不存在时返回默认值')
  assert(readdirSync(dir).length === 0, '只读不产生文件')

  // 原子写：内容可读回，且不留临时文件
  await writeJson(file, { items: [{ id: 'a' }] })
  assert((await readJson(file, null)).items[0].id === 'a', '写后能读回')
  assert(!readdirSync(dir).some((name) => name.endsWith('.tmp')), '写完成不留临时文件')

  // 覆盖写：旧内容整体替换
  await writeJson(file, { items: [{ id: 'b' }, { id: 'c' }] })
  const after = await readJson(file, null)
  assert(after.items.length === 2 && after.items[1].id === 'c', '覆盖写后是完整新内容')
  assert(readdirSync(dir).includes('state.json.bak'), '覆盖前留下 .bak 备份')

  // 坏文件：隔离成 .corrupt-*，返回默认值，原始内容保留
  writeFileSync(file, '{ broken', 'utf8')
  const recovered = await readJson(file, { items: [] })
  assert(recovered.items.length === 0, '坏 JSON 返回默认值（不抛错）')
  const quarantined = readdirSync(dir).filter((name) => name.startsWith('state.json.corrupt-'))
  assert(quarantined.length === 1, '坏文件被隔离保留')
  assert(readFileSync(path.join(dir, quarantined[0]), 'utf8') === '{ broken', '隔离文件保留原始内容')

  // 坏文件隔离后仍可正常写
  await writeJson(file, { items: [{ id: 'd' }] })
  assert((await readJson(file, null)).items[0].id === 'd', '坏文件隔离后可以重新写')

  // bestEffort：缓存类文件解析失败只告警
  const cache = path.join(dir, 'cache.json')
  writeFileSync(cache, 'nope', 'utf8')
  assert((await readJson(cache, { items: {} }, { bestEffort: true })).items !== undefined, 'bestEffort 读坏缓存返回默认值')

  // withFileLock：同一文件的读改写串行执行（不交错）
  const order = []
  const first = withFileLock(file, async () => {
    order.push('a-start')
    await new Promise((resolve) => setTimeout(resolve, 20))
    order.push('a-end')
  })
  const second = withFileLock(file, async () => {
    order.push('b-start')
    order.push('b-end')
  })
  await Promise.all([first, second])
  assert(order.join(',') === 'a-start,a-end,b-start,b-end', '同一文件的读改写串行执行')

  nodeAssert.equal(total(), 12, '断言总数 12')
})
