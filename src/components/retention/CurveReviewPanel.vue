<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ResultPanel from '../ResultPanel.vue'
import {
  GROUPS,
  GROUP_LABEL,
  REQ_STATUS_LABEL,
  RETENTION_PARAMETERS,
  closurePercent,
  formatClosure,
  originalBundle,
  reweighBundleFromRecord,
  retainedOf,
} from '../../domain/retention'
import type { LayerReading, RetentionState } from '../../domain/retention'
import { retentionWorkspace } from '../../core/retentionStore'
import { rowTime } from '../../core/workspace'

const props = defineProps<{ state: RetentionState }>()

interface EditRow {
  opening: number
  tare: string
  gross: string
}

const jiaBundle = computed(() => originalBundle('jia'))
const yiOriginalBundle = computed(() => originalBundle('yi'))
const yiReweighRecord = computed(() => {
  const records = props.state.reweighs.filter(record => record.group === 'yi')
  return records[records.length - 1]
})
const yiReweighBundle = computed(() =>
  yiReweighRecord.value ? reweighBundleFromRecord(yiReweighRecord.value) : undefined,
)

/** 当前可录入复称的领料单：最新一张乙组“已拆封耗用”单，或已存复称关联的单。 */
const targetRequest = computed(() => {
  if (yiReweighRecord.value) {
    const linked = props.state.requests.find(r => r.id === yiReweighRecord.value!.requestId)
    if (linked) return linked
  }
  return [...props.state.requests].reverse().find(r => r.group === 'yi' && r.status === 'consumed')
})

const editorRows = ref<EditRow[]>(
  GROUPS.yi.reweighLayers!.map(layer => ({ opening: layer.opening, tare: String(layer.tare), gross: String(layer.gross) })),
)
const saving = ref(false)
const message = ref('')

// 切换到另一张可复称单据时，载入该单已保存的读数（没有则用课堂复称预设）。
watch(
  () => targetRequest.value?.id,
  () => {
    const record = yiReweighRecord.value
    const saved = record && record.requestId === targetRequest.value?.id ? record.layers : undefined
    const source: LayerReading[] = saved ?? GROUPS.yi.reweighLayers!
    editorRows.value = source.map(layer => ({ opening: layer.opening, tare: String(layer.tare), gross: String(layer.gross) }))
    message.value = ''
  },
  { immediate: true },
)

function updateRow(index: number, key: 'tare' | 'gross', event: Event) {
  const value = (event.target as HTMLInputElement).value
  editorRows.value[index][key] = value
}

const editorClosure = computed(() => {
  const layers: LayerReading[] = editorRows.value.map(row => ({
    opening: row.opening,
    tare: Number(row.tare) || 0,
    gross: Number(row.gross) || 0,
  }))
  return closurePercent(layers, Number(RETENTION_PARAMETERS.input))
})

async function saveReweigh() {
  if (!targetRequest.value || saving.value) return
  saving.value = true
  message.value = ''
  try {
    const layers: LayerReading[] = editorRows.value.map(row => ({
      opening: row.opening,
      tare: Number(row.tare),
      gross: Number(row.gross),
    }))
    const outcome = await retentionWorkspace.saveReweigh({
      requestId: targetRequest.value.id,
      layers,
      parameters: { ...RETENTION_PARAMETERS },
    })
    message.value = outcome.message
  } finally {
    saving.value = false
  }
}

function tableRows(layers: LayerReading[]) {
  return layers.map(layer => ({ ...layer, retained: retainedOf(layer) }))
}
</script>

