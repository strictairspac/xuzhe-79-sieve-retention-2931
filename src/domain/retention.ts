import { evaluate } from './analysis'
import type { Item, Parameters, Result } from '../core/types'

/* =====================================================================
 * 留样复核工作台 · 纯领域内核
 *
 * 场景：甲、乙两组用同批河砂做平行筛分，两组质量闭合均超差；
 * 共用的密封留样只有 1 份，只够一组复称。
 *
 * 本模块不依赖 Vue / DOM / localStorage，所有状态迁移都是纯函数，
 * 可被浏览器工作台与 Node 自检脚本共用。
 * =================================================================== */

export type GroupId = 'jia' | 'yi'
export type Provenance = 'original' | 'reweigh'
export type ReqStatus = 'issued' | 'cancelled' | 'consumed' | 'rejected'
export type SealState = 'sealed' | 'opened'
export type RejectReason = 'out-of-stock' | 'policy' | null

export interface LayerReading {
  opening: number
  tare: number
  gross: number
}

export interface GroupFixture {
  id: GroupId
  label: string
  ta: string
  taDuty: string
  purpose: string
  deadline: string
  stakes: string
  input: number
  tolerance: number
  originalAt: string
  layers: LayerReading[]
  reweighLayers?: LayerReading[]
}

export interface SampleInfo {
  id: string
  name: string
  batch: string
  nominal: string
  units: number
  note: string
}

export const GROUP_LABEL: Record<GroupId, string> = {
  jia: '甲组',
  yi: '乙组',
}

export const TA_PROFILES: Record<GroupId, { name: string; duty: string }> = {
  jia: { name: '林洲', duty: '甲组助教 · 负责下课前交接曲线' },
  yi: { name: '陈砚', duty: '乙组助教 · 粒径结果计入成绩' },
}

export const REQ_STATUS_LABEL: Record<ReqStatus, string> = {
  issued: '已签发 · 未拆封',
  cancelled: '已撤领 · 留样归还',
  consumed: '已拆封 · 计耗用',
  rejected: '未签发',
}

/** 课堂复核档：投料 500 g，闭合允差 ±0.5%，额外标记 D30。 */
export const RETENTION_PARAMETERS: Parameters = { input: 500, closure: 0.5, percentile: 30 }

export const RETENTION_SAMPLE: SampleInfo = {
  id: 'LY-HEP-20261207-07',
  name: '同批河砂共用留样（密封份）',
  batch: 'HEPAN-20261207-07',
  nominal: '约 500 g / 份',
  units: 1,
  note: '两组平行筛分共用；库存仅 1 份，只够一组复称，课后无法补称。',
}

/* ------------------------- 预置称量底表 ------------------------- */

const JIA_LAYERS: LayerReading[] = [
  { opening: 4.75, tare: 168.4, gross: 180.8 }, // 筛余 12.4
  { opening: 2.36, tare: 161.5, gross: 200.1 }, // 38.6
  { opening: 1.18, tare: 159.1, gross: 231.9 }, // 72.8
  { opening: 0.6, tare: 150.2, gross: 268.7 }, // 118.5
  { opening: 0.3, tare: 149.9, gross: 292.2 }, // 142.3
  { opening: 0.15, tare: 148.0, gross: 226.9 }, // 78.9
  { opening: 0, tare: 111.6, gross: 138.3 }, // 筛底 26.7 → 回收 490.2 g，闭合 -1.96%
]

const YI_ORIGINAL_LAYERS: LayerReading[] = [
  { opening: 4.75, tare: 170.2, gross: 183.3 }, // 13.1
  { opening: 2.36, tare: 160.8, gross: 200.0 }, // 39.2
  { opening: 1.18, tare: 158.6, gross: 232.6 }, // 74.0
  { opening: 0.6, tare: 151.4, gross: 272.4 }, // 121.0
  { opening: 0.3, tare: 150.1, gross: 295.7 }, // 145.6
  { opening: 0.15, tare: 147.6, gross: 228.0 }, // 80.4
  { opening: 0, tare: 112.0, gross: 143.8 }, // 筛底 31.8 → 回收 505.1 g，闭合 +1.02%
]

