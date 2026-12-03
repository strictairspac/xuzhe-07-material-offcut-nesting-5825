<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useWorkspace, workspace } from '../../store'
import { SAW_TABLES, nextReceiptNo, type ReceiptDraft, type SawTableId } from '../../domain/receipts'

const props = defineProps<{ presetTable: string }>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()

const app = useWorkspace()
const ledger = computed(() => app.state.ledger)
const table = computed<SawTableId>(() => (SAW_TABLES.some(item => item.id === props.presetTable) ? props.presetTable as SawTableId : 'saw-1'))

function localInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const form = reactive<ReceiptDraft>({
  receiptNo: nextReceiptNo(ledger.value, table.value),
  tableId: table.value,
  recordedAt: localInput(new Date()),
  orderId: ledger.value.orders[0]?.id ?? '',
  partId: ledger.value.orders[0]?.lines[0]?.partId ?? '',
  pieceNo: '1',
  result: 'qualified',
  worker: SAW_TABLES.find(item => item.id === table.value)?.worker ?? '',
  note: '',
  recutId: '',
  source: 'manual',
})
const error = ref('')

const order = computed(() => ledger.value.orders.find(item => item.id === form.orderId))
const line = computed(() => order.value?.lines.find(item => item.partId === form.partId))
const pieceOptions = computed(() => Array.from({ length: line.value?.quantity ?? 1 }, (_, index) => String(index + 1)))
const recutOptions = computed(() => ledger.value.recuts.filter(recut =>
  recut.orderId === form.orderId && recut.partId === form.partId && recut.pieceNo === form.pieceNo))

function changeOrder() {
  form.partId = order.value?.lines[0]?.partId ?? ''
  form.pieceNo = '1'
  form.recutId = ''
}
function changePart() {
  form.pieceNo = '1'
  form.recutId = ''
}
function submit() {
  const draft: ReceiptDraft = {
    ...form,
    receiptNo: form.receiptNo.trim(),
    worker: form.worker?.trim(),
    note: form.note?.trim(),
    recordedAt: form.recordedAt ? new Date(form.recordedAt).toISOString() : new Date().toISOString(),
    recutId: form.recutId || undefined,
  }
  const result = workspace.addReceipt(draft)
  if (result.error) {
    error.value = result.error
    return
  }
  emit('saved', result.message)
  emit('close')
}
</script>

<template>
  <div class="edit-layer" @keydown.esc="$emit('close')">
    <section class="edit-sheet" role="dialog" aria-modal="true" aria-labelledby="receipt-entry-title">
      <div class="editor-title">
        <h2 id="receipt-entry-title">手工登记锯台回单</h2>
        <AppButton @click="$emit('close')">关闭</AppButton>
      </div>
      <form class="form-grid entry-form-grid" novalidate @submit.prevent="submit">
        <div class="form-grid compact">
          <label class="field"><span>回单号</span><input v-model="form.receiptNo" data-testid="entry-receipt-no" /></label>
          <label class="field"><span>锯台</span>
            <select v-model="form.tableId">
              <option v-for="item in SAW_TABLES" :key="item.id" :value="item.id">{{ item.name }}（{{ item.worker }}）</option>
            </select>
          </label>
        </div>
        <div class="form-grid compact">
          <label class="field"><span>记录时间</span><input v-model="form.recordedAt" type="datetime-local" /></label>
          <label class="field"><span>锯工</span><input v-model="form.worker" placeholder="记回单的锯工" /></label>
        </div>
        <label class="field"><span>当初签发的签发单</span>
          <select v-model="form.orderId" data-testid="entry-order" @change="changeOrder">
            <option v-for="item in ledger.orders" :key="item.id" :value="item.id">{{ item.id }} · {{ item.title }}</option>
          </select>
        </label>
        <div class="form-grid compact">
          <label class="field"><span>零件（按签发单）</span>
            <select v-model="form.partId" data-testid="entry-part" @change="changePart">
              <option v-for="part in order?.lines ?? []" :key="part.partId" :value="part.partId">{{ part.partId }} · {{ part.partName }}（签 {{ part.quantity }} 件）</option>
            </select>
          </label>
          <label class="field"><span>件号</span>
            <select v-model="form.pieceNo" data-testid="entry-piece">
              <option v-for="piece in pieceOptions" :key="piece" :value="piece">第 {{ piece }} 件</option>
            </select>
          </label>
        </div>
        <fieldset class="field" style="border:0;padding:0">
          <span>回单结果</span>
          <div class="radio-row" data-testid="entry-result">
            <label><input v-model="form.result" type="radio" value="qualified" />合格</label>
            <label><input v-model="form.result" type="radio" value="scrap" />报废</label>
          </div>
        </fieldset>
        <label class="field"><span>关联补切单（仅补切件回单时选择）</span>
          <select v-model="form.recutId" :disabled="!recutOptions.length">
            <option value="">{{ recutOptions.length ? '不关联（原件回单）' : '该件暂无补切单' }}</option>
            <option v-for="recut in recutOptions" :key="recut.id" :value="recut.id">{{ recut.id }} · {{ recut.status === 'picked' ? '已领工' : '待领取' }}</option>
          </select>
        </label>
        <label class="field"><span>备注</span><textarea v-model="form.note" rows="2" placeholder="串件、崩边、补切说明等" /></label>
        <p v-if="error" class="feedback" role="alert">{{ error }}</p>
        <div class="actions action-row">
          <AppButton primary type="submit" data-testid="entry-submit">登记并并入台账</AppButton>
          <AppButton @click="$emit('close')">取消</AppButton>
        </div>
      </form>
    </section>
  </div>
</template>
