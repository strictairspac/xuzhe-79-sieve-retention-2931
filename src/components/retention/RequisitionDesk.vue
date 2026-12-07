<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  GROUP_LABEL,
  REQ_STATUS_LABEL,
  TA_PROFILES,
  materialBalance,
} from '../../domain/retention'
import type { GroupId, Outcome, Requisition, RetentionState } from '../../domain/retention'
import { retentionWorkspace } from '../../core/retentionStore'
import { rowTime } from '../../core/workspace'

const props = defineProps<{ state: RetentionState }>()

function newKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'key-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
}

const group = ref<GroupId>('yi')
const draftKey = ref<string>(newKey())
const busy = ref(false)
const pendingId = ref<string>('')
const banner = ref<Outcome | null>(null)

const applicantName = computed(() => TA_PROFILES[group.value].name + '助教')
const balance = computed(() => materialBalance(props.state))
const orders = computed<Requisition[]>(() => [...props.state.requests].reverse())

function toneOf(outcome: Outcome): 'good' | 'warn' | 'neutral' {
  if (outcome.code === 'deduplicated') return 'neutral'
  return outcome.ok ? 'good' : 'warn'
}

async function submit() {
  if (busy.value) return // 双击 / 重复点击的第一道闸门
  busy.value = true
  banner.value = null
  try {
    const outcome = await retentionWorkspace.submitRequisition({
      requestKey: draftKey.value,
      applicant: applicantName.value,
      group: group.value,
    })
    banner.value = outcome
    // 已成功出库后，表单准备下一张申请的新幂等键；重试旧单请走“同键重试”。
    if (outcome.code === 'issued') draftKey.value = newKey()
  } finally {
    busy.value = false
  }
}

async function retryOrder(order: Requisition) {
  if (busy.value) return
  busy.value = true
  banner.value = null
  try {
    const outcome = await retentionWorkspace.submitRequisition({
      requestKey: order.requestKey, // 关键：重试复用原幂等键
      applicant: order.applicant,
      group: order.group,
    })
    banner.value = outcome
  } finally {
    busy.value = false
  }
}

async function cancelOrder(order: Requisition) {
  if (pendingId.value) return
  pendingId.value = order.id
  banner.value = null
  try {
    banner.value = await retentionWorkspace.cancelRequisition(order.id)
  } finally {
    pendingId.value = ''
  }
}

async function openOrder(order: Requisition) {
  if (pendingId.value) return
  pendingId.value = order.id
  banner.value = null
  try {
    banner.value = await retentionWorkspace.openSeal(order.id)
  } finally {
    pendingId.value = ''
  }
}

function retryBanner() {
  if (!banner.value?.requestId) return
  const order = props.state.requests.find(item => item.id === banner.value?.requestId)
  if (order) void retryOrder(order)
}

function newApplicationKey() {
  draftKey.value = newKey()
  banner.value = null
}

/** 更换申请组别属于新的申请意图，必须换发新的幂等键；同一表单意图内重试仍复用原键。 */
function onGroupChange() {
  draftKey.value = newKey()
  banner.value = null
}

function statusTone(order: Requisition): 'good' | 'warn' | 'neutral' {
  if (order.status === 'issued') return 'good'
  if (order.status === 'consumed') return 'warn'
  if (order.status === 'cancelled') return 'neutral'
  return 'warn'
}
</script>

