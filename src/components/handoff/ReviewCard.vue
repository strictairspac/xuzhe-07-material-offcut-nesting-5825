<script setup lang="ts">
import { ref } from 'vue'
import { useWorkspace, workspace } from '../../store'
import type { PieceGroupView, ReviewDecision } from '../../domain/receipts'
import { rowTime } from '../../core/workspace'

const props = defineProps<{ group: PieceGroupView }>()
const emit = defineEmits<{ acted: [message: string] }>()

const app = useWorkspace()
const note = ref('')
const error = ref('')

function review(decision: ReviewDecision) {
  error.value = ''
  const result = workspace.reviewPiece(props.group.key, decision, note.value || defaultNote(decision))
  if (result.error) {
    error.value = result.error
    return
  }
  note.value = ''
  emit('acted', result.message)
}

function defaultNote(decision: ReviewDecision): string {
  return decision === 'scrap'
    ? '复核回单与首件标识，确认报废成立，签发补切。'
    : '复核相反回单与锯台记录，按复核结论结算，原件与补切合计最多一件合格。'
}

function switchReviewer() {
  workspace.role('reviewer')
}
</script>

<template>
  <article class="group-card is-held" :data-testid="`review-card-${group.key}`">
    <header class="group-card-head">
      <div>
        <h2>{{ group.orderId }} · {{ group.partName }} <span class="mono">{{ group.partId }}</span> · 第 {{ group.pieceNo }} 件</h2>
        <div class="group-sub">件标识：签发单 {{ group.orderId }} ／ 零件 {{ group.partId }} ／ 件号 {{ group.pieceNo }}（原件与补切件同组）</div>
      </div>
      <StatusPill :tone="group.tone" :data-testid="`group-status-${group.phase}`">{{ group.statusLabel }}</StatusPill>
    </header>
    <div class="group-card-body">
      <div class="conflict-slips">
        <div v-for="receipt in group.receipts" :key="receipt.receiptNo" class="slip-chip" style="width:100%;justify-content:space-between" :data-testid="`conflict-slip-${receipt.receiptNo}`">
          <span>
            <span class="slip-no">{{ receipt.receiptNo }}</span>
            <span class="slip-table"> · {{ receipt.tableName }} · {{ rowTime(receipt.recordedAt) }}{{ receipt.recutId ? ` · 补切件 ${receipt.recutId}` : ' · 原件' }}</span>
          </span>
          <span class="result-tag" :class="receipt.result">{{ receipt.result === 'qualified' ? '合格' : '报废' }}</span>
        </div>
      </div>

      <div class="timeline" aria-label="复核与补切时间线">
        <div v-for="reviewEvent in group.reviews" :key="reviewEvent.id" class="timeline-event review" :data-testid="`review-event-${reviewEvent.id}`">
          <h4>复核裁定：{{ reviewEvent.decision === 'scrap' ? '确认报废' : '确认合格' }} <small class="event-time">· {{ rowTime(reviewEvent.at) }} · {{ reviewEvent.reviewer }}</small></h4>
          <p>{{ reviewEvent.note }}</p>
          <p><small>覆盖回单 {{ reviewEvent.coveredReceiptNos.length }} 张<template v-if="reviewEvent.recutId"> · 已签发补切单 {{ reviewEvent.recutId }}</template></small></p>
        </div>
        <div v-for="recut in group.recuts" :key="recut.id" class="timeline-event" :class="recut.status" :data-testid="`recut-event-${recut.id}`">
          <h4>补切单 {{ recut.id }} · {{ recut.status === 'picked' ? '已领工' : '已签发待领取' }} <small class="event-time">· 签发 {{ rowTime(recut.issuedAt) }}</small></h4>
          <p v-if="recut.status === 'picked'">领工记录：{{ recut.picker }} 于 {{ rowTime(recut.pickedAt ?? recut.issuedAt) }} 领走补切件<template v-if="recut.pickNote">；{{ recut.pickNote }}</template></p>
          <p v-else>复核确认报废后签发，等待锯台领取。</p>
        </div>
      </div>

      <div v-if="app.state.role === 'reviewer'" class="review-form">
        <label class="field"><span>复核说明</span>
          <textarea v-model="note" rows="3" :placeholder="group.phase === 'paused' ? '说明相反回单的核对结论与最终计件口径' : '说明合格/报废冲突的核对结论'"></textarea>
        </label>
        <p v-if="error" class="feedback" role="alert">{{ error }}</p>
        <div class="actions">
          <template v-if="group.phase === 'suspended'">
            <AppButton primary data-testid="review-scrap" @click="review('scrap')">复核确认报废 · 签发补切</AppButton>
            <AppButton data-testid="review-qualified" @click="review('qualified')">复核确认合格</AppButton>
          </template>
          <template v-else>
            <AppButton primary data-testid="review-final-qualified" @click="review('qualified')">二次复核裁定合格 · 合并计 1 件</AppButton>
            <AppButton data-testid="review-final-scrap" @click="review('scrap')">维持报废裁定</AppButton>
          </template>
        </div>
      </div>
      <div v-else class="role-hint">
        <span>复核裁定与补切签发仅复核员可操作；当前身份为{{ app.state.role === 'operator' ? '录入员' : '访客' }}。</span>
        <AppButton class="small-button" data-testid="switch-reviewer" @click="switchReviewer">切换为复核员</AppButton>
      </div>
    </div>
  </article>
</template>
