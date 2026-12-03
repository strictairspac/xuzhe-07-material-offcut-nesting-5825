<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspace } from '../../store'
import { reconcile } from '../../domain/receipts'
import { rowTime } from '../../core/workspace'

const app = useWorkspace()
const recon = computed(() => reconcile(app.state.ledger))

const orderCards = computed(() => app.state.ledger.orders.map(order => {
  const lines = recon.value.lines.filter(line => line.order.id === order.id)
  const recuts = app.state.ledger.recuts.filter(recut => recut.orderId === order.id)
  return {
    order,
    lines,
    issued: lines.reduce((sum, line) => sum + line.issued, 0),
    qualified: lines.reduce((sum, line) => sum + line.qualified, 0),
    scrap: lines.reduce((sum, line) => sum + line.scrap, 0),
    open: lines.reduce((sum, line) => sum + line.open, 0),
    recutCount: recuts.length,
    recutPicked: recuts.filter(recut => recut.status === 'picked').length,
  }
}))
</script>

<template>
  <div class="accounts-view">
    <section class="panel" style="margin-bottom:18px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
      <p style="margin:0;max-width:90ch">
        记工口径：每张签发单独立成账，零件按<b>当初签发的单号</b>归集；同一零件编号出现在不同签发单时分别计件（例如两张单里的 WO-A01 抽屉前板互不冲抵）。
        每个签发件号下，原件与补切件合并结算，<b>最多计 1 件合格</b>；挂起 / 暂停件不计入合格数。
      </p>
    </section>

    <article v-for="card in orderCards" :key="card.order.id" class="panel order-card" :data-testid="`order-card-${card.order.id}`">
      <header class="order-head">
        <div>
          <h2>{{ card.order.title }}</h2>
          <div class="order-meta">
            <span class="mono">签发单 {{ card.order.id }} · {{ rowTime(card.order.issuedAt) }} · 签发人 {{ card.order.issuer }}</span>
            <span>{{ card.order.note }}</span>
          </div>
        </div>
        <div class="order-totals">
          <StatusPill tone="neutral">签发 {{ card.issued }} 件</StatusPill>
          <StatusPill tone="good">合格计 {{ card.qualified }} 件</StatusPill>
          <StatusPill tone="warn">报废 {{ card.scrap }} 件</StatusPill>
          <StatusPill :tone="card.open ? 'warn' : 'good'">{{ card.open ? `${card.open} 件未结` : '全部结算' }}</StatusPill>
          <StatusPill tone="neutral">补切 {{ card.recutPicked }}/{{ card.recutCount }} 已领</StatusPill>
        </div>
      </header>
      <div class="order-body table-scroll">
        <table class="group-table" aria-label="按签发单的零件记工台账">
          <thead><tr>
            <th scope="col" style="width:64px">件号</th>
            <th scope="col">零件 / 签发</th>
            <th scope="col" style="min-width:260px">回单记录</th>
            <th scope="col" style="width:210px">状态</th>
            <th scope="col" style="width:70px;text-align:center">合格计</th>
            <th scope="col" style="width:70px;text-align:center">报废</th>
            <th scope="col" style="width:250px">结算说明</th>
          </tr></thead>
          <tbody v-for="line in card.lines" :key="line.line.partId">
            <tr class="line-subtotal">
              <td colspan="7" style="background:var(--bg);font-size:12.5px;color:var(--muted);padding:8px 16px">
                {{ line.line.partId }} {{ line.line.partName }} · {{ line.line.spec ?? '' }} · 本零件签发 {{ line.issued }} 件
                ｜ 行合计：合格 <b class="q-num">{{ line.qualified }}</b> · 报废 <b class="s-num">{{ line.scrap }}</b> · 未结 {{ line.open }}
              </td>
            </tr>
            <tr v-for="group in line.groups" :key="group.key" :data-testid="`group-row-${group.orderId}-${group.partId}-${group.pieceNo}`">
              <td class="num">第 {{ group.pieceNo }} 件</td>
              <td><strong>{{ group.partName }}</strong><br /><small class="mono">{{ group.partId }}</small></td>
              <td>
                <div class="slip-list">
                  <span v-for="receipt in group.receipts" :key="receipt.receiptNo" class="slip-chip">
                    <span class="slip-no">{{ receipt.receiptNo }}</span>
                    <span class="result-tag" :class="receipt.result">{{ receipt.result === 'qualified' ? '合格' : '报废' }}</span>
                    <span class="slip-table">{{ receipt.recutId ? '补切件' : '原件' }} · {{ receipt.tableName }}</span>
                  </span>
                  <small v-if="!group.receipts.length" style="color:var(--muted)">暂无回单</small>
                </div>
              </td>
              <td><StatusPill :tone="group.tone">{{ group.statusLabel }}</StatusPill></td>
              <td class="num q-num">{{ group.qualifiedCount }}</td>
              <td class="num s-num">{{ group.scrapCount }}</td>
              <td class="cap-cell">{{ group.capNote }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>
  </div>
</template>
