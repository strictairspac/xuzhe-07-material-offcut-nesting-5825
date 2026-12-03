/**
 * 锯房交接 · 两锯台离线回单合并 / 幂等导入 / 按签发单记工 / 冲突挂起复核 / 补切与计件上限
 *
 * 本模块为纯数据与纯函数：不依赖 Vue、DOM 或 localStorage，可直接被页面与 Node 测试复用。
 * 所有回单只追加、不删除；复核与补切同样以追加事件记录，结算口径由 reconcile 投影得出。
 */
import type { Tone } from '../core/types'

export type SawTableId = 'saw-1' | 'saw-2'
export type ReceiptResult = 'qualified' | 'scrap'
export type ReceiptSource = 'offline' | 'late' | 'manual' | 'import'
export type ReviewDecision = 'qualified' | 'scrap'
export type RecutStatus = 'issued' | 'picked'
export type GroupPhase =
  | 'waiting' // 已签发件号，尚无任何回单
  | 'normal' // 回单结果一致，正常记完工
  | 'suspended' // 同件同时有合格、报废回单，挂起等复核
  | 'recutting' // 复核确认报废，补切已签发（含已领工），等待补切回单
  | 'paused' // 复核后又收到相反回单 / 补切件出争议，暂停结算
  | 'resolved' // 已复核结案，按裁定与“原件+补切合计最多一件合格”结算

export interface SawTable {
  id: SawTableId
  name: string
  short: string
  worker: string
  receiptPrefix: string
}

export const SAW_TABLES: SawTable[] = [
  { id: 'saw-1', name: '一号锯台', short: '甲台', worker: '周铁生', receiptPrefix: 'HD-A' },
  { id: 'saw-2', name: '二号锯台', short: '乙台', worker: '陈桂生', receiptPrefix: 'HD-B' },
]

export function sawTableById(id: string): SawTable | undefined {
  return SAW_TABLES.find(table => table.id === id)
}

export interface OrderLine {
  partId: string
  partName: string
  group: string
  spec?: string
  /** 当初签发的件数；件号按 1..quantity 编号 */
  quantity: number
}

export interface IssuedOrder {
  id: string
  title: string
  issuedAt: string
  issuer: string
  note?: string
  lines: OrderLine[]
}

export interface Receipt {
  /** 回单号，全局唯一；重试导入以它幂等去重 */
  receiptNo: string
  tableId: string
  tableName: string
  /** 锯台离线记录时间（ISO） */
  recordedAt: string
  orderId: string
  partId: string
  partName: string
  /** 签发单内零件的件号（1..line.quantity），与 orderId/partId 共同标识“同一件” */
  pieceNo: string
  result: ReceiptResult
  worker?: string
  note?: string
  /** 存在时表示这张是补切件的回单，关联补切单；缺省为原件回单 */
  recutId?: string
  source: ReceiptSource
  /** 导入合并时间（ISO） */
  importedAt: string
  /** 导入顺序，用于排序与“复核之后新到回单”判断 */
  seq: number
}

export type StagedReceipt = Omit<Receipt, 'seq' | 'importedAt'>

export interface StagedBatch {
  id: string
  testId: string
  tableId: SawTableId
  label: string
  recordedAt: string
  receipts: StagedReceipt[]
  /** 最近一次导入/重试时间 */
  importedAt?: string
  lastMergeId?: string
}

export interface ReviewRecord {
  id: string
  groupKey: string
  at: string
  reviewer: string
  decision: ReviewDecision
  note: string
  /** 本次复核覆盖（当时已存在）的回单号；之后到达的回单视为新情况 */
  coveredReceiptNos: string[]
  /** 确认报废时签发的补切单 */
  recutId?: string
}

export interface RecutOrder {
  id: string
  groupKey: string
  orderId: string
  partId: string
  partName: string
  pieceNo: string
  reviewId: string
  issuedAt: string
  status: RecutStatus
  /** 领工记录一旦登记即永久保留 */
  pickedAt?: string
  picker?: string
  pickNote?: string
}

export interface MergeRecord {
  id: string
  at: string
  kind: 'batch' | 'json' | 'manual'
  sourceLabel: string
  tableId?: string
  incoming: number
  added: number
  duplicates: number
  rejected: number
  receiptNos: string[]
}

export interface ReceiptLedger {
  version: 1
  seq: number
  orders: IssuedOrder[]
  staged: StagedBatch[]
  receipts: Receipt[]
  reviews: ReviewRecord[]
  recuts: RecutOrder[]
  merges: MergeRecord[]
}

