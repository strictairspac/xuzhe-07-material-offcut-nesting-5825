import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addManualReceipt,
  applyReview,
  createSeedLedger,
  ensureLedger,
  groupKeyOf,
  importReceipts,
  nextReceiptNo,
  pickRecut,
  reconcile,
  DEMO_CONFLICT_KEY,
  DEMO_ORDER_A,
  DEMO_ORDER_B,
  type ReceiptDraft,
  type ReceiptLedger,
} from '../src/domain/receipts.ts'

const NOW = '2026-12-03T11:00:00.000Z'

function batch(ledger: ReceiptLedger, id: string) {
  const found = ledger.staged.find(item => item.id === id)
  assert.ok(found, `batch ${id} exists`)
  return found
}

function importBatch(ledger: ReceiptLedger, id: string) {
  const target = batch(ledger, id)
  return importReceipts(ledger, target.receipts, {
    kind: 'batch',
    sourceLabel: target.label,
    tableId: target.tableId,
    now: NOW,
  })
}

function orderQualified(ledger: ReceiptLedger, orderId: string) {
  return reconcile(ledger).lines
    .filter(line => line.order.id === orderId)
    .reduce((sum, line) => sum + line.qualified, 0)
}

test('种子台账包含两张签发单、9 个签发件和三个离线批次', () => {
  const ledger = createSeedLedger()
  const summary = reconcile(ledger).summary
  assert.equal(ledger.orders.length, 2)
  assert.equal(summary.orderCount, 2)
  assert.equal(summary.issuedPieces, 9)
  assert.equal(ledger.staged.length, 3)
  assert.equal(ledger.receipts.length, 0)
  assert.equal(DEMO_CONFLICT_KEY, groupKeyOf(DEMO_ORDER_A, 'WO-A01', '1'))
  assert.equal(nextReceiptNo(ledger, 'saw-1'), 'HD-A-006')
  assert.equal(nextReceiptNo(ledger, 'saw-2'), 'HD-B-006')
})

