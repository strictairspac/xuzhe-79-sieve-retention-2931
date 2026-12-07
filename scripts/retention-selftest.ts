/**
 * 留样台账纯内核自检（不依赖浏览器）。
 * 运行：tsx scripts/retention-selftest.ts
 * 覆盖：分配评分、并发单份签发、幂等重试不重复扣料、
 *       未拆封归还 / 拆封耗用、复称曲线来源、签发凭证与原称量留存。
 */
import assert from 'node:assert/strict'
import {
  createSeedState,
  reduceRetention,
  GROUPS,
  RETENTION_PARAMETERS,
  closurePercent,
} from '../src/domain/retention'
import type {
  RetentionAction,
  RetentionState,
  Outcome,
} from '../src/domain/retention'

let passed = 0
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn())
    .then(() => {
      passed += 1
      console.log(`  ✓ ${name}`)
    })
    .catch(error => {
      console.error(`  ✗ ${name}`)
      console.error(error instanceof Error ? error.stack : error)
      process.exitCode = 1
      throw error
    })
}

/** 与浏览器 retentionStore 同构的串行化内存台账（promise 链 + 纯归约）。 */
class MemoryLedger {
  state: RetentionState
  private chain: Promise<unknown> = Promise.resolve()
  constructor(state?: RetentionState) {
    this.state = state ?? createSeedState('2026-12-07T10:30:00+08:00')
  }
  dispatch(action: RetentionAction): Promise<Outcome> {
    const task = this.chain.then(() => {
      const reduced = reduceRetention(this.state, action)
      if (reduced.outcome.changed) this.state = reduced.state
      return reduced.outcome
    })
    this.chain = task.catch(() => undefined)
    return task
  }
  submit(key: string, group: 'jia' | 'yi', id = 'req-' + key) {
    return this.dispatch({
      type: 'SUBMIT',
      at: '2026-12-07T10:40:00+08:00',
      tabId: 'tab-' + key,
      requestId: id,
      requestKey: key,
      applicant: group === 'yi' ? '陈砚助教' : '林洲助教',
      group,
    })
  }
  cancel(id: string) {
    return this.dispatch({ type: 'CANCEL', at: '2026-12-07T10:42:00+08:00', requestId: id })
  }
  open(id: string) {
    return this.dispatch({ type: 'OPEN', at: '2026-12-07T10:45:00+08:00', requestId: id })
  }
  saveReweigh(requestId: string, id = 'RW-TEST-1') {
    return this.dispatch({
      type: 'SAVE_REWEIGH',
      at: '2026-12-07T10:50:00+08:00',
      reweighId: id,
      requestId,
      layers: GROUPS.yi.reweighLayers!,
      parameters: { ...RETENTION_PARAMETERS },
    })
  }
  certify(id = 'CERT-TEST-1', note = '乙组复称计分；甲组原称超差暂定交接') {
    return this.dispatch({ type: 'CERTIFY', at: '2026-12-07T10:55:00+08:00', certificateId: id, by: '复核员', note })
  }
}