export interface PieceGroupView {
  key: string
  orderId: string
  orderTitle: string
  partId: string
  partName: string
  pieceNo: string
  receipts: Receipt[]
  originalReceipts: Receipt[]
  recutReceipts: { recutId: string; receipts: Receipt[] }[]
  reviews: ReviewRecord[]
  recuts: RecutOrder[]
  phase: GroupPhase
  statusLabel: string
  tone: Tone
  /** 结算计入的合格件数：每个签发件组永远 ≤ 1（原件 + 全部补切件合计上限） */
  qualifiedCount: number
  /** 已裁定/已回单的报废件数 */
  scrapCount: number
  /** 尚未完成最终结算（挂起 / 暂停 / 补切流程 / 待回单） */
  held: boolean
  /** 是否存在合格与报废并存的争议 */
  conflict: boolean
  latestReview?: ReviewRecord
  /** 最近一次复核之后才到达、未被该复核覆盖的回单 */
  pendingReceipts: Receipt[]
  capNote: string
}

export interface OrderLineLedger {
  order: IssuedOrder
  line: OrderLine
  groups: PieceGroupView[]
  issued: number
  qualified: number
  scrap: number
  open: number
}

export interface LedgerSummary {
  orderCount: number
  issuedPieces: number
  receiptTotal: number
  qualified: number
  scrap: number
  waiting: number
  suspended: number
  recutting: number
  paused: number
  resolved: number
  conflictGroups: number
  recutIssued: number
  recutPicked: number
  mergeCount: number
  duplicateSkips: number
  rejected: number
  tableCounts: Record<string, { name: string; total: number; qualified: number; scrap: number }>
}

export interface Reconciliation {
  groups: PieceGroupView[]
  lines: OrderLineLedger[]
  summary: LedgerSummary
}

export interface ImportInvalid {
  index: number
  receiptNo: string
  reason: string
}

export interface ImportOutcome {
  ledger: ReceiptLedger
  added: Receipt[]
  duplicates: Receipt[]
  invalid: ImportInvalid[]
  merge: MergeRecord
  message: string
}

export interface ReceiptDraft {
  receiptNo: string
  tableId: string
  recordedAt: string
  orderId: string
  partId: string
  pieceNo: string
  result: ReceiptResult
  worker?: string
  note?: string
  recutId?: string
  source?: ReceiptSource
}

export const DEMO_ORDER_A = 'QF-07-1203-A'
export const DEMO_ORDER_B = 'QF-07-1203-B'
export const DEMO_CONFLICT_PART = 'WO-A01'
export const DEMO_CONFLICT_PIECE = '1'
export const DEMO_CONFLICT_KEY = groupKeyOf(DEMO_ORDER_A, DEMO_CONFLICT_PART, DEMO_CONFLICT_PIECE)
export const DEMO_REVIEW_SCRAP_NOTE =
  '复核员核对两张回单与首件标识：该件边角崩裂，报废成立，签发补切一件，按原签发单号与件号补切。'
export const DEMO_REVIEW_FINAL_NOTE =
  '二次复核：交班后补记的合格回单与锯台首件记录一致，认定原件合格；补切领工记录留存备查。原件与补切件合并最多计一件合格，不重复计件。'

export function groupKeyOf(orderId: string, partId: string, pieceNo: string): string {
  return `${orderId}\u001f${partId}\u001f${pieceNo}`
}

function uid(prefix: string): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8).toUpperCase()
    : Math.random().toString(36).slice(2, 10).toUpperCase()
  return `${prefix}-${random}`
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function pickField(raw: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (raw[key] !== undefined && raw[key] !== null && String(raw[key]).trim() !== '') return raw[key]
  }
  return undefined
}

export function normalizeResult(value: unknown): ReceiptResult | undefined {
  const raw = text(value).toLowerCase()
  if (!raw) return undefined
  if (['qualified', 'ok', 'good', 'pass', 'passed', 'qualified'.toLowerCase(), '合格', '合格件', '良品', '正品'].includes(raw)) return 'qualified'
  if (['scrap', 'scrapped', 'bad', 'reject', 'rejected', 'fail', 'failed', '报废', '报废件', '废品', '废料'].includes(raw)) return 'scrap'
  return undefined
}

function resolveTable(raw: Record<string, unknown>): { tableId: string; tableName: string } {
  const id = text(pickField(raw, 'tableId', 'table_id', 'sawTable', 'saw_table', '锯台编号', '锯台'))
  const name = text(pickField(raw, 'tableName', 'table_name', 'sawTableName', '锯台名称'))
  const haystack = `${id} ${name}`
  const found = SAW_TABLES.find(table =>
    table.id === id ||
    table.name === name ||
    table.short === name ||
    id === table.receiptPrefix ||
    haystack.includes(table.name) ||
    haystack.includes(table.short) ||
    haystack.includes(table.id))
  if (found) return { tableId: found.id, tableName: found.name }
  return { tableId: id || 'unknown', tableName: name || id || '未指定锯台' }
}

