<script setup lang="ts">
import { ref } from 'vue'
import type { AuditEvent, RetentionState } from '../../domain/retention'
import { retentionWorkspace } from '../../core/retentionStore'
import { rowTime } from '../../core/workspace'

const props = defineProps<{ state: RetentionState }>()
const resetMessage = ref('')
const resetting = ref(false)

const typeLabels: Record<AuditEvent['type'], string> = {
  decision: '裁定',
  submit: '申请',
  issue: '签发',
  reject: '拒签',
  cancel_return: '归还',
  open_consume: '拆封耗用',
  reweigh_save: '复称',
  certify: '签发凭证',
  reset: '重置',
}

async function resetDemo() {
  const ok = window.confirm('确定重置留样复核台？将清空本机所有领料、复称与签发记录，并恢复“留样 1 份在库、裁定归乙组”的课堂初始场景。')
  if (!ok) return
  resetting.value = true
  resetMessage.value = ''
  try {
    const outcome = await retentionWorkspace.resetDemo()
    resetMessage.value = outcome.message
  } finally {
    resetting.value = false
  }
}
</script>

<template>
  <section class="panel" data-testid="audit-panel">
    <div class="actions" style="justify-content: space-between">
      <div>
        <span class="rt-kicker">台账审计流水</span>
        <h2 style="margin:4px 0 0">每一次申领、扣料、归还、耗用与签发都留痕</h2>
      </div>
      <button type="button" class="app-button secondary" data-testid="reset-demo" :disabled="resetting" @click="resetDemo">
        {{ resetting ? '重置中…' : '重置课堂演示数据' }}
      </button>
    </div>
    <p v-if="resetMessage" class="feedback" data-testid="reset-message">{{ resetMessage }}</p>
    <ol class="rt-audit" data-testid="audit-log">
      <li v-for="event in [...props.state.audit].reverse()" :key="event.seq" :data-testid="`audit-event-${event.seq}`">
        <span class="rt-audit-seq">#{{ String(event.seq).padStart(3, '0') }}</span>
        <span class="rt-audit-time">{{ rowTime(event.at) }}</span>
        <span class="rt-audit-msg">
          <span class="rt-audit-type">{{ typeLabels[event.type] }}</span>{{ event.message }}
          <small v-if="event.requestId" class="muted">（{{ event.requestId }}）</small>
        </span>
      </li>
    </ol>
  </section>
</template>