async function main() {
  console.log('retention core self-test')

  await test('裁定规则确定性地判给乙组，评分 3.50 vs 5.00，两组原称均超差', () => {
    const state = createSeedState('2026-12-07T10:30:00+08:00')
    assert.equal(state.decision?.winner, 'yi')
    assert.equal(state.decision?.scores.jia, 3.5)
    assert.equal(state.decision?.scores.yi, 5)
    assert.ok(Math.abs(closurePercent(GROUPS.jia.layers, 500) + 1.96) < 1e-9)
    assert.ok(Math.abs(closurePercent(GROUPS.yi.layers, 500) - 1.02) < 1e-9)
    assert.ok(Math.abs(closurePercent(GROUPS.yi.reweighLayers!, 500) + 0.3) < 1e-6)
    assert.equal(state.stock, 1)
  })

  await test('同一幂等键重试只产生一张单、只扣一次料', async () => {
    const ledger = new MemoryLedger()
    const first = await ledger.submit('key-same', 'yi', 'req-first')
    assert.equal(first.code, 'issued')
    assert.equal(ledger.state.stock, 0)
    // 模拟重试时存储层重新生成 requestId，但 requestKey 不变
    const retry = await ledger.submit('key-same', 'yi', 'req-retry-different-id')
    assert.equal(retry.code, 'deduplicated')
    assert.equal(retry.requestId, 'req-first')
    assert.equal(ledger.state.requests.length, 1)
    assert.equal(ledger.state.stock, 0)
    assert.equal(ledger.state.audit.filter(e => e.type === 'issue').length, 1)
  })

  await test('20 个不同键并发提交（乙组）：恰好一份签发，其余库存竞争失败', async () => {
    const ledger = new MemoryLedger()
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, (_, i) => ledger.submit('race-yi-' + i, 'yi', 'req-race-' + i)),
    )
    const issued = outcomes.filter(o => o.code === 'issued')
    const lost = outcomes.filter(o => o.code === 'rejected-out-of-stock')
    assert.equal(issued.length, 1)
    assert.equal(lost.length, 19)
    assert.equal(ledger.state.stock, 0)
    assert.equal(ledger.state.requests.filter(r => r.status === 'issued').length, 1)
    assert.equal(ledger.state.audit.filter(e => e.type === 'issue').length, 1)
    assert.equal(ledger.state.audit.filter(e => e.type === 'reject').length, 19)
    // 物料平衡：初始 1 = 在库 0 + 已签未拆 1
    assert.equal(ledger.state.stock + ledger.state.requests.filter(r => r.status === 'issued').length, 1)
  })

  await test('无裁定状态下甲乙混合并发同样只有一份出库（纯库存竞争）', async () => {
    const seeded = createSeedState('2026-12-07T10:30:00+08:00')
    const noDecision: RetentionState = { ...seeded, decision: null, audit: [], seq: 0 }
    const ledger = new MemoryLedger(noDecision)
    const outcomes = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        ledger.submit('mix-' + i, i % 2 === 0 ? 'jia' : 'yi', 'req-mix-' + i),
      ),
    )
    assert.equal(outcomes.filter(o => o.code === 'issued').length, 1)
    assert.equal(ledger.state.stock, 0)
    assert.equal(ledger.state.requests.filter(r => r.status === 'issued').length, 1)
  })

  await test('裁定闸门：甲组申请被 policy 拦截且不扣库存，乙组随后正常签发', async () => {
    const ledger = new MemoryLedger()
    const jia = await ledger.submit('key-jia', 'jia', 'req-jia')
    assert.equal(jia.code, 'rejected-policy')
    assert.equal(ledger.state.stock, 1)
    assert.equal(ledger.state.requests[0].rejectReason, 'policy')
    const yi = await ledger.submit('key-yi', 'yi', 'req-yi')
    assert.equal(yi.code, 'issued')
    assert.equal(ledger.state.stock, 0)
  })

  await test('未拆封撤领归还库存；重复撤领与拆后撤领均被拒绝；拆封不可归还', async () => {
    const ledger = new MemoryLedger()
    const issued = await ledger.submit('key-flow', 'yi', 'req-flow')
    const id = issued.requestId!
    const cancelled = await ledger.cancel(id)
    assert.equal(cancelled.code, 'cancelled')
    assert.equal(ledger.state.stock, 1)
    assert.equal(ledger.state.requests.find(r => r.id === id)?.status, 'cancelled')
    const againCancel = await ledger.cancel(id)
    assert.equal(againCancel.code, 'already-cancelled')
    const openAfterCancel = await ledger.open(id)
    assert.equal(openAfterCancel.ok, false)

    const reissue = await ledger.submit('key-flow-2', 'yi', 'req-flow-2')
    assert.equal(reissue.code, 'issued')
    const opened = await ledger.open('req-flow-2')
    assert.equal(opened.code, 'opened')
    const cancelAfterOpen = await ledger.cancel('req-flow-2')
    assert.equal(cancelAfterOpen.ok, false)
    assert.match(cancelAfterOpen.message, /拆封|耗用/)
    const openAgain = await ledger.open('req-flow-2')
    assert.equal(openAgain.code, 'already-opened')
    // 拆封不回补库存
    assert.equal(ledger.state.stock, 0)
    assert.equal(ledger.state.requests.find(r => r.id === 'req-flow-2')?.status, 'consumed')
  })

  await test('撤领后用旧幂等键重试仍命中已归还单，不会二次扣料', async () => {
    const ledger = new MemoryLedger()
    await ledger.submit('key-return-retry', 'yi', 'req-rr')
    await ledger.cancel('req-rr')
    assert.equal(ledger.state.stock, 1)
    const retry = await ledger.submit('key-return-retry', 'yi', 'req-rr-newid')
    assert.equal(retry.code, 'deduplicated')
    assert.equal(retry.requestId, 'req-rr')
    assert.equal(ledger.state.stock, 1)
    assert.equal(ledger.state.requests.length, 1)
  })

  await test('完整链路：拆封→复称→签发，凭证区分复称/原称且原始称量完整内嵌', async () => {
    const ledger = new MemoryLedger()
    const issued = await ledger.submit('key-full', 'yi', 'req-full')
    await ledger.open(issued.requestId!)
    const saved = await ledger.saveReweigh(issued.requestId!)
    assert.equal(saved.code, 'saved')
    const reweigh = ledger.state.reweighs[0]
    assert.equal(reweigh.result.headline, '筛分数据可交接')
    assert.ok(reweigh.result.metrics.some(m => m.label === '质量闭合偏差' && m.value === '-0.3%'))

    const certOutcome = await ledger.certify()
    assert.equal(certOutcome.code, 'certified')
    const cert = ledger.state.certificates[0]
    assert.ok(cert)
    assert.equal(cert.groups.length, 2)
    const jia = cert.groups.find(g => g.group === 'jia')!
    const yi = cert.groups.find(g => g.group === 'yi')!
    assert.equal(jia.disposition, 'flagged-original')
    assert.equal(jia.original.provenance, 'original')
    assert.equal(jia.original.runId, 'ORIG-JIA')
    assert.equal(jia.reweigh, undefined)
    assert.equal(yi.disposition, 'official-reweigh')
    assert.equal(yi.original.provenance, 'original')
    assert.equal(yi.original.runId, 'ORIG-YI')
    assert.ok(yi.reweigh)
    assert.equal(yi.reweigh!.provenance, 'reweigh')
    assert.equal(yi.reweigh!.runId, 'RW-TEST-1')
    assert.match(jia.mark, /暂定交接/)
    assert.match(yi.reweigh!.mark, /正式计分曲线/)
    const json = JSON.stringify(cert)
    assert.ok(json.includes('RW-TEST-1'))
    assert.ok(json.includes('"gross":180.8')) // 甲组原始毛重仍在凭证中
    assert.ok(json.includes('"gross":143.8')) // 乙组原称底盘毛重
    assert.equal(cert.fulfillment.requestId, 'req-full')
    assert.equal(cert.fulfillment.seal, 'opened')
  })

  await test('未复称不能签发；签发说明不能为空', async () => {
    const ledger = new MemoryLedger()
    const issued = await ledger.submit('key-norew', 'yi', 'req-norew')
    await ledger.open(issued.requestId!)
    const noNote = await ledger.dispatch({
      type: 'CERTIFY', at: 't', certificateId: 'CERT-X', by: '复核员', note: '   ',
    })
    assert.equal(noNote.ok, false)
    const noReweigh = await ledger.certify('有说明但没复称')
    assert.equal(noReweigh.ok, false)
    assert.match(noReweigh.message, /复称/)
    assert.equal(ledger.state.certificates.length, 0)
  })

  await test('归约不修改输入状态（纯函数性）', () => {
    const before = createSeedState('2026-12-07T10:30:00+08:00')
    const snapshot = JSON.stringify(before)
    reduceRetention(before, {
      type: 'SUBMIT', at: 't', tabId: 't', requestId: 'r1', requestKey: 'k',
      applicant: '陈砚助教', group: 'yi',
    })
    assert.equal(JSON.stringify(before), snapshot)
  })

  await test('RESET 恢复初始场景（库存 1、裁定乙组、清空单据）', async () => {
    const ledger = new MemoryLedger()
    await ledger.submit('key-reset', 'yi', 'req-reset')
    await ledger.dispatch({ type: 'RESET', at: '2026-12-07T11:00:00+08:00' })
    assert.equal(ledger.state.stock, 1)
    assert.equal(ledger.state.requests.length, 0)
    assert.equal(ledger.state.decision?.winner, 'yi')
  })

  console.log(`\nALL ${passed} TEST GROUPS PASSED`)
}

main().catch(() => process.exit(1))