<template>
  <section class="panel" data-testid="requisition-desk">
    <div class="actions" style="justify-content: space-between">
      <div>
        <span class="rt-kicker">物料 / 留样领料台</span>
        <h2 style="margin:4px 0 0">领料申请与单份库存签发</h2>
      </div>
      <StatusPill tone="neutral">跨标签页原子签发 · 幂等重试</StatusPill>
    </div>

    <div class="rt-desk-grid" style="margin-top:16px">
      <form class="rt-form-grid" data-testid="req-form" novalidate @submit.prevent="submit">
        <div class="rt-stock-meter">
          <span class="rt-stock-num" data-testid="stock-count">{{ balance.stock }}</span>
          <span class="rt-stock-label">份密封留样<br />当前在库（初始 1 份）</span>
        </div>
        <p class="rt-balance" data-testid="material-balance">
          <span>已签未拆 <b>{{ balance.sealedOut }}</b></span>
          <span>已拆封耗用 <b>{{ balance.consumed }}</b></span>
          <span>撤领归还 <b>{{ balance.cancelled }}</b></span>
        </p>

        <label class="field">
          <span>申请助教（不同标签页可分别选择两位助教）</span>
          <select v-model="group" data-testid="applicant-group" @change="onGroupChange">
            <option value="yi">乙组助教 · 陈砚（裁定受领组）</option>
            <option value="jia">甲组助教 · 林洲（曲线交接组）</option>
          </select>
        </label>
        <label class="field">
          <span>申请人</span>
          <input :value="applicantName" data-testid="applicant-name" readonly />
        </label>
        <p class="editor-note">
          裁定已将唯一留样分配给乙组：甲组申请会被裁定闸门登记为未签发且不扣库存；
          同一受领组在两个标签页并发提交时，库存锁保证只有一份出库。
        </p>
        <div class="actions">
          <button type="submit" class="app-button primary" data-testid="req-submit" :disabled="busy">
            {{ busy ? '提交中…' : '提交领料申请' }}
          </button>
          <button type="button" class="app-button secondary rt-mini-btn" data-testid="new-key" @click="newApplicationKey">
            新申请（换新幂等键）
          </button>
        </div>
        <div v-if="banner" class="rt-banner" :data-tone="toneOf(banner)" data-testid="req-result" role="status">
          <span data-testid="req-result-message">{{ banner.message }}</span>
          <button
            v-if="banner.requestId && banner.code !== 'deduplicated'"
            type="button"
            class="app-button secondary rt-mini-btn rt-retry"
            data-testid="retry-same-key"
            @click="retryBanner"
          >
            用同一申请键重试（验证不重复扣料）
          </button>
        </div>
      </form>

      <div>
        <div class="table-scroll">
          <table class="rt-table" data-testid="orders-table">
            <thead>
              <tr>
                <th>申请单 / 幂等键</th>
                <th>申请人 · 组</th>
                <th>状态</th>
                <th>时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="order in orders"
                :key="order.id"
                data-testid="order-row"
                :data-request-id="order.id"
                :data-status="order.status"
                :data-group="order.group"
              >
                <td>
                  <div class="rt-order-id" data-testid="order-id">{{ order.id }}</div>
                  <small class="muted">键 {{ order.requestKey.slice(0, 8) }}</small>
                  <div v-if="order.rejectReason === 'policy'" class="rt-order-id" style="color:var(--warn)">裁定拦截</div>
                  <div v-else-if="order.rejectReason === 'out-of-stock'" class="rt-order-id" style="color:var(--warn)">库存竞争失败</div>
                </td>
                <td>{{ order.applicant }}<br /><small class="muted">{{ GROUP_LABEL[order.group] }} · 标签页 {{ order.tabId.slice(0, 8) }}</small></td>
                <td><StatusPill :tone="statusTone(order)">{{ REQ_STATUS_LABEL[order.status] }}</StatusPill></td>
                <td><small>{{ rowTime(order.createdAt) }}</small></td>
                <td>
                  <div class="rt-row-actions">
                    <button
                      v-if="order.status === 'issued'"
                      type="button"
                      class="app-button secondary rt-mini-btn rt-danger"
                      data-testid="cancel-return"
                      :disabled="pendingId === order.id"
                      @click="cancelOrder(order)"
                    >撤领归还（未拆封）</button>
                    <button
                      v-if="order.status === 'issued'"
                      type="button"
                      class="app-button primary rt-mini-btn"
                      data-testid="open-seal"
                      :disabled="pendingId === order.id"
                      @click="openOrder(order)"
                    >拆封登记</button>
                    <button
                      v-if="order.status === 'rejected'"
                      type="button"
                      class="app-button secondary rt-mini-btn"
                      data-testid="retry-order"
                      :disabled="busy"
                      @click="retryOrder(order)"
                    >同键重试</button>
                    <small v-if="order.status === 'consumed'" class="muted">已耗用，不可归还</small>
                    <small v-if="order.status === 'cancelled'" class="muted">已归还入库</small>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!orders.length" class="rt-empty" data-testid="orders-empty">
          尚无领料申请。两位助教可在不同标签页打开本页，各自提交，验证并发只出一份。
        </p>
        <p class="editor-note" style="margin-top:10px">
          规则：未拆封撤领 → 库存 +1 可重新申领；拆封 → 计耗用，不可归还；同一幂等键的重试永远命中原单。
        </p>
      </div>
    </div>
  </section>
</template>
