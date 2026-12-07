<script setup lang="ts">
import { computed, ref } from 'vue'
import ResultPanel from '../ResultPanel.vue'
import { GROUP_LABEL } from '../../domain/retention'
import type { Certificate, CurveBundle, RetentionState } from '../../domain/retention'
import { retentionWorkspace } from '../../core/retentionStore'
import { exportCertificate } from '../../core/retentionExport'
import { rowTime } from '../../core/workspace'
import { useWorkspace } from '../../store'

const props = defineProps<{ state: RetentionState }>()
const app = useWorkspace()

const note = ref('')
const busy = ref(false)
const message = ref('')

const certificate = computed<Certificate | undefined>(() => props.state.certificates[0])
const isReviewer = computed(() => app.state.role === 'reviewer')
const consumedYiRequest = computed(() =>
  [...props.state.requests].reverse().find(r => r.group === 'yi' && r.status === 'consumed'),
)
const hasReweigh = computed(() => props.state.reweighs.some(r => r.group === 'yi'))
const canCertify = computed(() => Boolean(props.state.decision && consumedYiRequest.value && hasReweigh.value))

async function certify() {
  if (busy.value) return
  if (!isReviewer.value) {
    message.value = '签发属于复核员权限：请在右上角「演示身份」切换为复核员。'
    return
  }
  if (!note.value.trim()) {
    message.value = '请填写签发说明（例如：乙组以复称曲线计分，甲组原称曲线暂定交接）。'
    return
  }
  busy.value = true
  message.value = ''
  try {
    const outcome = await retentionWorkspace.certify(note.value, '复核员 · 留样复核工作台')
    message.value = outcome.message
    if (outcome.ok) note.value = ''
  } finally {
    busy.value = false
  }
}

function download(cert: Certificate) {
  exportCertificate(cert)
}

function badgeClass(bundle: CurveBundle): string {
  return bundle.provenance === 'reweigh' ? 'is-reweigh' : 'is-original'
}
function badgeText(bundle: CurveBundle): string {
  return bundle.provenance === 'reweigh' ? '复称曲线（来源 reweigh）' : '原称曲线（来源 original）'
}
</script>

