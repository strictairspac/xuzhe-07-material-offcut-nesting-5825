<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace } from '../../store'
import { reconcile } from '../../domain/receipts'
import ReviewCard from './ReviewCard.vue'
import RecutPickupCard from './RecutPickupCard.vue'

const app = useWorkspace()
const recon = computed(() => reconcile(app.state.ledger))
const notice = ref<{ tone: 'ok' | 'error'; text: string } | undefined>()

const heldGroups = computed(() => recon.value.groups.filter(group => group.phase === 'suspended' || group.phase === 'paused'))
const resolvedGroups = computed(() => recon.value.groups.filter(group => group.phase === 'resolved'))
const recuts = computed(() => app.state.ledger.recuts)
const issuedRecuts = computed(() => recuts.value.filter(recut => recut.status === 'issued').length)

function onActed(message: string) {
  notice.value = { tone: 'ok', text: message }
}
</script>

<template>
  <div class="review-view">
    <div class="stat-chips">
      <div class="stat-chip warn"><span class="stat-value">{{ recon.summary.suspended }}</span><span class="stat-label">合格/报废冲突待复核</span></div>
      <div class="stat-chip warn"><span class="stat-value">{{ recon.summary.paused }}</span><span class="stat-label">相反回单暂停结算</span></div>
      <div class="stat-chip accent"><span class="stat-value">{{ issuedRecuts }}</span><span class="stat-label">补切待领取</span></div>
      <div class="stat-chip good"><span class="stat-value">{{ recon.summary.recutPicked }}</span><span class="stat-label">补切已领工（记录留存）</span></div>
      <div class="stat-chip good"><span class="stat-value">{{ recon.summary.resolved }}</span><span class="stat-label">已复核结案</span></div>
    </div>

    <p v-if="notice" class="notice ok" role="status">{{ notice.text }}</p>

    <section class="review-grid" aria-label="待复核件">
      <ReviewCard v-for="group in heldGroups" :key="group.key" :group="group" @acted="onActed" />
      <section v-if="!heldGroups.length" class="panel empty" style="padding:30px;text-align:center">
        当前没有挂起或暂停结算的件。<br />
        同一签发件同时出现合格与报废回单时，会自动挂起到这里；其余零件照常记完工。
      </section>
    </section>

    <section class="panel recut-section" style="margin-top:20px">
      <div class="actions" style="justify-content:space-between">
        <h2 style="margin:0">补切单与领工记录</h2>
        <StatusPill tone="neutral">{{ recuts.length }} 张补切单 · 复核确认报废后才签发</StatusPill>
      </div>
      <div class="recut-grid" style="margin-top:14px">
        <RecutPickupCard v-for="recut in recuts" :key="recut.id" :recut="recut" @acted="onActed" />
      </div>
      <p v-if="!recuts.length" class="empty" style="margin-top:12px">还没有补切单：只有复核确认报废的件才会签发补切。</p>
    </section>

    <details v-if="resolvedGroups.length" class="resolved-details panel" style="margin-top:20px;padding:16px 20px">
      <summary>已复核结案（{{ resolvedGroups.length }} 件）—— 原件与补切合计最多 1 件合格</summary>
      <div class="resolved-list">
        <div v-for="group in resolvedGroups" :key="group.key" class="resolved-row" :data-testid="`resolved-${group.key}`">
          <div>
            <strong>{{ group.orderId }} · {{ group.partName }} {{ group.partId }} · 第 {{ group.pieceNo }} 件</strong>
            <div style="color:var(--muted);font-size:12.5px">{{ group.statusLabel }}</div>
          </div>
          <div class="merge-stats">
            <span class="add">合格计 <b>{{ group.qualifiedCount }}</b></span>
            <span class="bad">报废 <b>{{ group.scrapCount }}</b></span>
            <StatusPill :tone="group.tone">已结案</StatusPill>
          </div>
        </div>
      </div>
    </details>
  </div>
</template>