/** 乙组拆封留样后逐盘复称得到的读数：回收 498.5 g，闭合 -0.30%，回到允差内。 */
const YI_REWEIGH_LAYERS: LayerReading[] = [
  { opening: 4.75, tare: 170.2, gross: 183.0 }, // 12.8
  { opening: 2.36, tare: 160.8, gross: 199.7 }, // 38.9
  { opening: 1.18, tare: 158.6, gross: 232.0 }, // 73.4
  { opening: 0.6, tare: 151.4, gross: 271.2 }, // 119.8
  { opening: 0.3, tare: 150.1, gross: 294.2 }, // 144.1
  { opening: 0.15, tare: 147.6, gross: 227.2 }, // 79.6
  { opening: 0, tare: 112.0, gross: 141.9 }, // 筛底 29.9 → 498.5 g
]

export const GROUPS: Record<GroupId, GroupFixture> = {
  jia: {
    id: 'jia',
    label: '甲组',
    ta: TA_PROFILES.jia.name,
    taDuty: TA_PROFILES.jia.duty,
    purpose: '下课前必须向带班老师交接筛分曲线（课堂交付物）',
    deadline: '本节课下课前',
    stakes: '曲线用于课堂交接与教学流转，可随附复核告警',
    input: 500,
    tolerance: 0.5,
    originalAt: '2026-12-07T10:12:00+08:00',
    layers: JIA_LAYERS,
  },
  yi: {
    id: 'yi',
    label: '乙组',
    ta: TA_PROFILES.yi.name,
    taDuty: TA_PROFILES.yi.duty,
    purpose: '粒径（D10/D30/D60 与级配曲线）计入实习成绩',
    deadline: '本节课后无法补称',
    stakes: '正式计分，闭合超差的原称曲线不满足计分可靠性',
    input: 500,
    tolerance: 0.5,
    originalAt: '2026-12-07T10:15:00+08:00',
    layers: YI_ORIGINAL_LAYERS,
    reweighLayers: YI_REWEIGH_LAYERS,
  },
}

/* ------------------------- 闭合与曲线构造 ------------------------- */

export function round2(value: number): number {
  return Number(value.toFixed(2))
}

export function retainedOf(layer: LayerReading): number {
  return layer.gross - layer.tare
}

export function totalRetained(layers: LayerReading[]): number {
  return layers.reduce((sum, layer) => sum + retainedOf(layer), 0)
}

/** 闭合偏差（%）：(回收总量 - 投料质量) / 投料质量 × 100，独立于曲线归一化。 */
export function closurePercent(layers: LayerReading[], input: number): number {
  if (!(input > 0)) return 0
  return (100 * (totalRetained(layers) - input)) / input
}

export function formatClosure(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}

export function closureInfo(group: GroupId): { value: number; failed: boolean; text: string } {
  const fixture = GROUPS[group]
  const value = closurePercent(fixture.layers, fixture.input)
  return {
    value,
    failed: Math.abs(value) > fixture.tolerance + 1e-9,
    text: formatClosure(value),
  }
}

export function layersToItems(prefix: string, group: GroupId, layers: LayerReading[]): Item[] {
  return layers.map((layer, index) => ({
    id: `${prefix}-L${index + 1}`,
    name: layer.opening === 0 ? '集料底盘（孔径 0）' : `${layer.opening} mm 筛层`,
    group: GROUP_LABEL[group],
    values: { opening: layer.opening, tare: layer.tare, gross: layer.gross },
    note: '',
  }))
}

export function cloneLayers(layers: LayerReading[]): LayerReading[] {
  return layers.map(layer => ({ ...layer }))
}

/* ------------------------- 分配裁定（可审计规则） ------------------------- */

export interface ScoreCriterion {
  id: string
  label: string
  weight: number
  jiaScore: number
  yiScore: number
  note: string
}

