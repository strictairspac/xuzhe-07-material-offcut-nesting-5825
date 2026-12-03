<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace, workspace } from '../../store'
import type { ActionFeedback } from '../../core/state'
import { exportLedger } from '../../core/exports'
import { rowTime } from '../../core/workspace'
import { reconcile, SAW_TABLES, type StagedBatch } from '../../domain/receipts'
import GuidedSteps from './GuidedSteps.vue'
import ReceiptEntryDialog from './ReceiptEntryDialog.vue'

const emit = defineEmits<{ navigate: [tab: string] }>()
const app = useWorkspace()
const recon = computed(() => reconcile(app.state.ledger))
const notice = ref<{ tone: 'ok' | 'error'; text: string } | undefined>()

function run(action: () => ActionFeedback) {
  const result = action()
  notice.value = result.error ? { tone: 'error', text: result.error } : { tone: 'ok', text: result.message }
}

const jsonText = ref('')
function importJson() {
  run(() => workspace.importJson(jsonText.value))
}
function importBatch(batch: StagedBatch) {
  run(() => workspace.importBatch(batch.id))
}
function exportAll() {
  exportLedger(app.state.ledger)
}

const entryTable = ref<string>('')
function openEntry(tableId: string) {
  entryTable.value = tableId
}
function onSaved(message: string) {
  entryTable.value = ''
  notice.value = { tone: 'ok', text: message }
}

const stationCards = computed(() => SAW_TABLES.map(table => ({
  table,
  batches: app.state.ledger.staged.filter(batch => batch.tableId === table.id),
  rawCount: app.state.ledger.receipts.filter(receipt => receipt.tableId === table.id).length,
})))

// 回单明细表筛选
const query = ref('')
const tableFilter = ref('')
const orderFilter = ref('')
const resultFilter = ref('')
const filteredReceipts = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  return [...app.state.ledger.receipts]
    .sort((a, b) => b.seq - a.seq)
    .filter(receipt =>
      (!tableFilter.value || receipt.tableId === tableFilter.value) &&
      (!orderFilter.value || receipt.orderId === orderFilter.value) &&
      (!resultFilter.value || receipt.result === resultFilter.value) &&
      (!term || [receipt.receiptNo, receipt.partId, receipt.partName, receipt.orderId, receipt.worker ?? '', receipt.note ?? '']
        .some(value => String(value).toLocaleLowerCase().includes(term))))
})

const canWrite = computed(() => app.state.role === 'operator')
const canExport = computed(() => app.state.role !== 'reader')
const summary = computed(() => recon.value.summary)
</script>