/** 校验手工表单草稿，返回错误文案；空串表示通过。 */
export function validateDraft(ledger: ReceiptLedger, draft: ReceiptDraft): string {
  if (!draft.receiptNo.trim()) return '请填写回单号。'
  if (ledger.receipts.some(receipt => receipt.receiptNo === draft.receiptNo.trim())) {
    return `回单号 ${draft.receiptNo} 已导入，重试不会重复计件。`
  }
  if (!sawTableById(draft.tableId)) return '请选择记回单的锯台。'
  const order = ledger.orders.find(item => item.id === draft.orderId)
  if (!order) return '请选择当初签发该零件的签发单。'
  const line = order.lines.find(item => item.partId === draft.partId)
  if (!line) return `签发单 ${order.id} 中没有零件 ${draft.partId}。`
  const piece = Number(draft.pieceNo)
  if (!Number.isInteger(piece) || piece < 1 || piece > line.quantity) {
    return `件号应在 1..${line.quantity} 之间（${line.partName} 签发 ${line.quantity} 件）。`
  }
  if (draft.result !== 'qualified' && draft.result !== 'scrap') return '请选择回单结果（合格 / 报废）。'
  if (draft.recutId) {
    const recut = ledger.recuts.find(item => item.id === draft.recutId)
    if (!recut) return '关联的补切单不存在。'
    if (recut.groupKey !== groupKeyOf(draft.orderId, draft.partId, draft.pieceNo)) {
      return '补切单与所选签发单 / 零件 / 件号不一致。'
    }
  }
  return ''
}

function normalizeRaw(
  ledger: ReceiptLedger,
  raw: unknown,
  index: number,
  sourceDefault: ReceiptSource,
  now: string,
): { draft?: StagedReceipt; invalid?: ImportInvalid } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { invalid: { index, receiptNo: '', reason: '回单必须是 JSON 对象。' } }
  }
  const record = raw as Record<string, unknown>
  const receiptNo = text(pickField(record, 'receiptNo', 'receipt_no', 'receiptNumber', '回单号', '回单编号', '单号'))
  if (!receiptNo) return { invalid: { index, receiptNo: '', reason: '缺少回单号。' } }
  const result = normalizeResult(pickField(record, 'result', 'status', 'conclusion', '结果', '判定'))
  if (!result) return { invalid: { index, receiptNo, reason: '结果只能是“合格”或“报废”。' } }
  const { tableId, tableName } = resolveTable(record)
  const orderId = text(pickField(record, 'orderId', 'order_id', 'orderNo', 'order_number', '签发单号', '签发单', '工单号'))
  const partId = text(pickField(record, 'partId', 'part_id', 'partNo', '零件编号', '零件号', '图号'))
  const pieceNo = text(pickField(record, 'pieceNo', 'piece_no', 'piece', '件号', '件序号'))
  const order = ledger.orders.find(item => item.id === orderId)
  if (!order) return { invalid: { index, receiptNo, reason: `找不到签发单 ${orderId || '（空）'}，零件须按当初签发的单记工。` } }
  const line = order.lines.find(item => item.partId === partId)
  if (!line) return { invalid: { index, receiptNo, reason: `签发单 ${order.id} 中没有零件编号 ${partId || '（空）'}。` } }
  const piece = Number(pieceNo)
  if (!Number.isInteger(piece) || piece < 1 || piece > line.quantity) {
    return { invalid: { index, receiptNo, reason: `件号 ${pieceNo || '（空）'} 不在 ${line.partName} 签发的 1..${line.quantity} 件内。` } }
  }
  const recordedRaw = text(pickField(record, 'recordedAt', 'recorded_at', 'time', 'at', 'date', '记录时间', '时间'))
  const recordedDate = recordedRaw ? new Date(recordedRaw.replace(' ', 'T')) : new Date(now)
  const recordedAt = Number.isNaN(recordedDate.getTime()) ? now : recordedDate.toISOString()
  const sourceRaw = text(pickField(record, 'source', '来源')) as ReceiptSource
  const source: ReceiptSource = ['offline', 'late', 'manual', 'import'].includes(sourceRaw) ? sourceRaw : sourceDefault
  const recutId = text(pickField(record, 'recutId', 'recut_id', 'recutNo', '补切单号', '补切单')) || undefined
  if (recutId && !ledger.recuts.some(recut => recut.id === recutId)) {
    return { invalid: { index, receiptNo, reason: `关联补切单 ${recutId} 不存在。` } }
  }
  return {
    draft: {
      receiptNo,
      tableId,
      tableName,
      recordedAt,
      orderId: order.id,
      partId: line.partId,
      partName: line.partName,
      pieceNo: String(piece),
      result,
      worker: text(pickField(record, 'worker', 'operator', 'sawyer', '锯工', '记录人')) || undefined,
      note: text(pickField(record, 'note', 'remark', '备注')) || undefined,
      recutId,
      source,
    },
  }
}

/**
 * 合并导入一批回单。核心幂等：receiptNo 已存在（含本批内重复）即计入 duplicates，
 * 绝不追加、绝不重复计件；无法识别的回单记入 invalid，不影响其余回单导入。
 */