export const ALLOCATION_CRITERIA: ScoreCriterion[] = [
  {
    id: 'window',
    label: '补救时间窗口',
    weight: 0.25,
    jiaScore: 5,
    yiScore: 5,
    note: '两组都只有本节课；下课后均无法补称，窗口同等刚性，“谁催得急”不能作为分配依据。',
  },
  {
    id: 'consequence',
    label: '结论用途与后果不可逆度',
    weight: 0.4,
    jiaScore: 3,
    yiScore: 5,
    note: '甲组是下课前的曲线交接，可带闭合告警作过程性交付；乙组粒径计入正式成绩，超差原曲线不能可靠计分，错过本节即不可逆。',
  },
  {
    id: 'unlock',
    label: '复称对交付的解锁程度',
    weight: 0.35,
    jiaScore: 3,
    yiScore: 5,
    note: '甲组凭原称曲线加“超差待核”标注即可按时完成交接动作；乙组必须经复称得到闭合合格曲线，才能产出可计分粒径。',
  },
]

export function weightedScores(): { jia: number; yi: number } {
  const jia = ALLOCATION_CRITERIA.reduce((sum, c) => sum + c.weight * c.jiaScore, 0)
  const yi = ALLOCATION_CRITERIA.reduce((sum, c) => sum + c.weight * c.yiScore, 0)
  return { jia: round2(jia), yi: round2(yi) }
}

export interface AllocationDecision {
  id: string
  at: string
  by: string
  sampleId: string
  winner: GroupId
  rule: string
  summary: string
  rationale: string[]
  criteria: ScoreCriterion[]
  scores: { jia: number; yi: number }
  winnerDisposition: string
  loserDisposition: string
  batchReference: string
}

export function buildDecision(at: string, by = '复核员 · 复核工作台裁定'): AllocationDecision {
  const jiaClosure = closureInfo('jia')
  const yiClosure = closureInfo('yi')
  return {
    id: 'DEC-RETENTION-20261207-01',
    at,
    by,
    sampleId: RETENTION_SAMPLE.id,
    winner: 'yi',
    rule: '同等时间窗口下，按“结论后果不可逆度 + 复称解锁程度”加权评分；分数高者受领唯一留样。',
    summary:
      '本次唯一一份共用密封留样分配给乙组：乙组完成拆封复称后，以复称曲线作为计入成绩的正式粒径曲线。',
    rationale: [
      `两组闭合都超差：甲组 ${jiaClosure.text}（超出 ±${GROUPS.jia.tolerance}% 允差，回收量偏低，疑似撒漏/称量损失）；乙组 ${yiClosure.text}（超出 ±${GROUPS.yi.tolerance}% 允差，回收量偏高，疑似盘重或记录偏差）。`,
      '时间窗口完全相同：甲组要求下课前交接，乙组课后也无法补称，因此时限本身不产生优先差，不能按“谁先提出”分配。',
      '乙组粒径计入正式成绩，错误曲线的后果不可逆；复称是乙组获得闭合合格、可计分粒径的唯一机会，评分 5.00 对甲组 3.50。',
      `甲组的交接义务仍可在下课前履行：交付其原称曲线，但必须挂“原称 · 闭合超差 ${jiaClosure.text} · 未获留样复称 · 暂定交接”标签，由复核员在凭证中注明“不得作为定论粒径/成绩依据”。交接是带告警的过程交付，不等于数据合格。`,
      '乙组复称得到的同批河砂复核曲线，可作为这批平行样的仲裁参照供甲组对照，但不得覆盖、替换或并入甲组自己的原称数据，两组数据归属与溯源保持隔离。',
    ],
    criteria: ALLOCATION_CRITERIA,
    scores: weightedScores(),
    winnerDisposition:
      '乙组受领留样 → 领料单签发（未拆封）→ 拆封登记计耗用 → 录入复称读数并生成「复称曲线」→ 复核签发为乙组正式计分曲线；其原称曲线原样归档、双向链接。',
    loserDisposition:
      '甲组不受领留样、不扣库存；其原称曲线与全部原始称量保留可查，签发时标注「原称曲线 · 闭合超差 · 未复称 · 暂定交接」，随交接凭证导出，待后续仲裁或重新取样。',
    batchReference:
      '乙组复称曲线作为同批 HEPAN-20261207-07 河砂的复核参照；甲组凭证可引用该参照编号，但曲线数据仍以甲组原称量为准。',
  }
}

/* ------------------------- 曲线凭证束 ------------------------- */

export interface CurveBundle {
  runId: string
  provenance: Provenance
  at: string
  group: GroupId
  parameters: Parameters
  layers: LayerReading[]
  result: Result
  mark: string
}