<template>
  <section class="panel" data-testid="curve-review-panel">
    <div class="actions" style="justify-content: space-between">
      <div>
        <span class="rt-kicker">曲线复核 · 来源溯源</span>
        <h2 style="margin:4px 0 0">哪条曲线来自复称，原称量仍可查</h2>
      </div>
      <div class="rt-source-legend">
        <span class="rt-badge is-original">原称曲线 ORIG-*</span>
        <span class="rt-badge is-reweigh">复称曲线 RW-*</span>
      </div>
    </div>

    <div class="rt-curve-section" style="margin-top:16px">
      <!-- 甲组：只有原称曲线，按超差暂定交接 -->
      <article class="rt-group-block" data-testid="group-curve-jia">
        <h2>
          {{ GROUP_LABEL.jia }} · 交接曲线
          <span class="rt-badge is-original" data-testid="curve-badge-original-jia">原称曲线 · 闭合超差 · 暂定交接</span>
        </h2>
        <div class="rt-curve-block" :data-provenance="jiaBundle.provenance" data-testid="curve-jia-original">
          <div class="rt-curve-head">
            <div>
              <h3>甲组原称累计通过曲线</h3>
              <p class="rt-mark" data-testid="mark-jia">{{ jiaBundle.mark }}</p>
            </div>
            <span class="rt-run-link">快照 {{ jiaBundle.runId }} · {{ rowTime(jiaBundle.at) }}</span>
          </div>
          <ResultPanel :result="jiaBundle.result" />
          <div class="table-scroll">
            <table class="rt-layers rt-table" data-testid="original-records-jia">
              <caption>甲组原始称量底表（空盘 / 装料毛重，归档不可改）</caption>
              <thead><tr><th>筛孔径 mm</th><th class="num">空盘 g</th><th class="num">装料毛重 g</th><th class="num">筛余 g</th></tr></thead>
              <tbody>
                <tr v-for="row in tableRows(jiaBundle.layers)" :key="'jia-' + row.opening">
                  <td>{{ row.opening === 0 ? '0（底盘）' : row.opening }}</td>
                  <td class="num">{{ row.tare.toFixed(1) }}</td>
                  <td class="num">{{ row.gross.toFixed(1) }}</td>
                  <td class="num">{{ row.retained.toFixed(1) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </article>

      <!-- 乙组：原称归档 + 拆封后复称录入 + 复称曲线 -->
      <article class="rt-group-block" data-testid="group-curve-yi">
        <h2>
          {{ GROUP_LABEL.yi }} · 计分曲线
          <span class="rt-badge is-original">原称归档</span>
          <span v-if="yiReweighBundle" class="rt-badge is-reweigh" data-testid="curve-badge-reweigh">复称曲线 · 计分依据</span>
          <span v-else class="rt-badge is-neutral">等待拆封复称</span>
        </h2>

        <div v-if="!targetRequest" class="rt-lock-note" data-testid="reweigh-locked">
          <span aria-hidden="true">🔒</span>
          <span>乙组助教在上方领料台提交申请、签发并「拆封登记」后，这里才会解锁复称录入；拆封即计耗用。</span>
        </div>

        <div v-else class="rt-reweigh-editor" data-testid="reweigh-form">
          <h3 style="margin:0">乙组复称称量录入</h3>
          <p class="editor-note" data-testid="reweigh-target">
            关联领料单 <b class="rt-order-id">{{ targetRequest.id }}</b>
            （{{ targetRequest.applicant }} · {{ REQ_STATUS_LABEL[targetRequest.status] }}）。
            默认载入课堂逐盘复称读数，可按实际称量修改；保存后生成带 reweigh 来源标记的新曲线，不覆盖原称。
          </p>
          <div class="rt-layer-inputs">
            <label v-for="(row, index) in editorRows" :key="'rw-' + row.opening">
              {{ row.opening === 0 ? '底盘（孔径 0）' : row.opening + ' mm 筛' }} · 空盘 g
              <input type="number" step="0.1" :value="row.tare" :data-testid="`reweigh-tare-${index}`" @input="updateRow(index, 'tare', $event)" />
            </label>
            <label v-for="(row, index) in editorRows" :key="'rwg-' + row.opening">
              {{ row.opening === 0 ? '底盘（孔径 0）' : row.opening + ' mm 筛' }} · 毛重 g
              <input type="number" step="0.1" :value="row.gross" :data-testid="`reweigh-gross-${index}`" @input="updateRow(index, 'gross', $event)" />
            </label>
          </div>
          <p class="editor-note" data-testid="editor-closure">录入读数即时闭合偏差：<b :style="{ color: Math.abs(editorClosure) <= 0.5 ? 'var(--good)' : 'var(--warn)' }">{{ formatClosure(editorClosure) }}</b>（允差 ±0.5%）</p>
          <div class="actions">
            <button type="button" class="app-button primary" data-testid="reweigh-save" :disabled="saving" @click="saveReweigh">
              {{ saving ? '保存中…' : '保存复称并生成复称曲线' }}
            </button>
            <span v-if="message" class="feedback" style="margin:0" data-testid="reweigh-message">{{ message }}</span>
          </div>
        </div>

        <div class="rt-curve-block" :data-provenance="yiOriginalBundle.provenance" data-testid="curve-yi-original">
          <div class="rt-curve-head">
            <div>
              <h3>乙组原称累计通过曲线（归档，不参与正式计分签发）</h3>
              <p class="rt-mark">{{ yiOriginalBundle.mark }}</p>
            </div>
            <span class="rt-run-link">快照 {{ yiOriginalBundle.runId }} · {{ rowTime(yiOriginalBundle.at) }}</span>
          </div>
          <ResultPanel :result="yiOriginalBundle.result" />
          <div class="table-scroll">
            <table class="rt-layers rt-table" data-testid="original-records-yi">
              <caption>乙组原始称量底表（原称量永久保留）</caption>
              <thead><tr><th>筛孔径 mm</th><th class="num">空盘 g</th><th class="num">装料毛重 g</th><th class="num">筛余 g</th></tr></thead>
              <tbody>
                <tr v-for="row in tableRows(yiOriginalBundle.layers)" :key="'yi-' + row.opening">
                  <td>{{ row.opening === 0 ? '0（底盘）' : row.opening }}</td>
                  <td class="num">{{ row.tare.toFixed(1) }}</td>
                  <td class="num">{{ row.gross.toFixed(1) }}</td>
                  <td class="num">{{ row.retained.toFixed(1) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-if="yiReweighBundle" class="rt-curve-block" :data-provenance="yiReweighBundle.provenance" data-testid="curve-yi-reweigh">
          <div class="rt-curve-head">
            <div>
              <h3>乙组复称累计通过曲线（正式计分依据）</h3>
              <p class="rt-mark" data-testid="mark-yi-reweigh">{{ yiReweighBundle.mark }}</p>
            </div>
            <span class="rt-run-link">
              复称快照 {{ yiReweighBundle.runId.slice(0, 12) }} · {{ rowTime(yiReweighBundle.at) }}
              <br />溯源链接 → 原称快照 ORIG-YI · 领料单 {{ yiReweighRecord?.requestId }}
            </span>
          </div>
          <ResultPanel :result="yiReweighBundle.result" />
          <div class="table-scroll">
            <table class="rt-layers rt-table" data-testid="reweigh-records-yi">
              <caption>乙组复称称量记录（拆封留样后逐盘复称）</caption>
              <thead><tr><th>筛孔径 mm</th><th class="num">复称空盘 g</th><th class="num">复称毛重 g</th><th class="num">复称筛余 g</th></tr></thead>
              <tbody>
                <tr v-for="row in tableRows(yiReweighBundle.layers)" :key="'rwv-' + row.opening">
                  <td>{{ row.opening === 0 ? '0（底盘）' : row.opening }}</td>
                  <td class="num">{{ row.tare.toFixed(1) }}</td>
                  <td class="num">{{ row.gross.toFixed(1) }}</td>
                  <td class="num">{{ row.retained.toFixed(1) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>
