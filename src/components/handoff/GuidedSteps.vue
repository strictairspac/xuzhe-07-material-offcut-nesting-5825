<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace, workspace } from '../../store'
import type { ActionFeedback } from '../../core/state'
import {
  DEMO_CONFLICT_KEY,
  DEMO_REVIEW_FINAL_NOTE,
  DEMO_REVIEW_SCRAP_NOTE,
  reconcile,
} from '../../domain/receipts'

const emit = defineEmits<{ navigate: [tab: string] }>()
const app = useWorkspace()
const notice = ref<{ tone: 'ok' | 'error'; text: string } | undefined>()

const recon = computed(() => reconcile(app.state.ledger))
const conflictGroup = computed(() => recon.value.groups.find(group => group.key === DEMO_CONFLICT_KEY))
const batchA = computed(() => app.state.ledger.staged.find(batch => batch.id === 'BATCH-A-0840'))
const batchB = computed(() => app.state.ledger.staged.find(batch => batch.id === 'BATCH-B-0910'))
const batchLate = computed(() => app.state.ledger.staged.find(batch => batch.id === 'BATCH-A-LATE-1032'))
const recutForConflict = computed(() => app.state.ledger.recuts.find(recut => recut.groupKey === DEMO_CONFLICT_KEY))

const hasReceipt = (receiptNo: string) => app.state.ledger.receipts.some(receipt => receipt.receiptNo === receiptNo)
const allInBatch = (batchId: string) => {
  const batch = app.state.ledger.staged.find(item => item.id === batchId)
  return !!batch && batch.receipts.every(receipt => hasReceipt(receipt.receiptNo))
}
const retryADone = computed(() => !!batchA.value && app.state.ledger.merges.some(merge =>
  merge.kind === 'batch' &&
  merge.sourceLabel === batchA.value?.label &&
  merge.added === 0 &&
  merge.duplicates === batchA.value?.receipts.length))

function show(result: ActionFeedback) {
  notice.value = result.error ? { tone: 'error', text: result.error } : { tone: 'ok', text: result.message }
}
function resetDemo() {
  show(workspace.resetLedger())
}
/** 演练脚本是演示向导：允许按步骤自动切换页面身份；日常权限仍由各操作区强制。 */
function ensureRole(role: 'operator' | 'reviewer') {
  if (app.state.role !== role) workspace.role(role)
}

const steps = computed(() => [
  {
    id: 'import-a', index: 1, testId: 'guided-import-a', title: '合并一号锯台离线批',
    desc: '导入 08:40 甲台 4 张回单（含抽屉前板 WO-A01 第 1 件的合格单 HD-A-001）。',
    done: allInBatch('BATCH-A-0840'),
    run: () => show(workspace.importBatch('BATCH-A-0840')),
  },
  {
    id: 'retry-a', index: 2, testId: 'guided-retry-a', title: '重试导入同一批',
    desc: '原样再导一次：4 张全部按回单号去重跳过，计件数不变。',
    done: retryADone.value,
    run: () => show(workspace.importBatch('BATCH-A-0840')),
  },
  {
    id: 'import-b', index: 3, testId: 'guided-import-b', title: '合并二号锯台离线批',
    desc: '导入乙台 5 张回单；HD-B-003 对同一件 WO-A01-1 报报废，与 HD-A-001 形成冲突。',
    done: allInBatch('BATCH-B-0910'),
    run: () => show(workspace.importBatch('BATCH-B-0910')),
  },
  {
    id: 'view-conflict', index: 4, testId: 'guided-view-conflict', title: '查看挂起件与照常记工',
    desc: '冲突件挂起等复核；其余 7 个已回单件照常计入完工，两张签发单分别记账。',
    done: !!conflictGroup.value?.conflict,
    run: () => emit('navigate', 'review'),
  },
  {
    id: 'review-scrap', index: 5, testId: 'guided-review-scrap', title: '复核确认报废 · 签发补切',
    desc: '切换复核员裁定 HD-A-001 / HD-B-003 冲突：报废成立，系统自动签发补切单。',
    done: !!conflictGroup.value?.reviews.some(review => review.decision === 'scrap') || !!recutForConflict.value,
    run: () => {
      ensureRole('reviewer')
      show(workspace.reviewPiece(DEMO_CONFLICT_KEY, 'scrap', DEMO_REVIEW_SCRAP_NOTE))
      emit('navigate', 'review')
    },
  },
  {
    id: 'pickup', index: 6, testId: 'guided-pickup', title: '登记补切领工',
    desc: '录入员登记林阿满领走补切件；领工记录此后一直保留。',
    done: recutForConflict.value?.status === 'picked',
    run: () => {
      ensureRole('operator')
      const recut = recutForConflict.value
      if (!recut) {
        notice.value = { tone: 'error', text: '补切单尚未签发，请先执行第 5 步复核。' }
        return
      }
      if (recut.status === 'picked') {
        notice.value = { tone: 'ok', text: `领工记录已存在：${recut.picker} 领取 ${recut.id}。` }
        return
      }
      show(workspace.pickupRecut(recut.id, '林阿满', '演练登记：补切件已领走，按原签发单号 QF-07-1203-A 与件号 1 补切。'))
    },
  },
  {
    id: 'import-late', index: 7, testId: 'guided-import-late', title: '导入交班后相反回单',
    desc: '甲台 10:32 补记 HD-A-005：同一件又报合格（与报废裁定相反）。领工记录保留，该件暂停结算。',
    done: !!batchLate.value?.receipts.every(receipt => hasReceipt(receipt.receiptNo)),
    run: () => {
      ensureRole('operator')
      show(workspace.importBatch('BATCH-A-LATE-1032'))
    },
  },
  {
    id: 'review-final', index: 8, testId: 'guided-review-final', title: '二次复核 · 合并上限 1 件',
    desc: '复核裁定原件合格：原件与补切件合起来最多算 1 件合格，不重复计件。',
    done: conflictGroup.value?.phase === 'resolved' && conflictGroup.value.qualifiedCount === 1,
    run: () => {
      ensureRole('reviewer')
      show(workspace.reviewPiece(DEMO_CONFLICT_KEY, 'qualified', DEMO_REVIEW_FINAL_NOTE))
      emit('navigate', 'accounts')
    },
  },
])
</script>

<template>
  <section class="panel guided" aria-labelledby="guided-title">
    <div class="guided-head">
      <div>
        <h2 id="guided-title">交班演练脚本 · 两锯台回单合并</h2>
        <p>按 1 → 8 步点击即可复现完整规则链：离线分批 → 合并去重 → 冲突挂起 → 复核报废发补切 → 领工留存 → 相反回单暂停 → 复核后合并封顶 1 件合格。</p>
      </div>
      <AppButton class="small-button" data-testid="reset-demo" @click="resetDemo">重置演练数据</AppButton>
    </div>
    <div class="guided-steps">
      <article v-for="step in steps" :key="step.id" class="guided-step" :class="{ done: step.done }" :data-testid="`guided-step-${step.id}`">
        <span class="step-index">{{ step.done ? '✓' : step.index }}</span>
        <div>
          <h3>{{ step.title }}</h3>
          <p>{{ step.desc }}</p>
          <div class="actions">
            <AppButton primary :data-testid="step.testId" @click="step.run()">{{ step.done ? '再次执行' : '执行本步' }}</AppButton>
            <span v-if="step.done" class="step-state">已完成</span>
          </div>
        </div>
      </article>
    </div>
    <p v-if="notice" class="notice" :class="notice.tone" role="status">{{ notice.text }}</p>
  </section>
</template>
