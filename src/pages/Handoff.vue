<script setup lang="ts">
import { computed, ref } from 'vue'
import SectionHead from '../components/SectionHead.vue'
import HandoffMerge from '../components/handoff/HandoffMerge.vue'
import HandoffAccounts from '../components/handoff/HandoffAccounts.vue'
import HandoffReview from '../components/handoff/HandoffReview.vue'
import HandoffSign from '../components/handoff/HandoffSign.vue'
import { useWorkspace } from '../store'
import { reconcile } from '../domain/receipts'

type TabKey = 'merge' | 'accounts' | 'review' | 'sign'
const app = useWorkspace()
const tab = ref<TabKey>('merge')
const tabs: { key: TabKey; label: string; testId: string }[] = [
  { key: 'merge', label: '回单合并', testId: 'tab-merge' },
  { key: 'accounts', label: '记工台账', testId: 'tab-accounts' },
  { key: 'review', label: '复核补切', testId: 'tab-review' },
  { key: 'sign', label: '演算签发', testId: 'tab-sign' },
]
const alertCount = computed(() => {
  const summary = reconcile(app.state.ledger).summary
  return summary.suspended + summary.paused
})
function navigate(key: string) {
  if (tabs.some(item => item.key === key)) tab.value = key as TabKey
}
</script>

<template>
  <main>
    <SectionHead
      title="锯房交接"
      hint="两个锯台各自离线记回单，交班到本页合并：同一张回单重试导入不重复计件，零件按当初签发的单分别记工；同件合格与报废并存即挂起等复核，其余零件照常记完工；复核确认报废才发补切，补切领走后又来相反回单则留存领工记录并暂停结算，复核后原件与补切件合计最多算一件合格。"
    >
      <StatusPill :tone="alertCount ? 'warn' : 'good'" data-testid="handoff-alert">
        {{ alertCount ? `${alertCount} 件挂起 / 暂停待复核` : '回单结算无挂起' }}
      </StatusPill>
    </SectionHead>

    <nav class="handoff-tabs" role="tablist" aria-label="锯房交接分区">
      <button
        v-for="item in tabs"
        :key="item.key"
        role="tab"
        type="button"
        :aria-selected="tab === item.key"
        class="tab"
        :class="{ active: tab === item.key }"
        :data-testid="item.testId"
        @click="tab = item.key"
      >
        {{ item.label }}
        <span v-if="item.key === 'review' && alertCount" class="tab-badge" data-testid="review-badge">{{ alertCount }}</span>
      </button>
    </nav>

    <HandoffMerge v-if="tab === 'merge'" @navigate="navigate" />
    <HandoffAccounts v-else-if="tab === 'accounts'" />
    <HandoffReview v-else-if="tab === 'review'" />
    <HandoffSign v-else />
  </main>
</template>