export function importReceipts(
  ledger: ReceiptLedger,
  incoming: readonly unknown[],
  options: { kind: MergeRecord['kind']; sourceLabel: string; tableId?: string; now: string; sourceDefault?: ReceiptSource },
): ImportOutcome {
  const now = options.now
  const sourceDefault = options.sourceDefault ?? (options.kind === 'manual' ? 'manual' : options.kind === 'json' ? 'import' : 'offline')
  const existing = new Set(ledger.receipts.map(receipt => receipt.receiptNo))
  const added: Receipt[] = []
  const duplicates: Receipt[] = []
  const invalid: ImportInvalid[] = []
  let seq = ledger.seq

  incoming.forEach((raw, index) => {
    const normalized = normalizeRaw(ledger, raw, index, sourceDefault, now)
    if (normalized.invalid) {
      invalid.push(normalized.invalid)
      return
    }
    const draft = normalized.draft!
    if (existing.has(draft.receiptNo)) {
      duplicates.push({ ...draft, importedAt: now, seq: -1 })
      return
    }
    existing.add(draft.receiptNo)
    seq += 1
    added.push({ ...draft, importedAt: now, seq })
  })

  const merge: MergeRecord = {
    id: uid('MG'),
    at: now,
    kind: options.kind,
    sourceLabel: options.sourceLabel,
    tableId: options.tableId,
    incoming: incoming.length,
    added: added.length,
    duplicates: duplicates.length,
    rejected: invalid.length,
    receiptNos: added.map(receipt => receipt.receiptNo),
  }

  const nextLedger: ReceiptLedger = {
    ...ledger,
    seq,
    receipts: [...ledger.receipts, ...added],
    merges: [merge, ...ledger.merges],
  }

  const parts: string[] = []
  parts.push(`新增 ${added.length} 张`)
  if (duplicates.length) parts.push(`重复跳过 ${duplicates.length} 张（同一回单不重复计件）`)
  if (invalid.length) parts.push(`无效 ${invalid.length} 张`)
  const message = `「${options.sourceLabel}」导入完成：${parts.join('，')}。`

  return { ledger: nextLedger, added, duplicates, invalid, merge, message }
}

/** 手工登记一张回单（复用同一套校验与幂等口径）。 */
export function addManualReceipt(ledger: ReceiptLedger, draft: ReceiptDraft, now: string): ImportOutcome & { error: string } {
  const error = validateDraft(ledger, draft)
  if (error) {
    return {
      ledger, added: [], duplicates: [], invalid: [],
      merge: { id: uid('MG'), at: now, kind: 'manual', sourceLabel: `手工登记 ${draft.receiptNo}`, incoming: 1, added: 0, duplicates: 0, rejected: 1, receiptNos: [] },
      message: '', error,
    }
  }
  const outcome = importReceipts(ledger, [draft], { kind: 'manual', sourceLabel: `手工登记 ${draft.receiptNo}`, tableId: draft.tableId, now, sourceDefault: 'manual' })
  if (!outcome.added.length) {
    return { ...outcome, error: outcome.invalid[0]?.reason ?? '回单未能登记。' }
  }
  return { ...outcome, error: '' }
}

/** 下一个建议回单号：按锯台前缀扫描已导入与离线暂存的最大序号。 */
export function nextReceiptNo(ledger: ReceiptLedger, tableId: SawTableId): string {
  const table = sawTableById(tableId) ?? SAW_TABLES[0]
  const suffixes: number[] = []
  const scan = (no: string) => {
    const match = new RegExp(`^${table.receiptPrefix.replace('-', '\\-')}-(\\d+)$`).exec(no)
    if (match) suffixes.push(Number(match[1]))
  }
  ledger.receipts.forEach(receipt => scan(receipt.receiptNo))
  ledger.staged.forEach(batch => batch.receipts.forEach(receipt => scan(receipt.receiptNo)))
  const next = (suffixes.length ? Math.max(...suffixes) : 0) + 1
  return `${table.receiptPrefix}-${String(next).padStart(3, '0')}`
}

/** 复核裁定。确认报废且本组尚无补切单时，原子追加复核记录并签发补切单。 */
export function applyReview(
  ledger: ReceiptLedger,
  groupKeyValue: string,
  decision: ReviewDecision,
  note: string,
  reviewer: string,
  now: string,
): { ledger: ReceiptLedger; review?: ReviewRecord; recut?: RecutOrder; error: string } {
  const group = reconcile(ledger).groups.find(item => item.key === groupKeyValue)
  if (!group) return { ledger, error: '找不到这件零件的回单记录。' }
  if (group.phase !== 'suspended' && group.phase !== 'paused') {
    return { ledger, error: '这件当前没有待复核的争议或新回单。' }
  }
  if (!note.trim()) return { ledger, error: '请填写复核说明。' }

  const review: ReviewRecord = {
    id: uid('RV'),
    groupKey: groupKeyValue,
    at: now,
    reviewer: reviewer.trim() || '复核员',
    decision,
    note: note.trim(),
    coveredReceiptNos: group.receipts.map(receipt => receipt.receiptNo),
  }

  let recut: RecutOrder | undefined
  const recuts = [...ledger.recuts]
  if (decision === 'scrap' && group.recuts.length === 0) {
    recut = {
      id: uid('BC'),
      groupKey: group.key,
      orderId: group.orderId,
      partId: group.partId,
      partName: group.partName,
      pieceNo: group.pieceNo,
      reviewId: review.id,
      issuedAt: now,
      status: 'issued',
    }
    review.recutId = recut.id
    recuts.push(recut)
  }

  return {
    ledger: { ...ledger, reviews: [...ledger.reviews, review], recuts },
    review,
    recut,
    error: '',
  }
}

