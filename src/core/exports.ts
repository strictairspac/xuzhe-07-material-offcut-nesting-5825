import type { Handoff, Snapshot } from './types'
import type { ReceiptLedger } from '../domain/receipts'
import { reconcile } from '../domain/receipts'
import { meta } from './workspace'

function downloadJson(filename: string, payload: unknown) {
  const text = JSON.stringify(payload, null, 2)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), {
    href: url,
    download: filename,
  })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportHandoff(run: Snapshot, handoff?: Handoff) {
  downloadJson(meta.slug + '-' + run.id.slice(0, 8) + '.json', { workspace: meta.title, run, handoff: handoff ?? null })
}

/** 导出锯房回单合并台账：原始回单、复核、补切、合并记录与投影结算口径。 */
export function exportLedger(ledger: ReceiptLedger) {
  const reconciliation = reconcile(ledger)
  downloadJson(meta.slug + '-saw-receipts-' + new Date().toISOString().slice(0, 10) + '.json', {
    workspace: meta.title,
    exportedAt: new Date().toISOString(),
    ledger,
    settlement: { summary: reconciliation.summary, lines: reconciliation.lines.map(line => ({
      orderId: line.order.id,
      partId: line.line.partId,
      partName: line.line.partName,
      issued: line.issued,
      qualified: line.qualified,
      scrap: line.scrap,
      open: line.open,
      groups: line.groups.map(group => ({
        pieceNo: group.pieceNo,
        phase: group.phase,
        statusLabel: group.statusLabel,
        qualifiedCount: group.qualifiedCount,
        scrapCount: group.scrapCount,
        receiptNos: group.receipts.map(receipt => receipt.receiptNo),
        recutIds: group.recuts.map(recut => recut.id),
      })),
    })) },
  })
}
