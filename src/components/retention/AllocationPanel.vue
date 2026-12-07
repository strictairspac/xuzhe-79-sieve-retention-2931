<script setup lang="ts">
import { computed } from 'vue'
import {
  GROUPS,
  GROUP_LABEL,
  closureInfo,
  materialBalance,
} from '../../domain/retention'
import type { RetentionState } from '../../domain/retention'

const props = defineProps<{ state: RetentionState }>()

const decision = computed(() => props.state.decision)
const balance = computed(() => materialBalance(props.state))
const groups = [GROUPS.jia, GROUPS.yi]
</script>

<template>
  <section class="panel" data-testid="allocation-panel">
    <div class="actions" style="justify-content: space-between">
      <div>
        <span class="rt-kicker">复核工作台 · 留样安排</span>
        <h2 style="margin: 4px 0 0">唯一留样怎么分、另一组怎么标</h2>
      </div>
      <StatusPill v-if="decision" tone="good">{{ decision.id }} · 已裁定</StatusPill>
    </div>

    <div v-if="decision" class="rt-decision-hero" data-testid="allocation-decision">
      <div>
        <div class="rt-winner" data-testid="allocation-winner">
          本次共用留样分配给 <strong>{{ GROUP_LABEL[decision.winner] }}</strong>
          （{{ GROUPS[decision.winner].taDuty }}）
        </div>
        <p>{{ decision.summary }}</p>
        <p class="rt-policy-note" style="margin-bottom:0">{{ decision.rule }}</p>
      </div>
      <aside class="rt-sample-card" data-testid="sample-card">
        <h3>{{ state.sample.name }}</h3>
        <dl>
          <div><dt>样品编号</dt><dd>{{ state.sample.id }}</dd></div>
          <div><dt>同批河砂批次</dt><dd>{{ state.sample.batch }}</dd></div>
          <div><dt>规格 / 库存</dt><dd>{{ state.sample.nominal }} · 在库 {{ balance.stock }} 份</dd></div>
          <div><dt>备注</dt><dd>{{ state.sample.note }}</dd></div>
        </dl>
      </aside>
    </div>

    <div class="rt-group-grid">
      <article
        v-for="group in groups"
        :key="group.id"
        class="rt-group-card"
        :class="{ 'is-winner': decision?.winner === group.id }"
        :data-testid="`group-card-${group.id}`"
      >
        <div class="rt-group-head">
          <h3>{{ group.label }} · {{ group.ta }}助教</h3>
          <span class="rt-closure" :data-testid="`closure-${group.id}`">
            {{ closureInfo(group.id).text }}
            <small>闭合偏差 · 允差 ±{{ group.tolerance }}%</small>
          </span>
        </div>
        <div class="rt-fact"><b>交付任务</b><span>{{ group.purpose }}</span></div>
        <div class="rt-fact"><b>时限 / 后果</b><span>{{ group.deadline }}；{{ group.stakes }}</span></div>
        <div class="rt-disposition" :data-testid="`disposition-${group.id}`">
          <StatusPill :tone="decision?.winner === group.id ? 'good' : 'warn'" class="rt-tagline">
            {{ decision?.winner === group.id ? '本次受领留样' : '本次不获留样' }}
          </StatusPill>
          <p style="margin:0">
            {{ decision?.winner === group.id ? decision.winnerDisposition : decision?.loserDisposition }}
          </p>
        </div>
      </article>
    </div>

    <div v-if="decision">
      <h3>分配评分卡（规则与分值留痕）</h3>
      <div class="table-scroll">
        <table class="rt-score-table" data-testid="score-table">
          <thead>
            <tr>
              <th>评分维度（权重）</th>
              <th>判定说明</th>
              <th class="num">甲组</th>
              <th class="num">乙组</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="criterion in decision.criteria" :key="criterion.id">
              <td>{{ criterion.label }}<br /><small class="muted">权重 {{ (criterion.weight * 100).toFixed(0) }}%</small></td>
              <td class="rt-wrap" style="white-space:normal;min-width:260px;color:var(--muted)">{{ criterion.note }}</td>
              <td class="num">{{ criterion.jiaScore }}</td>
              <td class="num rt-winner-row" :class="{ 'rt-score-total': criterion.yiScore >= criterion.jiaScore }">{{ criterion.yiScore }}</td>
            </tr>
            <tr>
              <td><b>加权总分</b></td>
              <td style="color:var(--muted)">分数越高，越优先获得唯一复称资源</td>
              <td class="num rt-score-total" data-testid="score-jia">{{ decision.scores.jia.toFixed(2) }}</td>
              <td class="num rt-score-total rt-winner-row" data-testid="score-yi">{{ decision.scores.yi.toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3 style="margin-top:18px">裁定理由与另一组结果的标注口径</h3>
      <ol class="rt-rationale" data-testid="rationale-list">
        <li v-for="(line, index) in decision.rationale" :key="index">{{ line }}</li>
      </ol>
      <p class="rt-policy-note" data-testid="batch-reference"><b>同批数据隔离：</b>{{ decision.batchReference }}</p>
    </div>
  </section>
</template>
