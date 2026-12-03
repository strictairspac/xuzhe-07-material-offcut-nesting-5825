import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import {
  addManualReceipt,
  applyReview as applyLedgerReview,
  createSeedLedger,
  ensureLedger,
  importReceipts,
  pickRecut as pickLedgerRecut,
  type ReceiptDraft,
  type ReviewDecision,
} from '../domain/receipts'
import { readState, writeState } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import type { Item, Parameters, Role, State } from './types'

export type ActionFeedback = { error: string; message: string }
const ok = (message: string): ActionFeedback => ({ error: '', message })
const fail = (error: string): ActionFeedback => ({ error, message: '' })

export function createWorkspace() {
  const persisted = readState()
  let current: State = persisted
    ? { ...persisted, ledger: ensureLedger(persisted.ledger) }
    : { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', ledger: createSeedLedger() }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario)
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },

    // ===== 锯台回单合并 / 记工 / 复核 / 补切 =====

    /** 导入某锯台的离线暂存批；重复回单号幂等跳过。 */
    importBatch(batchId: string): ActionFeedback {
      if (current.role !== 'operator') return fail('请切换到录入员后导入锯台离线回单。')
      const batch = current.ledger.staged.find(item => item.id === batchId)
      if (!batch) return fail('找不到这一批离线回单。')
      const now = new Date().toISOString()
      const outcome = importReceipts(current.ledger, batch.receipts, {
        kind: 'batch', sourceLabel: batch.label, tableId: batch.tableId, now,
      })
      if (!outcome.added.length && outcome.invalid.length && !outcome.duplicates.length) {
        return fail(`本批回单无法导入：${outcome.invalid[0].reason}`)
      }
      const ledger = {
        ...outcome.ledger,
        staged: outcome.ledger.staged.map(item => item.id === batch.id
          ? { ...item, importedAt: now, lastMergeId: outcome.merge.id }
          : item),
      }
      const error = commit({ ...current, ledger })
      return error ? fail(error) : ok(outcome.message)
    },

    /** 导入页面粘贴的 JSON（数组或 { receipts: [...] }）。 */
    importJson(text: string): ActionFeedback {
      if (current.role !== 'operator') return fail('请切换到录入员后导入回单 JSON。')
      const trimmed = text.trim()
      if (!trimmed) return fail('请先粘贴两个锯台导出的离线回单 JSON。')
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        return fail('JSON 解析失败，请检查回单内容是否为合法 JSON。')
      }
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { receipts?: unknown }).receipts)
          ? (parsed as { receipts: unknown[] }).receipts
          : parsed && typeof parsed === 'object' && Array.isArray((parsed as { 回单?: unknown }).回单)
            ? (parsed as { 回单: unknown[] }).回单
            : undefined
      if (!list) return fail('JSON 应为回单数组，或包含 receipts / 回单 数组的对象。')
      const now = new Date().toISOString()
      const outcome = importReceipts(current.ledger, list, { kind: 'json', sourceLabel: '页面粘贴 JSON 合并', now })
      if (!outcome.added.length && outcome.invalid.length && !outcome.duplicates.length) {
        return fail(`没有可导入的回单：${outcome.invalid[0].reason}`)
      }
      const error = commit({ ...current, ledger: outcome.ledger })
      return error ? fail(error) : ok(outcome.message + (outcome.invalid.length ? ` 首张无效：${outcome.invalid[0].reason}` : ''))
    },

    /** 手工登记一张回单。 */
    addReceipt(draft: ReceiptDraft): ActionFeedback {
      if (current.role !== 'operator') return fail('请切换到录入员后登记回单。')
      const outcome = addManualReceipt(current.ledger, draft, new Date().toISOString())
      if (outcome.error) return fail(outcome.error)
      const error = commit({ ...current, ledger: outcome.ledger })
      return error ? fail(error) : ok(outcome.message)
    },

    /** 复核挂起/暂停件；确认报废时由领域层签发补切单。 */
    reviewPiece(groupKey: string, decision: ReviewDecision, note: string): ActionFeedback {
      if (current.role !== 'reviewer') return fail('请切换到复核员后再做复核裁定。')
      if (!note.trim()) return fail('请填写复核说明。')
      const result = applyLedgerReview(current.ledger, groupKey, decision, note, '复核员', new Date().toISOString())
      if (result.error || !result.ledger) return fail(result.error || '复核未能保存。')
      const error = commit({ ...current, ledger: result.ledger })
      if (error) return fail(error)
      if (decision === 'scrap' && result.recut) {
        return ok(`复核已确认报废，补切单 ${result.recut.id} 已签发，等待锯台领取；该件在复核后按“原件+补切最多 1 件合格”结算。`)
      }
      return ok('复核结论已记录，该件按复核口径结算；原件与补切件合计最多计 1 件合格。')
    },

    /** 登记补切领工（领工记录保留，不影响后续暂停）。 */
    pickupRecut(recutId: string, picker: string, pickNote: string): ActionFeedback {
      if (current.role !== 'operator') return fail('请切换到录入员后登记补切领工。')
      const result = pickLedgerRecut(current.ledger, recutId, picker, pickNote, new Date().toISOString())
      if (result.error || !result.recut) return fail(result.error || '领工登记失败。')
      const error = commit({ ...current, ledger: result.ledger })
      return error ? fail(error) : ok(`领工记录已留存：${result.recut.picker} 已领取补切单 ${recutId}。`)
    },

    /** 恢复内置演练数据（演示重置，任何身份可用）。 */
    resetLedger(): ActionFeedback {
      const error = commit({ ...current, ledger: createSeedLedger() })
      return error ? fail(error) : ok('回单演练数据已重置为初始状态：两锯台各有离线批次，冲突件待复核。')
    },
  }
}

export const workspace = createWorkspace()