<template>
  <div class="handoff-merge">
    <div class="stat-chips" aria-label="回单合并汇总">
      <div class="stat-chip accent"><span class="stat-value">{{ summary.issuedPieces }}</span><span class="stat-label">签发件数（按单）</span></div>
      <div class="stat-chip"><span class="stat-value">{{ summary.receiptTotal }}</span><span class="stat-label">已合并回单（去重）</span></div>
      <div class="stat-chip good"><span class="stat-value">{{ summary.qualified }}</span><span class="stat-label">结算合格计件</span></div>
      <div class="stat-chip warn"><span class="stat-value">{{ summary.scrap }}</span><span class="stat-label">复核/回单报废</span></div>
      <div class="stat-chip warn"><span class="stat-value">{{ summary.suspended + summary.paused }}</span><span class="stat-label">挂起 / 暂停件</span></div>
      <div class="stat-chip"><span class="stat-value">{{ summary.recutPicked }}/{{ summary.recutIssued }}</span><span class="stat-label">补切已领 / 已签发</span></div>
      <div class="stat-chip"><span class="stat-value">{{ summary.duplicateSkips }}</span><span class="stat-label">重试重复跳过</span></div>
    </div>

    <GuidedSteps @navigate="emit('navigate', $event)" />

    <p v-if="notice" class="notice" :class="notice.tone" role="status">{{ notice.text }}</p>
    <p v-if="!canWrite" class="role-hint" style="margin:14px 0 0">当前身份为{{ app.state.role === 'reviewer' ? '复核员' : '访客' }}，回单导入与登记需切换到「录入员」；复核裁定请前往「复核补切」页签。</p>

    <div class="station-grid" style="margin-top:20px">
      <section v-for="card in stationCards" :key="card.table.id" class="panel station-card" :data-testid="`station-${card.table.id}`">
        <div class="station-head">
          <div>
            <h2><span class="station-dot" aria-hidden="true" />{{ card.table.name }}<small class="station-meta" style="font-weight:400"> · 离线记录人 {{ card.table.worker }} · 已合并 {{ card.rawCount }} 张</small></h2>
          </div>
          <AppButton :disabled="!canWrite" :data-testid="`manual-entry-${card.table.id}`" @click="openEntry(card.table.id)">手工登记回单</AppButton>
        </div>

        <article v-for="batch in card.batches" :key="batch.id" class="batch-block" :data-testid="`batch-${batch.testId}`">
          <div class="batch-head">
            <strong>{{ batch.label }}</strong>
            <small>离线时间 {{ rowTime(batch.recordedAt) }} · {{ batch.receipts.length }} 张</small>
          </div>
          <div class="batch-counts">
            <StatusPill tone="neutral">{{ batch.receipts.length }} 张离线回单</StatusPill>
            <StatusPill v-if="batch.importedAt" tone="good">已合并 · {{ rowTime(batch.importedAt) }}</StatusPill>
            <StatusPill v-else tone="warn">尚未合并</StatusPill>
          </div>
          <details class="batch-detail">
            <summary>查看本批回单明细</summary>
            <div class="table-scroll" style="margin-top:8px">
              <table class="mini-table" aria-label="离线批次回单">
                <thead><tr><th>回单号</th><th>零件 / 件号</th><th>签发单</th><th>结果</th></tr></thead>
                <tbody>
                  <tr v-for="receipt in batch.receipts" :key="receipt.receiptNo">
                    <td class="mono">{{ receipt.receiptNo }}</td>
                    <td>{{ receipt.partName }} <span class="mono">{{ receipt.partId }}-{{ receipt.pieceNo }}</span></td>
                    <td class="mono">{{ receipt.orderId }}</td>
                    <td><span class="result-tag" :class="receipt.result">{{ receipt.result === 'qualified' ? '合格' : '报废' }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
          <div class="batch-actions">
            <AppButton primary :disabled="!canWrite" :data-testid="`import-${batch.testId}`" @click="importBatch(batch)">导入合并本批</AppButton>
            <AppButton :disabled="!canWrite" :data-testid="`retry-${batch.testId}`" @click="importBatch(batch)">重试导入（验幂等）</AppButton>
          </div>
        </article>
        <p v-if="!card.batches.length" class="empty">该锯台暂无离线批次。</p>
      </section>
    </div>

    <div class="station-grid" style="margin-top:18px">
      <section class="panel json-card">
        <h2>离线回单 JSON 合并</h2>
        <p>把锯台离线导出的回单数组粘贴到这里，或使用 <code>{ receipts: [...] }</code> 包装。回单号相同的记录重试导入只会去重，不会重复计件；字段支持中英键名（回单号 / 签发单号 / 零件编号 / 件号 / 结果）。</p>
        <label class="field"><span>回单 JSON</span>
          <textarea v-model="jsonText" spellcheck="false" placeholder='[{"receiptNo":"HD-A-001","tableId":"saw-1","orderId":"QF-07-1203-A","partId":"WO-A01","pieceNo":"1","result":"合格"}]' data-testid="json-input" />
        </label>
        <div class="actions action-row">
          <AppButton primary :disabled="!canWrite" data-testid="import-json" @click="importJson">导入 JSON 合并</AppButton>
          <AppButton :disabled="!canExport" data-testid="export-ledger" @click="exportAll">导出回单台账</AppButton>
        </div>
      </section>

      <section class="panel">
        <div class="actions" style="justify-content:space-between"><h2 style="margin:0">交班合并记录</h2><StatusPill tone="neutral">{{ app.state.ledger.merges.length }} 次导入</StatusPill></div>
        <div class="merge-list" style="margin-top:12px">
          <article v-for="merge in app.state.ledger.merges" :key="merge.id" class="merge-row" data-testid="merge-record">
            <div>
              <div class="merge-title">{{ merge.sourceLabel }}</div>
              <div class="merge-time">{{ rowTime(merge.at) }} · {{ merge.kind === 'batch' ? '锯台批次' : merge.kind === 'json' ? 'JSON 导入' : '手工登记' }}</div>
            </div>
            <div class="merge-stats">
              <span>收到 <b>{{ merge.incoming }}</b></span>
              <span class="add">新增 <b>{{ merge.added }}</b></span>
              <span class="dup">重复 <b>{{ merge.duplicates }}</b></span>
              <span v-if="merge.rejected" class="bad">无效 <b>{{ merge.rejected }}</b></span>
            </div>
          </article>
          <p v-if="!app.state.ledger.merges.length" class="empty">还没有合并记录。先导入一号或二号锯台的离线批次。</p>
        </div>
      </section>
    </div>

    <section class="panel" style="margin-top:18px">
      <h2>合并回单明细 <small style="font-weight:400;color:var(--muted)">（{{ filteredReceipts.length }} / {{ app.state.ledger.receipts.length }} 张，按导入顺序倒序）</small></h2>
      <div class="receipt-filters">
        <label class="field"><span>搜索</span><input v-model="query" type="search" placeholder="回单号、零件、签发单、锯工" data-testid="receipt-search" /></label>
        <label class="field"><span>锯台</span>
          <select v-model="tableFilter"><option value="">全部锯台</option><option v-for="table in SAW_TABLES" :key="table.id" :value="table.id">{{ table.name }}</option></select>
        </label>
        <label class="field"><span>签发单</span>
          <select v-model="orderFilter"><option value="">全部签发单</option><option v-for="order in app.state.ledger.orders" :key="order.id" :value="order.id">{{ order.id }}</option></select>
        </label>
        <label class="field"><span>结果</span>
          <select v-model="resultFilter"><option value="">全部结果</option><option value="qualified">合格</option><option value="scrap">报废</option></select>
        </label>
      </div>
      <div class="table-scroll">
        <table aria-label="已合并回单">
          <thead><tr><th scope="col">回单号</th><th scope="col">锯台 / 锯工</th><th scope="col">记录时间</th><th scope="col">签发单</th><th scope="col">零件 · 件号</th><th scope="col">结果</th><th scope="col">关联</th><th scope="col">备注</th></tr></thead>
          <tbody>
            <tr v-for="receipt in filteredReceipts" :key="receipt.receiptNo" :data-testid="`receipt-row-${receipt.receiptNo}`">
              <th scope="row" class="mono">{{ receipt.receiptNo }}</th>
              <td>{{ receipt.tableName }}<br /><small>{{ receipt.worker || '—' }}</small></td>
              <td><small>{{ rowTime(receipt.recordedAt) }}</small></td>
              <td class="mono">{{ receipt.orderId }}</td>
              <td>{{ receipt.partName }}<br /><small class="mono">{{ receipt.partId }} · 第 {{ receipt.pieceNo }} 件</small></td>
              <td><span class="result-tag" :class="receipt.result">{{ receipt.result === 'qualified' ? '合格' : '报废' }}</span></td>
              <td><span v-if="receipt.recutId" class="recut-link">{{ receipt.recutId }}</span><span v-else>原件</span></td>
              <td style="white-space:normal;max-width:260px">{{ receipt.note || '—' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!filteredReceipts.length" class="empty" style="border:0">没有符合筛选条件的回单；合并导入后会出现在这里。</p>
      </div>
    </section>

    <ReceiptEntryDialog v-if="entryTable" :preset-table="entryTable" @close="entryTable = ''" @saved="onSaved" />
  </div>
</template>