export function originalMark(group: GroupId): string {
  const info = closureInfo(group)
  if (group === 'jia') {
    return `原称曲线 · 闭合超差 ${info.text}（允差 ±${GROUPS.jia.tolerance}%）· 未获留样复称 · 暂定交接，不得作为定论粒径`
  }
  return `原称曲线 · 闭合超差 ${info.text}（允差 ±${GROUPS.yi.tolerance}%）· 已分配留样复称，正式结论以复称曲线为准`
}

export function reweighMark(closure: number): string {
  const passed = Math.abs(closure) <= Number(RETENTION_PARAMETERS.closure) + 1e-9
  return `复称曲线 · 闭合偏差 ${formatClosure(closure)}（允差 ±${RETENTION_PARAMETERS.closure}%）· 留样拆封复称 · ${
    passed ? '闭合合格，签发为乙组正式计分曲线' : '闭合仍超差，需提交仲裁'
  }`
}

export function originalBundle(group: GroupId): CurveBundle {
  const fixture = GROUPS[group]
  const result = evaluate(
    layersToItems(`ORIG-${group.toUpperCase()}`, group, fixture.layers),
    { ...RETENTION_PARAMETERS },
  )
  return {
    runId: `ORIG-${group.toUpperCase()}`,
    provenance: 'original',
    at: fixture.originalAt,
    group,
    parameters: { ...RETENTION_PARAMETERS },
    layers: cloneLayers(fixture.layers),
    result,
    mark: originalMark(group),
  }
}

export function reweighBundleFromRecord(record: ReweighRecord): CurveBundle {
  const closure = closurePercent(record.layers, Number(record.parameters.input))
  return {
    runId: record.id,
    provenance: 'reweigh',
    at: record.savedAt,
    group: record.group,
    parameters: { ...record.parameters },
    layers: cloneLayers(record.layers),
    result: record.result,
    mark: reweighMark(closure),
  }
}

/* ------------------------- 台账状态 ------------------------- */

export interface AuditEvent {
  seq: number
  at: string
  type: 'decision' | 'submit' | 'issue' | 'reject' | 'cancel_return' | 'open_consume' | 'reweigh_save' | 'certify' | 'reset'
  message: string
  requestId?: string
}

export interface RequestEvent {
  at: string
  type: 'submit' | 'issue' | 'reject' | 'cancel' | 'open'
  message: string
}

export interface Requisition {
  id: string
  /** 客户端生成的幂等键；同一键的重试永远命中同一申请单。 */
  requestKey: string
  applicant: string
  group: GroupId
  tabId: string
  createdAt: string
  status: ReqStatus
  seal: SealState
  rejectReason: RejectReason
  issuedAt?: string
  closedAt?: string
  events: RequestEvent[]
}

export interface ReweighRecord {
  id: string
  requestId: string
  group: GroupId
  savedAt: string
  layers: LayerReading[]
  parameters: Parameters
  runId: string
  result: Result
}

export interface CertificateGroup {
  group: GroupId
  label: string
  disposition: 'flagged-original' | 'official-reweigh'
  title: string
  mark: string
  original: CurveBundle
  reweigh?: CurveBundle
}

export interface CertificateFulfillment {
  requestId: string
  group: GroupId
  requestKey: string
  applicant: string
  tabId: string
  issuedAt?: string
  openedAt?: string
  seal: SealState
}

export interface Certificate {
  schema: 1
  id: string
  at: string
  by: string
  note: string
  decision: AllocationDecision
  fulfillment: CertificateFulfillment
  groups: CertificateGroup[]
}

export interface RetentionState {
  schema: 1
  seededAt: string
  sample: SampleInfo
  /** 在库密封留样份数（0 或 1；签发 -1，未拆封撤领 +1，拆封不回补）。 */
  stock: number
  decision: AllocationDecision | null
  requests: Requisition[]
  reweighs: ReweighRecord[]
  certificates: Certificate[]
  audit: AuditEvent[]
  seq: number
}