/** 补切领工登记：只把补切单从 issued 推进到 picked，领工记录永久保留。 */
export function pickRecut(
  ledger: ReceiptLedger,
  recutId: string,
  picker: string,
  pickNote: string,
  now: string,
): { ledger: ReceiptLedger; recut?: RecutOrder; error: string } {
  const recut = ledger.recuts.find(item => item.id === recutId)
  if (!recut) return { ledger, error: '找不到这张补切单。' }
  if (recut.status === 'picked') return { ledger, error: '该补切件已登记领工，领工记录保留，不能重复领取。' }
  if (!picker.trim()) return { ledger, error: '请填写领走补切件的锯工。' }
  const updated: RecutOrder = { ...recut, status: 'picked', pickedAt: now, picker: picker.trim(), pickNote: pickNote.trim() }
  return {
    ledger: { ...ledger, recuts: ledger.recuts.map(item => (item.id === recutId ? updated : item)) },
    recut: updated,
    error: '',
  }
}

interface GroupSkeleton {
  key: string
  orderId: string
  orderTitle: string
  partId: string
  partName: string
  pieceNo: string
  receipts: Receipt[]
  reviews: ReviewRecord[]
  recuts: RecutOrder[]
}

function deriveGroup(skeleton: GroupSkeleton): PieceGroupView {
  const receipts = [...skeleton.receipts].sort((a, b) => a.seq - b.seq || a.receiptNo.localeCompare(b.receiptNo))
  const reviews = skeleton.reviews // 追加顺序即时间顺序
  const recuts = skeleton.recuts
  const latestReview = reviews[reviews.length - 1]
  const covered = new Set(latestReview?.coveredReceiptNos ?? [])
  const pendingReceipts = latestReview ? receipts.filter(receipt => !covered.has(receipt.receiptNo)) : []

  const originalReceipts = receipts.filter(receipt => !receipt.recutId)
  const recutReceipts = recuts.map(recut => ({
    recutId: recut.id,
    receipts: receipts.filter(receipt => receipt.recutId === recut.id),
  }))

  const originalQualified = originalReceipts.some(receipt => receipt.result === 'qualified')
  const originalScrap = originalReceipts.some(receipt => receipt.result === 'scrap')
  const originalConflict = originalQualified && originalScrap
  const recutConflict = recutReceipts.some(item => item.receipts.some(r => r.result === 'qualified') && item.receipts.some(r => r.result === 'scrap'))
  const recutScrapOnly = recutReceipts.some(item => item.receipts.length > 0 && item.receipts.every(r => r.result === 'scrap'))
  const recutQualified = recutReceipts.some(item => item.receipts.some(r => r.result === 'qualified'))
  const conflict = originalConflict || recutConflict

  const base = {
    key: skeleton.key,
    orderId: skeleton.orderId,
    orderTitle: skeleton.orderTitle,
    partId: skeleton.partId,
    partName: skeleton.partName,
    pieceNo: skeleton.pieceNo,
    receipts,
    originalReceipts,
    recutReceipts,
    reviews,
    recuts,
    conflict,
    latestReview,
    pendingReceipts,
  }

  const capNote = '同一签发件号下，原件与全部补切件合并结算，最多计 1 件合格；回单与领工记录全部留存。'

  // 1) 从未复核：按回单结果判定，合格/报废并存即挂起。
  if (!latestReview) {
    if (receipts.length === 0) {
      return { ...base, phase: 'waiting', statusLabel: '待回单', tone: 'neutral', qualifiedCount: 0, scrapCount: 0, held: true, capNote: '已签发，等待锯台回单。' }
    }
    if (conflict) {
      return { ...base, phase: 'suspended', statusLabel: '合格/报废冲突 · 挂起待复核', tone: 'warn', qualifiedCount: 0, scrapCount: 0, held: true, capNote: '同一件出现两种相反回单，该件暂停记完工；同单其余零件照常记账。' }
    }
    if (originalQualified) {
      return { ...base, phase: 'normal', statusLabel: '合格 · 已记完工', tone: 'good', qualifiedCount: 1, scrapCount: 0, held: false, capNote }
    }
    return { ...base, phase: 'normal', statusLabel: '报废 · 已记工', tone: 'warn', qualifiedCount: 0, scrapCount: 1, held: false, capNote }
  }

  // 2) 已复核：检查复核之后到达的新回单是否造成“相反情况”，有则暂停结算。
  const opposingOriginal = pendingReceipts.some(receipt =>
    !receipt.recutId && receipt.result !== latestReview.decision)
  if (opposingOriginal || recutConflict || recutScrapOnly) {
    const label = opposingOriginal
      ? '复核后收到相反回单 · 暂停结算'
      : recutConflict
        ? '补切件回单冲突 · 暂停结算'
        : '补切件报报废 · 待复核'
    return { ...base, phase: 'paused', statusLabel: label, tone: 'warn', qualifiedCount: 0, scrapCount: 0, held: true, capNote: '领工与历史回单保留；再次复核后按上限口径结算。' }
  }

  // 3) 复核后无新对立情况：按最近一次裁定投影结算。
  if (latestReview.decision === 'qualified') {
    return {
      ...base, phase: 'resolved', statusLabel: '复核裁定合格 · 计 1 件', tone: 'good',
      qualifiedCount: 1, scrapCount: 0, held: false, capNote: `复核认定合格；即便原件与补切件各有合格回单，合计最多计 1 件合格。${capNote}`,
    }
  }

  // 裁定报废：原件计 1 件报废；若补切件已合格回单且无争议，则补切顶替计 1 件合格。
  if (recutQualified) {
    return {
      ...base, phase: 'resolved', statusLabel: '报废成立 · 补切顶替计 1 件合格', tone: 'good',
      qualifiedCount: 1, scrapCount: 1, held: false,
      capNote: `原件报废、补切件合格；原件与补切件合起来最多算 1 件合格。${capNote}`,
    }
  }

  const activeRecut = recuts[recuts.length - 1]
  const picked = activeRecut?.status === 'picked'
  return {
    ...base, phase: 'recutting',
    statusLabel: picked ? '报废已复核 · 补切已领工 · 待补切回单' : '报废已复核 · 补切已签发 · 待领取',
    tone: 'warn', qualifiedCount: 0, scrapCount: 1, held: true,
    capNote: '复核确认报废后才发补切；补切领工记录留存，补切合格回单到达后顶替计 1 件。',
  }
}