test('完整业务链：合并去重 → 冲突挂起 → 报废发补切 → 领工 → 相反回单暂停 → 复核封顶 1 件', () => {
  let ledger = createSeedLedger()

  // 第一步：一号台批次导入 4 张
  const firstA = importBatch(ledger, 'BATCH-A-0840')
  ledger = firstA.ledger
  assert.equal(firstA.added.length, 4)
  assert.equal(firstA.duplicates.length, 0)
  assert.equal(ledger.receipts.length, 4)

  // 第二步：同批重试，全部幂等跳过，计件不变
  const retryA = importBatch(ledger, 'BATCH-A-0840')
  ledger = retryA.ledger
  assert.equal(retryA.added.length, 0)
  assert.equal(retryA.duplicates.length, 4)
  assert.equal(ledger.receipts.length, 4)
  assert.equal(ledger.merges[0].duplicates, 4)

  // 第三步：二号台批次导入 5 张（含同件报废冲突与跨单 WO-A01）
  const firstB = importBatch(ledger, 'BATCH-B-0910')
  ledger = firstB.ledger
  assert.equal(firstB.added.length, 5)
  assert.equal(ledger.receipts.length, 9)

  let view = reconcile(ledger)
  let conflict = view.groups.find(group => group.key === DEMO_CONFLICT_KEY)!
  assert.ok(conflict)
  assert.equal(conflict.phase, 'suspended')
  assert.equal(conflict.held, true)
  assert.equal(conflict.qualifiedCount, 0)
  assert.equal(conflict.conflict, true)

  // 冲突件不计完工，其余 7 个已回单件照常记合格
  assert.equal(view.summary.suspended, 1)
  assert.equal(view.summary.qualified, 7)
  assert.equal(orderQualified(ledger, DEMO_ORDER_A), 3)
  assert.equal(orderQualified(ledger, DEMO_ORDER_B), 4)

  // 零件按当初签发的单分别记工：B 单的 WO-A01-1 与 A 单冲突件互不影响
  const bCross = view.lines.find(line => line.order.id === DEMO_ORDER_B && line.line.partId === 'WO-A01')!
  assert.equal(bCross.groups.length, 1)
  assert.equal(bCross.groups[0].phase, 'normal')
  assert.equal(bCross.qualified, 1)
  const aA01 = view.lines.find(line => line.order.id === DEMO_ORDER_A && line.line.partId === 'WO-A01')!
  assert.equal(aA01.groups.length, 2) // 签发 2 件，第 2 件待回单
  assert.equal(aA01.qualified, 0)

  // 第五步：复核确认报废 → 自动签发补切
  const reviewScrap = applyReview(ledger, DEMO_CONFLICT_KEY, 'scrap', '崩边属实，报废。', '复核员', NOW)
  assert.equal(reviewScrap.error, '')
  ledger = reviewScrap.ledger!
  assert.ok(reviewScrap.recut)
  assert.equal(reviewScrap.recut!.status, 'issued')
  assert.equal(reviewScrap.review!.recutId, reviewScrap.recut!.id)

  view = reconcile(ledger)
  conflict = view.groups.find(group => group.key === DEMO_CONFLICT_KEY)!
  assert.equal(conflict.phase, 'recutting')
  assert.equal(conflict.scrapCount, 1)
  assert.equal(conflict.qualifiedCount, 0)
  assert.equal(view.summary.recutIssued, 1)

  // 第六步：补切领工登记，记录留存；重复领取被拒绝
  const pickup = pickRecut(ledger, reviewScrap.recut!.id, '林阿满', '按原件号补切', NOW)
  assert.equal(pickup.error, '')
  ledger = pickup.ledger
  assert.equal(ledger.recuts[0].status, 'picked')
  assert.equal(ledger.recuts[0].picker, '林阿满')
  assert.ok(ledger.recuts[0].pickedAt)
  const pickupAgain = pickRecut(ledger, reviewScrap.recut!.id, '其他人', '', NOW)
  assert.notEqual(pickupAgain.error, '')

  // 第七步：补切领走后收到相反的合格回单 → 暂停结算，领工记录仍在
  const late = importBatch(ledger, 'BATCH-A-LATE-1032')
  ledger = late.ledger
  assert.equal(late.added.length, 1)
  view = reconcile(ledger)
  conflict = view.groups.find(group => group.key === DEMO_CONFLICT_KEY)!
  assert.equal(conflict.phase, 'paused')
  assert.equal(conflict.held, true)
  assert.equal(conflict.qualifiedCount, 0)
  assert.deepEqual(conflict.pendingReceipts.map(receipt => receipt.receiptNo), ['HD-A-005'])
  assert.equal(ledger.recuts[0].status, 'picked')
  assert.equal(ledger.recuts[0].picker, '林阿满')

  // 第八步：二次复核裁定合格 → 结案，原件两张合格 + 报废并存仍只计 1 件
  const reviewFinal = applyReview(ledger, DEMO_CONFLICT_KEY, 'qualified', '认定原件合格。', '复核员', NOW)
  assert.equal(reviewFinal.error, '')
  ledger = reviewFinal.ledger!
  view = reconcile(ledger)
  conflict = view.groups.find(group => group.key === DEMO_CONFLICT_KEY)!
  assert.equal(conflict.phase, 'resolved')
  assert.equal(conflict.qualifiedCount, 1)
  assert.equal(conflict.receipts.filter(receipt => receipt.result === 'qualified').length, 2)
  assert.equal(view.summary.qualified, 8) // A 单 4（冲突件 + A02 + A03 + A04），B 单 4
  assert.equal(view.summary.paused, 0)
  assert.equal(view.summary.suspended, 0)
  assert.equal(ledger.reviews.length, 2)
  assert.equal(ledger.recuts.length, 1) // 补切与领工记录全程保留
})

test('原件与补切件都有合格回单时，复核后合计最多计 1 件合格', () => {
  let ledger = createSeedLedger()
  ledger = importBatch(ledger, 'BATCH-A-0840').ledger
  ledger = importBatch(ledger, 'BATCH-B-0910').ledger

  const review = applyReview(ledger, DEMO_CONFLICT_KEY, 'scrap', '确认报废', '复核员', NOW)
  ledger = review.ledger!
  const recutId = review.recut!.id
  ledger = pickRecut(ledger, recutId, '林阿满', '', NOW).ledger

  // 补切件合格回单（关联补切单）
  const recutReceipt: ReceiptDraft = {
    receiptNo: 'HD-RC-001', tableId: 'saw-1', recordedAt: NOW,
    orderId: DEMO_ORDER_A, partId: 'WO-A01', pieceNo: '1',
    result: 'qualified', recutId, source: 'manual',
  }
  const added = addManualReceipt(ledger, recutReceipt, NOW)
  assert.equal(added.error, '')
  ledger = added.ledger

  let group = reconcile(ledger).groups.find(item => item.key === DEMO_CONFLICT_KEY)!
  assert.equal(group.phase, 'resolved')
  assert.equal(group.qualifiedCount, 1) // 补切顶替，仍为 1
  assert.equal(group.scrapCount, 1)

  // 之后又来一张原件相反回单，暂停
  ledger = importBatch(ledger, 'BATCH-A-LATE-1032').ledger
  group = reconcile(ledger).groups.find(item => item.key === DEMO_CONFLICT_KEY)!
  assert.equal(group.phase, 'paused')

  // 二次复核维持报废：补切合格仍只顶替 1 件
  const second = applyReview(ledger, DEMO_CONFLICT_KEY, 'scrap', '维持报废，补切件合格。', '复核员', NOW)
  assert.equal(second.error, '')
  ledger = second.ledger!
  group = reconcile(ledger).groups.find(item => item.key === DEMO_CONFLICT_KEY)!
  assert.equal(group.phase, 'resolved')
  assert.equal(group.qualifiedCount, 1)
  assert.equal(group.scrapCount, 1)
  const qualifiedSlips = group.receipts.filter(r => r.result === 'qualified')
  assert.equal(qualifiedSlips.length, 3) // HD-A-001、HD-A-005、补切 HD-RC-001
})