export function createSeedState(at: string): RetentionState {
  const state: RetentionState = {
    schema: 1,
    seededAt: at,
    sample: { ...RETENTION_SAMPLE },
    stock: RETENTION_SAMPLE.units,
    decision: null,
    requests: [],
    reweighs: [],
    certificates: [],
    audit: [],
    seq: 0,
  }
  state.decision = buildDecision(at)
  appendAudit(state, 'decision', `复核工作台完成留样安排：唯一一份${RETENTION_SAMPLE.name}裁定分配给乙组；甲组结果按超差原称曲线暂定交接。`)
  appendAudit(state, 'submit', '课堂场景装载：甲乙两组原称量与闭合结果已归档，等待领料申请。')
  return state
}

function appendAudit(state: RetentionState, type: AuditEvent['type'], message: string, requestId?: string): AuditEvent {
  state.seq += 1
  const event: AuditEvent = { seq: state.seq, at: new Date().toISOString(), type, message, requestId }
  state.audit.push(event)
  return event
}

/* ------------------------- 动作与归约 ------------------------- */

export interface SubmitAction {
  type: 'SUBMIT'
  at: string
  tabId: string
  requestId: string
  requestKey: string
  applicant: string
  group: GroupId
}
export interface CancelAction { type: 'CANCEL'; at: string; requestId: string }
export interface OpenAction { type: 'OPEN'; at: string; requestId: string }
export interface SaveReweighAction {
  type: 'SAVE_REWEIGH'
  at: string
  reweighId: string
  requestId: string
  layers: LayerReading[]
  parameters: Parameters
}
export interface CertifyAction {
  type: 'CERTIFY'
  at: string
  certificateId: string
  by: string
  note: string
}
export interface DecideAction { type: 'DECIDE'; at: string; by: string }
export interface ResetAction { type: 'RESET'; at: string }
export type RetentionAction =
  | SubmitAction
  | CancelAction
  | OpenAction
  | SaveReweighAction
  | CertifyAction
  | DecideAction
  | ResetAction

export interface Outcome {
  ok: boolean
  code:
    | 'issued'
    | 'rejected-policy'
    | 'rejected-out-of-stock'
    | 'deduplicated'
    | 'cancelled'
    | 'already-cancelled'
    | 'opened'
    | 'already-opened'
    | 'error'
    | 'saved'
    | 'certified'
    | 'decided'
    | 'decided-exists'
    | 'reset'
  message: string
  changed: boolean
  requestId?: string
  certificateId?: string
}

export interface Reduced {
  state: RetentionState
  outcome: Outcome
}

const shortKey = (key: string) => key.replace(/-/g, '').slice(0, 8)

function errorOutcome(message: string): Outcome {
  return { ok: false, code: 'error', message, changed: false }
}

function findRequest(state: RetentionState, id: string): Requisition | undefined {
  return state.requests.find(request => request.id === id)
}