/** 由台账投影出全部件组、按签发单/零件行的记工台账与汇总。 */
export function reconcile(ledger: ReceiptLedger): Reconciliation {
  const skeletons = new Map<string, GroupSkeleton>()
  for (const order of ledger.orders) {
    for (const line of order.lines) {
      for (let piece = 1; piece <= line.quantity; piece += 1) {
        const key = groupKeyOf(order.id, line.partId, String(piece))
        skeletons.set(key, {
          key, orderId: order.id, orderTitle: order.title,
          partId: line.partId, partName: line.partName, pieceNo: String(piece),
          receipts: [], reviews: [], recuts: [],
        })
      }
    }
  }

  const extra = (receipt: Receipt): GroupSkeleton => {
    const key = groupKeyOf(receipt.orderId, receipt.partId, receipt.pieceNo)
    let skeleton = skeletons.get(key)
    if (!skeleton) {
      skeleton = {
        key, orderId: receipt.orderId, orderTitle: receipt.orderId,
        partId: receipt.partId, partName: receipt.partName, pieceNo: receipt.pieceNo,
        receipts: [], reviews: [], recuts: [],
      }
      skeletons.set(key, skeleton)
    }
    return skeleton
  }

  for (const receipt of ledger.receipts) extra(receipt).receipts.push(receipt)
  for (const review of ledger.reviews) {
    const skeleton = skeletons.get(review.groupKey)
    if (skeleton) skeleton.reviews.push(review)
  }
  for (const recut of ledger.recuts) {
    const skeleton = skeletons.get(recut.groupKey) ?? {
      key: recut.groupKey, orderId: recut.orderId, orderTitle: recut.orderId,
      partId: recut.partId, partName: recut.partName, pieceNo: recut.pieceNo,
      receipts: [], reviews: [], recuts: [],
    }
    skeleton.recuts.push(recut)
    skeletons.set(recut.groupKey, skeleton)
  }

  const groups = [...skeletons.values()].map(deriveGroup)
  groups.sort((a, b) => a.orderId.localeCompare(b.orderId) || a.partId.localeCompare(b.partId) || Number(a.pieceNo) - Number(b.pieceNo))

  const lines: OrderLineLedger[] = []
  for (const order of ledger.orders) {
    for (const line of order.lines) {
      const lineGroups = groups.filter(group => group.orderId === order.id && group.partId === line.partId)
      lines.push({
        order, line, groups: lineGroups,
        issued: line.quantity,
        qualified: lineGroups.reduce((sum, group) => sum + group.qualifiedCount, 0),
        scrap: lineGroups.reduce((sum, group) => sum + group.scrapCount, 0),
        open: lineGroups.filter(group => group.held).length,
      })
    }
  }

  const tableCounts: LedgerSummary['tableCounts'] = {}
  for (const table of SAW_TABLES) tableCounts[table.id] = { name: table.name, total: 0, qualified: 0, scrap: 0 }
  for (const receipt of ledger.receipts) {
    const bucket = tableCounts[receipt.tableId] ?? (tableCounts[receipt.tableId] = { name: receipt.tableName, total: 0, qualified: 0, scrap: 0 })
    bucket.total += 1
    if (receipt.result === 'qualified') bucket.qualified += 1
    else bucket.scrap += 1
  }

  const summary: LedgerSummary = {
    orderCount: ledger.orders.length,
    issuedPieces: ledger.orders.reduce((sum, order) => sum + order.lines.reduce((n, line) => n + line.quantity, 0), 0),
    receiptTotal: ledger.receipts.length,
    qualified: groups.reduce((sum, group) => sum + group.qualifiedCount, 0),
    scrap: groups.reduce((sum, group) => sum + group.scrapCount, 0),
    waiting: groups.filter(group => group.phase === 'waiting').length,
    suspended: groups.filter(group => group.phase === 'suspended').length,
    recutting: groups.filter(group => group.phase === 'recutting').length,
    paused: groups.filter(group => group.phase === 'paused').length,
    resolved: groups.filter(group => group.phase === 'resolved').length,
    conflictGroups: groups.filter(group => group.conflict).length,
    recutIssued: ledger.recuts.length,
    recutPicked: ledger.recuts.filter(recut => recut.status === 'picked').length,
    mergeCount: ledger.merges.length,
    duplicateSkips: ledger.merges.reduce((sum, merge) => sum + merge.duplicates, 0),
    rejected: ledger.merges.reduce((sum, merge) => sum + merge.rejected, 0),
    tableCounts,
  }

  return { groups, lines, summary }
}