<template>
  <section class="panel" data-testid="certificate-panel">
    <div class="actions" style="justify-content: space-between">
      <div>
        <span class="rt-kicker">实习记录签发 · 曲线来源</span>
        <h2 style="margin:4px 0 0">签发复核凭证，分清复称与原称</h2>
      </div>
      <StatusPill :tone="certificate ? 'good' : 'neutral'">{{ certificate ? '凭证已签发' : '待签发' }}</StatusPill>
    </div>

    <div v-if="!certificate" class="rt-cert" style="margin-top:16px" data-testid="certify-form">
      <ul class="rt-checklist">
        <li><span :class="state.decision ? 'rt-ok' : 'rt-no'">{{ state.decision ? '✓' : '✕' }}</span> 留样分配裁定已出具（乙组受领）</li>
        <li><span :class="consumedYiRequest ? 'rt-ok' : 'rt-no'">{{ consumedYiRequest ? '✓' : '✕' }}</span> 乙组领料单已签发并完成拆封登记（拆封即耗用）</li>
        <li><span :class="hasReweigh ? 'rt-ok' : 'rt-no'">{{ hasReweigh ? '✓' : '✕' }}</span> 乙组复称曲线已保存，且与原称快照 ORIG-YI 关联</li>
        <li><span :class="isReviewer ? 'rt-ok' : 'rt-no'">{{ isReviewer ? '✓' : '✕' }}</span> 当前演示身份为复核员（签发权限）</li>
      </ul>
      <label class="field">
        <span>签发说明</span>
        <textarea v-model="note" rows="3" data-testid="certify-note"
          placeholder="例：乙组按拆封留样复称曲线计入成绩；甲组曲线闭合超差，按原称暂定交接并留档。" />
      </label>
      <div class="actions action-row">
        <button type="button" class="app-button primary" data-testid="certify-button"
          :disabled="busy || !isReviewer || !canCertify" @click="certify">
          {{ busy ? '签发中…' : '签发留样复核凭证' }}
        </button>
        <RouterLink class="app-link" to="/handoff">前往原有「实习记录签发」</RouterLink>
      </div>
      <p v-if="!isReviewer" class="feedback" data-testid="role-hint">请切换到复核员后签发；录入员可完成领料与复称录入。</p>
      <p v-else-if="!canCertify" class="feedback">请先完成乙组领料 → 拆封 → 保存复称曲线。</p>
      <p v-if="message" class="feedback" role="alert" data-testid="certify-message">{{ message }}</p>
    </div>

    <article v-else class="rt-cert" data-testid="certificate-card" :data-certificate-id="certificate.id">
      <div class="rt-cert-head">
        <div>
          <h2 data-testid="certificate-title">留样复核签发凭证 {{ certificate.id }}</h2>
          <p style="margin:4px 0 0">{{ rowTime(certificate.at) }} · 签发人：{{ certificate.by }}</p>
          <p class="signed-note" style="margin:10px 0 0" data-testid="certificate-note">{{ certificate.note }}</p>
        </div>
        <div class="actions">
          <button type="button" class="app-button primary" data-testid="cert-export" @click="download(certificate)">导出凭证 JSON</button>
        </div>
      </div>

      <ul class="rt-chain" data-testid="fulfillment-chain">
        <li><span class="rt-chain-dot">裁定</span><span>{{ certificate.decision.id }}：{{ certificate.decision.summary }}</span></li>
        <li><span class="rt-chain-dot">领料</span>
          <span>领料单 <b class="rt-order-id">{{ certificate.fulfillment.requestId }}</b> ·
            {{ certificate.fulfillment.applicant }} · {{ GROUP_LABEL[certificate.fulfillment.group] }} ·
            幂等键 {{ certificate.fulfillment.requestKey.slice(0, 8) }} · 签发 {{ certificate.fulfillment.issuedAt ? rowTime(certificate.fulfillment.issuedAt) : '—' }}</span>
        </li>
        <li><span class="rt-chain-dot">拆封</span>
          <span>{{ certificate.fulfillment.seal === 'opened' ? '已拆封并计耗用' : '未拆封' }} ·
            {{ certificate.fulfillment.openedAt ? rowTime(certificate.fulfillment.openedAt) : '—' }} ·
            标签页 {{ certificate.fulfillment.tabId.slice(0, 8) }}</span>
        </li>
      </ul>

      <div class="rt-cert-curves">
        <section v-for="group in certificate.groups" :key="group.group" :data-testid="`cert-group-${group.group}`">
          <div class="rt-curve-head" style="margin-bottom:10px">
            <div>
              <h3>{{ group.label }} · {{ group.title }}</h3>
              <p class="rt-mark" data-testid="cert-group-mark">{{ group.mark }}</p>
            </div>
            <StatusPill :tone="group.disposition === 'official-reweigh' ? 'good' : 'warn'" data-testid="cert-disposition">
              {{ group.disposition === 'official-reweigh' ? '正式计分 · 复称曲线' : '暂定交接 · 原称超差' }}
            </StatusPill>
          </div>

          <div v-if="group.reweigh" class="rt-curve-block" style="margin-bottom:14px" data-testid="cert-curve-reweigh">
            <div class="rt-curve-head">
              <span class="rt-badge" :class="badgeClass(group.reweigh)" data-testid="cert-badge-reweigh">{{ badgeText(group.reweigh) }}</span>
              <span class="rt-run-link">快照 {{ group.reweigh.runId.slice(0, 14) }} · 与 {{ group.original.runId }} 双向可溯</span>
            </div>
            <ResultPanel :result="group.reweigh.result" />
          </div>

          <div class="rt-curve-block" data-testid="cert-curve-original">
            <div class="rt-curve-head">
              <span class="rt-badge" :class="badgeClass(group.original)" :data-testid="`cert-badge-original-${group.group}`">{{ badgeText(group.original) }} · 原始称量保留</span>
              <span class="rt-run-link">快照 {{ group.original.runId }} · {{ rowTime(group.original.at) }}</span>
            </div>
            <ResultPanel :result="group.original.result" />
          </div>
        </section>
      </div>

      <p class="rt-policy-note" style="margin-bottom:0" data-testid="certificate-provenance-note">
        溯源口径：凭证内每条曲线都带 provenance（original / reweigh）与快照编号；
        复称曲线由拆封留样后的复称读数重新演算生成，原称曲线与空盘/毛重底表不被覆盖，可在「曲线复核」页与导出 JSON 中逐条查到。
      </p>
    </article>
  </section>
</template>