function submitRequest(state: RetentionState, action: SubmitAction): Outcome {
  // 1) 幂等：同一 requestKey 的重试直接返回原单，绝不再次扣料。
  const duplicate = state.requests.find(request => request.requestKey === action.requestKey)
  if (duplicate) {
    return {
      ok: true,
      code: 'deduplicated',
      changed: false,
      requestId: duplicate.id,
      message: `重试命中同一申请单 ${duplicate.id}（${REQ_STATUS_LABEL[duplicate.status]}）：幂等键 ${shortKey(action.requestKey)}，未重复扣料。`,
    }
  }

  const request: Requisition = {
    id: action.requestId,
    requestKey: action.requestKey,
    applicant: action.applicant.trim() || TA_PROFILES[action.group].name,
    group: action.group,
    tabId: action.tabId,
    createdAt: action.at,
    status: 'rejected',
    seal: 'sealed',
    rejectReason: null,
    events: [],
  }
  request.events.push({
    at: action.at,
    type: 'submit',
    message: `${request.applicant} 从标签页 ${shortKey(action.tabId)} 提交领料申请（幂等键 ${shortKey(action.requestKey)}）。`,
  })
  appendAudit(state, 'submit', `收到领料申请：${GROUP_LABEL[action.group]} · ${request.applicant}（键 ${shortKey(action.requestKey)}）。`, request.id)

  // 2) 分配裁定闸门：裁定受领组之外的申请登记为未签发，库存不动。
  if (state.decision && action.group !== state.decision.winner) {
    request.rejectReason = 'policy'
    request.events.push({
      at: action.at,
      type: 'reject',
      message: `复核裁定本份留样分配给${GROUP_LABEL[state.decision.winner]}；本组结果按超差原称曲线标注，不占用留样。`,
    })
    state.requests.push(request)
    appendAudit(
      state,
      'reject',
      `${GROUP_LABEL[action.group]}的领料申请被分配裁定拦截（policy），库存仍为 ${state.stock} 份。`,
      request.id,
    )
    return {
      ok: false,
      code: 'rejected-policy',
      changed: true,
      requestId: request.id,
      message: `申请单 ${request.id} 未签发：留样已裁定分配给${GROUP_LABEL[state.decision.winner]}，本次不扣料。`,
    }
  }

  // 3) 单份库存原子断言：库存为 0 即拒签（跨标签页并发由存储层锁 + 本归约串行化保证）。
  if (state.stock <= 0) {
    request.rejectReason = 'out-of-stock'
    const holder = [...state.requests].reverse().find(r => r.status === 'issued' || r.status === 'consumed')
    request.events.push({
      at: action.at,
      type: 'reject',
      message: holder
        ? `唯一留样已由申请单 ${holder.id}（${GROUP_LABEL[holder.group]} · ${holder.applicant}）领出，本申请未扣料。`
        : '唯一留样已出库，本申请未扣料。',
    })
    state.requests.push(request)
    appendAudit(state, 'reject', `并发领料竞争失败：申请单 ${request.id} 未签发（out-of-stock），库存 0 份，未重复扣料。`, request.id)
    return {
      ok: false,
      code: 'rejected-out-of-stock',
      changed: true,
      requestId: request.id,
      message: `申请单 ${request.id} 未签发：唯一留样已被${holder ? ` ${holder.id} ` : ''}领出，本组申请登记为竞争失败。`,
    }
  }

  // 4) 签发：库存 -1，申请单进入“已签发 · 未拆封”。
  state.stock -= 1
  request.status = 'issued'
  request.issuedAt = action.at
  request.events.push({
    at: action.at,
    type: 'issue',
    message: `签发 ${state.sample.id} 密封留样 1 份（未拆封）；出库后在库 ${state.stock} 份。`,
  })
  state.requests.push(request)
  appendAudit(
    state,
    'issue',
    `领料单 ${request.id} 签发：${GROUP_LABEL[request.group]} · ${request.applicant} 领出密封留样 1 份（未拆封）；在库 ${state.stock} 份。`,
    request.id,
  )
  return {
    ok: true,
    code: 'issued',
    changed: true,
    requestId: request.id,
    message: `领料单 ${request.id} 已签发：${request.applicant} 领出密封留样 1 份（未拆封）。`,
  }
}

function cancelRequest(state: RetentionState, action: CancelAction): Outcome {
  const request = findRequest(state, action.requestId)
  if (!request) return errorOutcome('领料单不存在，无法撤领。')
  if (request.status === 'cancelled') {
    return { ok: false, code: 'already-cancelled', changed: false, requestId: request.id, message: `领料单 ${request.id} 已撤领归还，请勿重复操作。` }
  }
  if (request.status === 'rejected') {
    return errorOutcome(`领料单 ${request.id} 未获签发，无料可归还。`)
  }
  if (request.status === 'consumed' || request.seal === 'opened') {
    return {
      ok: false,
      code: 'error',
      changed: false,
      requestId: request.id,
      message: `领料单 ${request.id} 的留样已拆封并计耗用，不能撤领归还。`,
    }
  }
  request.status = 'cancelled'
  request.closedAt = action.at
  request.events.push({ at: action.at, type: 'cancel', message: '撤领时包装仍密封（未拆封）：留样原样归还，库存 +1。' })
  state.stock += 1
  appendAudit(state, 'cancel_return', `领料单 ${request.id} 撤领（未拆封），留样归还入库；在库 ${state.stock} 份。`, request.id)
  return { ok: true, code: 'cancelled', changed: true, requestId: request.id, message: `领料单 ${request.id} 已撤领：留样未拆封，已归还库存（在库 ${state.stock} 份）。` }
}