export function getGroupView(ledger: ReceiptLedger, key: string): PieceGroupView | undefined {
  return reconcile(ledger).groups.find(group => group.key === key)
}

/** 旧版本本地状态或缺失字段时，补成可用台账；没有台账则装载演练种子。 */
export function ensureLedger(value: unknown): ReceiptLedger {
  if (value && typeof value === 'object') {
    const candidate = value as Partial<ReceiptLedger>
    if (Array.isArray(candidate.orders) && Array.isArray(candidate.staged) && Array.isArray(candidate.receipts)) {
      return {
        version: 1,
        seq: typeof candidate.seq === 'number' ? candidate.seq : candidate.receipts.reduce((max, receipt) => Math.max(max, receipt.seq ?? 0), 0),
        orders: candidate.orders,
        staged: candidate.staged,
        receipts: candidate.receipts,
        reviews: Array.isArray(candidate.reviews) ? candidate.reviews : [],
        recuts: Array.isArray(candidate.recuts) ? candidate.recuts : [],
        merges: Array.isArray(candidate.merges) ? candidate.merges : [],
      }
    }
  }
  return createSeedLedger()
}

/** 演练种子：两张签发单、两个锯台的离线暂存批，以及交班后补记的相反回单。 */
export function createSeedLedger(): ReceiptLedger {
  const orders: IssuedOrder[] = [
    {
      id: DEMO_ORDER_A,
      title: '抽屉短单 · 胡桃木余板套裁',
      issuedAt: '2026-12-03T08:15:00+08:00',
      issuer: '复核员 · 许衡',
      note: '由 WO-18 余板 620×430 试排结果签发，首件顺序与坐标见“余板试排”演算快照。',
      lines: [
        { partId: 'WO-A01', partName: '抽屉前板', group: '抽屉短单', spec: '400×120 mm · 锁定长边', quantity: 2 },
        { partId: 'WO-A02', partName: '抽屉背板', group: '抽屉短单', spec: '390×100 mm · 锁定长边', quantity: 1 },
        { partId: 'WO-A03', partName: '左抽屉侧板', group: '抽屉短单', spec: '280×85 mm · 允许旋转', quantity: 1 },
        { partId: 'WO-A04', partName: '右抽屉侧板', group: '抽屉短单', spec: '280×85 mm · 允许旋转', quantity: 1 },
      ],
    },
    {
      id: DEMO_ORDER_B,
      title: '台面小件单 · 小板清退',
      issuedAt: '2026-12-03T08:20:00+08:00',
      issuer: '复核员 · 许衡',
      note: '使用小板清退场景余料；WO-A01 抽屉前板是本单另行签发的一件，与抽屉短单分别记工。',
      lines: [
        { partId: 'WO-B01', partName: '卡片盒底', group: '台面小件', spec: '175×125 mm · 允许旋转', quantity: 1 },
        { partId: 'WO-B02', partName: '长边隔条', group: '台面小件', spec: '235×42 mm · 锁定长边', quantity: 1 },
        { partId: 'WO-B03', partName: '短边隔条', group: '台面小件', spec: '150×44 mm · 允许旋转', quantity: 1 },
        { partId: 'WO-A01', partName: '抽屉前板', group: '抽屉短单', spec: '400×120 mm · 锁定长边', quantity: 1 },
      ],
    },
  ]

  const staged: StagedBatch[] = [
    {
      id: 'BATCH-A-0840',
      testId: 'batch-a',
      tableId: 'saw-1',
      label: '一号锯台 · 08:40 交班批',
      recordedAt: '2026-12-03T08:40:00+08:00',
      receipts: [
        { receiptNo: 'HD-A-001', tableId: 'saw-1', tableName: '一号锯台', recordedAt: '2026-12-03T08:46:00+08:00', orderId: DEMO_ORDER_A, partId: 'WO-A01', partName: '抽屉前板', pieceNo: '1', result: 'qualified', worker: '周铁生', note: '首件顺纹，尺寸复核合格。', source: 'offline' },
        { receiptNo: 'HD-A-002', tableId: 'saw-1', tableName: '一号锯台', recordedAt: '2026-12-03T08:52:00+08:00', orderId: DEMO_ORDER_A, partId: 'WO-A02', partName: '抽屉背板', pieceNo: '1', result: 'qualified', worker: '周铁生', source: 'offline' },
        { receiptNo: 'HD-A-003', tableId: 'saw-1', tableName: '一号锯台', recordedAt: '2026-12-03T08:58:00+08:00', orderId: DEMO_ORDER_A, partId: 'WO-A03', partName: '左抽屉侧板', pieceNo: '1', result: 'qualified', worker: '周铁生', source: 'offline' },
        { receiptNo: 'HD-A-004', tableId: 'saw-1', tableName: '一号锯台', recordedAt: '2026-12-03T09:05:00+08:00', orderId: DEMO_ORDER_B, partId: 'WO-B01', partName: '卡片盒底', pieceNo: '1', result: 'qualified', worker: '周铁生', source: 'offline' },
      ],
    },
    {
      id: 'BATCH-B-0910',
      testId: 'batch-b',
      tableId: 'saw-2',
      label: '二号锯台 · 09:10 交班批',
      recordedAt: '2026-12-03T09:10:00+08:00',
      receipts: [
        { receiptNo: 'HD-B-001', tableId: 'saw-2', tableName: '二号锯台', recordedAt: '2026-12-03T09:18:00+08:00', orderId: DEMO_ORDER_A, partId: 'WO-A04', partName: '右抽屉侧板', pieceNo: '1', result: 'qualified', worker: '陈桂生', source: 'offline' },
        { receiptNo: 'HD-B-002', tableId: 'saw-2', tableName: '二号锯台', recordedAt: '2026-12-03T09:26:00+08:00', orderId: DEMO_ORDER_B, partId: 'WO-B02', partName: '长边隔条', pieceNo: '1', result: 'qualified', worker: '陈桂生', source: 'offline' },
        { receiptNo: 'HD-B-003', tableId: 'saw-2', tableName: '二号锯台', recordedAt: '2026-12-03T09:34:00+08:00', orderId: DEMO_ORDER_A, partId: 'WO-A01', partName: '抽屉前板', pieceNo: '1', result: 'scrap', worker: '陈桂生', note: '与 HD-A-001 指向同一件；板面边角崩裂，记报废。', source: 'offline' },
        { receiptNo: 'HD-B-004', tableId: 'saw-2', tableName: '二号锯台', recordedAt: '2026-12-03T09:41:00+08:00', orderId: DEMO_ORDER_B, partId: 'WO-B03', partName: '短边隔条', pieceNo: '1', result: 'qualified', worker: '陈桂生', source: 'offline' },
        { receiptNo: 'HD-B-005', tableId: 'saw-2', tableName: '二号锯台', recordedAt: '2026-12-03T09:48:00+08:00', orderId: DEMO_ORDER_B, partId: 'WO-A01', partName: '抽屉前板', pieceNo: '1', result: 'qualified', worker: '陈桂生', note: '台面小件单另行签发的抽屉前板，勿与抽屉短单那件合并。', source: 'offline' },
      ],
    },
    {
      id: 'BATCH-A-LATE-1032',
      testId: 'batch-a-late',
      tableId: 'saw-1',
      label: '一号锯台 · 10:32 交班后补记批',
      recordedAt: '2026-12-03T10:32:00+08:00',
      receipts: [
        { receiptNo: 'HD-A-005', tableId: 'saw-1', tableName: '一号锯台', recordedAt: '2026-12-03T10:32:00+08:00', orderId: DEMO_ORDER_A, partId: 'WO-A01', partName: '抽屉前板', pieceNo: '1', result: 'qualified', worker: '周铁生', note: '复核首件标识后补记：原件合格，HD-B-003 的报废判定疑似串件。', source: 'late' },
      ],
    },
  ]

  return { version: 1, seq: 0, orders, staged, receipts: [], reviews: [], recuts: [], merges: [] }
}
