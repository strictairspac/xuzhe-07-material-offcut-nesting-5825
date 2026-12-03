<script setup lang="ts">
import { ref } from 'vue'
import { useWorkspace, workspace } from '../../store'
import type { RecutOrder } from '../../domain/receipts'
import { rowTime } from '../../core/workspace'

const props = defineProps<{ recut: RecutOrder }>()
const emit = defineEmits<{ acted: [message: string] }>()

const app = useWorkspace()
const picker = ref('')
const pickNote = ref('')
const error = ref('')

function submit() {
  error.value = ''
  const result = workspace.pickupRecut(props.recut.id, picker.value, pickNote.value)
  if (result.error) {
    error.value = result.error
    return
  }
  picker.value = ''
  pickNote.value = ''
  emit('acted', result.message)
}

function switchOperator() {
  workspace.role('operator')
}
</script>

<template>
  <article class="recut-card" :class="{ picked: recut.status === 'picked' }" :data-testid="`recut-card-${recut.id}`">
    <h3>{{ recut.id }}</h3>
    <div class="recut-meta">
      <span>{{ recut.orderId }} · {{ recut.partName }}（{{ recut.partId }}）· 原第 {{ recut.pieceNo }} 件的补切</span>
      <span>关联复核 {{ recut.reviewId }} · 签发于 {{ rowTime(recut.issuedAt) }}</span>
    </div>

    <template v-if="recut.status === 'picked'">
      <div class="kept-record" data-testid="pickup-record">
        <strong>领工记录已留存</strong><br />
        {{ recut.picker }} 于 {{ rowTime(recut.pickedAt ?? recut.issuedAt) }} 领走补切件。
        <template v-if="recut.pickNote"><br />{{ recut.pickNote }}</template>
        <br /><small>即使之后收到相反回单、该件暂停结算，本条领工记录也不会删除或回滚。</small>
      </div>
    </template>
    <template v-else>
      <form v-if="app.state.role === 'operator'" class="pickup-form" novalidate @submit.prevent="submit">
        <div class="form-grid compact">
          <label class="field"><span>领走锯工</span><input v-model="picker" placeholder="如：林阿满" data-testid="pickup-picker" /></label>
          <label class="field"><span>领工备注</span><input v-model="pickNote" placeholder="补切用途 / 班次" /></label>
        </div>
        <p v-if="error" class="feedback" role="alert">{{ error }}</p>
        <div class="actions"><AppButton primary type="submit" data-testid="pickup-submit">登记领工</AppButton></div>
      </form>
      <div v-else class="role-hint" style="padding:8px 12px">
        <span>补切领工由录入员登记。</span>
        <AppButton class="small-button" data-testid="pickup-switch-operator" @click="switchOperator">切换为录入员</AppButton>
      </div>
    </template>
  </article>
</template>
