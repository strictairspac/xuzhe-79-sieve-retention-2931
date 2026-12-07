<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef } from 'vue'
import SectionHead from '../components/SectionHead.vue'
import AllocationPanel from '../components/retention/AllocationPanel.vue'
import RequisitionDesk from '../components/retention/RequisitionDesk.vue'
import CurveReviewPanel from '../components/retention/CurveReviewPanel.vue'
import CertificatePanel from '../components/retention/CertificatePanel.vue'
import AuditPanel from '../components/retention/AuditPanel.vue'
import { retentionWorkspace } from '../core/retentionStore'
import type { RetentionState } from '../domain/retention'

const state = shallowRef<RetentionState>(retentionWorkspace.stateSnapshot())
let unsubscribe: (() => void) | undefined

onMounted(() => {
  unsubscribe = retentionWorkspace.subscribe(() => {
    state.value = retentionWorkspace.stateSnapshot()
  })
})

onUnmounted(() => {
  unsubscribe?.()
})
</script>

<template>
  <main data-testid="retention-page">
    <SectionHead
      title="留样复核工作台"
      hint="同批河砂甲乙两组平行筛分闭合双超差：在此完成唯一留样的分配裁定、跨标签页领料并发控制、拆封/归还与幂等重试，并在签发时区分复称曲线与原称曲线。"
    >
      <RouterLink class="app-link" to="/workbench">返回筛分曲线复核 →</RouterLink>
    </SectionHead>
    <div class="rt-stack">
      <AllocationPanel :state="state" />
      <RequisitionDesk :state="state" />
      <CurveReviewPanel :state="state" />
      <CertificatePanel :state="state" />
      <AuditPanel :state="state" />
    </div>
  </main>
</template>