function openSeal(state: RetentionState, action: OpenAction): Outcome {
  const request = findRequest(state, action.requestId)
  if (!request) return errorOutcome('领料单不存在，无法登记拆封。')
  if (request.status === 'consumed' || request.seal === 'opened') {
    return { ok: true, code: 'already-opened', changed: false, requestId: request.id, message: `领料单 ${request.id} 已登记拆封耗用，无需重复操作。` }
  }
  if (request.status === 'cancelled') {
    return errorOutcome(`领料单 ${request.id} 已撤领归还，不能拆封。`)
  }
  if (request.status === 'rejected') {
    return errorOutcome(`领料单 ${request.id} 未获签发，无留样可拆封。`)
  }
  request.status = 'consumed'
  request.seal = 'opened'
  request.closedAt = action.at
  request.events.push({ at: action.at, type: 'open', message: '确认拆封：密封破坏，本份留样转为耗用，不再支持撤领归还。' })
  appendAudit(state, 'open_consume', `领料单 ${request.id} 已拆封，留样计耗用（不可归还），可登记${GROUP_LABEL[request.group]}复称。`, request.id)
  return { ok: true, code: 'opened', changed: true, requestId: request.id, message: `领料单 ${request.id} 已拆封：本份留样计耗用，复称录入已解锁。` }
}

function saveReweigh(state: RetentionState, action: SaveReweighAction): Outcome {
  const request = findRequest(state, action.requestId)
  if (!request) return errorOutcome('复称关联的领料单不存在。')
  if (request.status !== 'consumed') {
    return errorOutcome('请先完成领料签发并登记拆封，再保存复称读数。')
  }
  if (action.layers.length < 7) return errorOutcome('复称表需要完整筛栈（含孔径 0 的底盘）。')
  const items = layersToItems(`RW-${request.group.toUpperCase()}`, request.group, action.layers)
  let result: Result
  try {
    result = evaluate(items, action.parameters)
  } catch {
    return errorOutcome('复称读数无法演算，请检查孔径、空盘与毛重。')
  }
  const record: ReweighRecord = {
    id: action.reweighId,
    requestId: request.id,
    group: request.group,
    savedAt: action.at,
    layers: cloneLayers(action.layers),
    parameters: { ...action.parameters },
    runId: action.reweighId,
    result,
  }
  const index = state.reweighs.findIndex(existing => existing.requestId === request.id)
  const isUpdate = index >= 0
  if (isUpdate) state.reweighs[index] = record
  else state.reweighs.push(record)
  const closure = closurePercent(action.layers, Number(action.parameters.input))
  appendAudit(
    state,
    'reweigh_save',
    `${GROUP_LABEL[request.group]}复称曲线已${isUpdate ? '更新' : '保存'}（${action.reweighId.slice(0, 8)}）：闭合 ${formatClosure(closure)}，来源标记 reweigh，原称快照 ORIG-${request.group.toUpperCase()} 保持不变。`,
    request.id,
  )
  return { ok: true, code: 'saved', changed: true, requestId: request.id, message: `复称曲线已保存（${formatClosure(closure)}），并与原称曲线建立溯源链接。` }
}