test('JSON 导入支持中英字段、逐条校验，坏单不影响好单，重试整体幂等', () => {
  const seed = createSeedLedger()
  const raw = [
    { 回单号: 'HD-X-1', 锯台: '一号锯台', 签发单号: DEMO_ORDER_A, 零件编号: 'WO-A02', 件号: '1', 结果: '合格' },
    { receiptNo: 'HD-X-2', orderId: 'QF-NOPE', partId: 'WO-A02', pieceNo: '1', result: 'qualified' },
    { receiptNo: 'HD-X-3', orderId: DEMO_ORDER_A, partId: 'WO-A02', pieceNo: '9', result: '报废' },
    { receiptNo: 'HD-X-4', orderId: DEMO_ORDER_A, partId: 'WO-A02', pieceNo: '1', result: 'maybe' },
    { receiptNo: 'HD-X-1', orderId: DEMO_ORDER_A, partId: 'WO-A02', pieceNo: '1', result: 'scrap' },
  ]
  const first = importReceipts(seed, raw, { kind: 'json', sourceLabel: '测试 JSON', now: NOW })
  assert.equal(first.added.length, 1)
  assert.equal(first.duplicates.length, 1) // 同批内同号第二条
  assert.equal(first.invalid.length, 3)
  assert.equal(first.added[0].receiptNo, 'HD-X-1')
  assert.equal(first.added[0].tableId, 'saw-1')
  assert.equal(first.added[0].source, 'import')

  const retry = importReceipts(first.ledger, raw, { kind: 'json', sourceLabel: '测试 JSON 重试', now: NOW })
  assert.equal(retry.added.length, 0)
  assert.equal(retry.duplicates.length, 2) // 已存 HD-X-1 + 批内重复 HD-X-1
  assert.equal(retry.invalid.length, 3)
  assert.equal(retry.ledger.receipts.length, 1)
})

test('手工登记校验：重复回单号、越界件号、错误补切关联均被拒绝', () => {
  let ledger = createSeedLedger()
  ledger = importBatch(ledger, 'BATCH-A-0840').ledger
  const base: ReceiptDraft = {
    receiptNo: 'HD-A-001', tableId: 'saw-1', recordedAt: NOW,
    orderId: DEMO_ORDER_A, partId: 'WO-A01', pieceNo: '1', result: 'qualified',
  }
  assert.notEqual(addManualReceipt(ledger, base, NOW).error, '')

  const badPiece: ReceiptDraft = { ...base, receiptNo: 'HD-M-1', partId: 'WO-A02', pieceNo: '3' }
  assert.match(addManualReceipt(ledger, badPiece, NOW).error, /件号/)

  const badRecut: ReceiptDraft = { ...base, receiptNo: 'HD-M-2', recutId: 'BC-NOPE' }
  assert.match(addManualReceipt(ledger, badRecut, NOW).error, /补切单/)
})

test('ensureLedger 能从缺失字段的旧状态恢复或装载种子', () => {
  const seeded = ensureLedger(undefined)
  assert.equal(seeded.orders.length, 2)
  const empty = ensureLedger({ orders: [], staged: [], receipts: [] })
  assert.deepEqual(empty.reviews, [])
  assert.deepEqual(empty.recuts, [])
  assert.deepEqual(empty.merges, [])
  assert.equal(reconcile(empty).summary.issuedPieces, 0)
})

test('无冲突的同件多张同向回单仍只计一件合格', () => {
  let ledger = createSeedLedger()
  const outcome = importReceipts(ledger, [
    { receiptNo: 'HD-D-1', tableId: 'saw-1', orderId: DEMO_ORDER_B, partId: 'WO-B01', pieceNo: '1', result: 'qualified' },
    { receiptNo: 'HD-D-2', tableId: 'saw-2', orderId: DEMO_ORDER_B, partId: 'WO-B01', pieceNo: '1', result: 'qualified' },
  ], { kind: 'json', sourceLabel: '双台同件', now: NOW })
  ledger = outcome.ledger
  const group = reconcile(ledger).groups.find(g => g.key === groupKeyOf(DEMO_ORDER_B, 'WO-B01', '1'))!
  assert.equal(group.receipts.length, 2)
  assert.equal(group.phase, 'normal')
  assert.equal(group.qualifiedCount, 1)
})