function certify(state: RetentionState, action: CertifyAction): Outcome {
  if (!state.decision) return errorOutcome('尚未出具留样分配裁定，不能签发。')
  if (!action.note.trim()) return errorOutcome('请填写签发说明。')
  const winner = state.decision.winner
  const winnerReweighs = state.reweighs.filter(record => record.group === winner)
  const reweigh = winnerReweighs[winnerReweighs.length - 1]
  if (!reweigh) return errorOutcome(`${GROUP_LABEL[winner]}尚未保存拆封后的复称曲线，不能签发。`)
  const request = findRequest(state, reweigh.requestId)
  if (!request || request.status !== 'consumed') {
    return errorOutcome('复称对应的领料单未完成“签发 + 拆封耗用”，不能签发。')
  }

  const jiaOriginal = originalBundle('jia')
  const yiOriginal = originalBundle('yi')
  const yiReweigh = reweighBundleFromRecord(reweigh)
  const certificate: Certificate = {
    schema: 1,
    id: action.certificateId,
    at: action.at,
    by: action.by,
    note: action.note.trim(),
    decision: state.decision,
    fulfillment: {
      requestId: request.id,
      group: request.group,
      requestKey: request.requestKey,
      applicant: request.applicant,
      tabId: request.tabId,
      issuedAt: request.issuedAt,
      openedAt: request.closedAt,
      seal: request.seal,
    },
    groups: [
      {
        group: 'jia',
        label: '甲组',
        disposition: 'flagged-original',
        title: '甲组交接曲线（原称 · 超差暂定）',
        mark: jiaOriginal.mark,
        original: jiaOriginal,
      },
      {
        group: 'yi',
        label: '乙组',
        disposition: 'official-reweigh',
        title: '乙组计分曲线（复称签发）',
        mark: yiReweigh.mark,
        original: yiOriginal,
        reweigh: yiReweigh,
      },
    ],
  }
  state.certificates.unshift(certificate)
  appendAudit(
    state,
    'certify',
    `签发复核凭证 ${certificate.id}：乙组复称曲线（${reweigh.id.slice(0, 8)}）为正式计分曲线；甲组原称曲线按“闭合超差·暂定交接”标注，全部原称量可查。`,
    request.id,
  )
  return { ok: true, code: 'certified', changed: true, certificateId: certificate.id, message: `复核凭证 ${certificate.id} 已签发，曲线来源已分区标注。` }
}

/**
 * 纯归约入口。注意：结构化克隆保证调用方持有的旧状态不被修改；
 * 当 outcome.changed 为 false 时，存储层不应写回。
 */
export function reduceRetention(previous: RetentionState, action: RetentionAction): Reduced {
  if (action.type === 'RESET') {
    const state = createSeedState(action.at)
    appendAudit(state, 'reset', '工作台演示数据已重置为课堂初始场景。')
    return { state, outcome: { ok: true, code: 'reset', changed: true, message: '已重置为初始场景：留样 1 份在库，裁定分配乙组。' } }
  }

  const state: RetentionState = structuredClone(previous)

  switch (action.type) {
    case 'DECIDE': {
      if (state.decision) {
        return { state: previous, outcome: { ok: false, code: 'decided-exists', changed: false, message: '分配裁定已出具；如需重新安排，请重置演示数据。' } }
      }
      state.decision = buildDecision(action.at, action.by)
      appendAudit(state, 'decision', `出具留样分配裁定：${GROUP_LABEL[state.decision.winner]}受领唯一共用留样。`)
      return { state, outcome: { ok: true, code: 'decided', changed: true, message: '分配裁定已记录。' } }
    }
    case 'SUBMIT':
      return { state, outcome: submitRequest(state, action) }
    case 'CANCEL':
      return { state, outcome: cancelRequest(state, action) }
    case 'OPEN':
      return { state, outcome: openSeal(state, action) }
    case 'SAVE_REWEIGH':
      return { state, outcome: saveReweigh(state, action) }
    case 'CERTIFY':
      return { state, outcome: certify(state, action) }
    default:
      return { state: previous, outcome: errorOutcome('未知的台账操作。') }
  }
}

/* ------------------------- 选择器 ------------------------- */

export function latestCertificate(state: RetentionState): Certificate | undefined {
  return state.certificates[0]
}

export function latestReweigh(state: RetentionState, group: GroupId = 'yi'): ReweighRecord | undefined {
  const records = state.reweighs.filter(record => record.group === group)
  return records[records.length - 1]
}

export function requestOfReweigh(state: RetentionState, record: ReweighRecord): Requisition | undefined {
  return findRequest(state, record.requestId)
}

/** 物料平衡口径：在库 + 已签发未拆封 + 已拆封耗用 = 初始份数。 */
export function materialBalance(state: RetentionState): { stock: number; sealedOut: number; consumed: number; cancelled: number } {
  let sealedOut = 0
  let consumed = 0
  let cancelled = 0
  for (const request of state.requests) {
    if (request.status === 'issued') sealedOut += 1
    else if (request.status === 'consumed') consumed += 1
    else if (request.status === 'cancelled') cancelled += 1
  }
  return { stock: state.stock, sealedOut, consumed, cancelled }
}
