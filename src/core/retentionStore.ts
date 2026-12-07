import { meta } from './workspace'
import { createSeedState, reduceRetention } from '../domain/retention'
import type { GroupId, Outcome, RetentionAction, RetentionState, LayerReading } from '../domain/retention'
import type { Parameters } from './types'

/**
 * 留样台账的浏览器工作区。
 *
 * 并发安全的三层保证：
 * 1. 所有写操作都经过同一个 dispatch；读最新 localStorage → 纯归约 → 同步写回，
 *    读改写在同一个同步执行块内完成（JS 事件循环不会在中间插入另一个标签页）。
 * 2. 支持 Web Locks 的浏览器中，整个临界区持同源排他锁，两个标签页的同时提交
 *    会被串行化，第二个提交读到的是第一个提交后的库存。
 * 3. requestKey 幂等：即使调用方重试（双击、网络重试、标签页重放），
 *    同一键只产生一张申请单、只扣一次库存。
 *
 * 跨标签页可见性：storage 事件 + BroadcastChannel 双重通知，
 * 任一标签页提交后，其余标签页立即刷新同一份台账。
 */

const STORAGE_KEY = meta.slug + ':retention:v1'
const LOCK_NAME = 'xuzhe-79-sieve-retention:retention-lock:v1'
const CHANNEL_NAME = 'xuzhe-79-sieve-retention:retention-sync:v1'

type Listener = () => void

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function newTabId(): string {
  return uuid()
}

function loadState(): RetentionState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as RetentionState
    if (
      data.schema !== 1 ||
      !data.sample ||
      typeof data.stock !== 'number' ||
      !Array.isArray(data.requests) ||
      !Array.isArray(data.reweighs) ||
      !Array.isArray(data.certificates) ||
      !Array.isArray(data.audit) ||
      typeof data.seq !== 'number'
    ) {
      return null
    }
    return data
  } catch {
    return null
  }
}

function persistState(state: RetentionState): string {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器存储写入失败，请导出凭证或释放存储空间后重试。'
  }
}

class RetentionWorkspace {
  readonly tabId: string = newTabId()

  private state: RetentionState
  private listeners = new Set<Listener>()
  private channel: BroadcastChannel | null = null
  private fallbackChain: Promise<unknown> = Promise.resolve()

  constructor() {
    const existing = loadState()
    if (existing) {
      this.state = existing
    } else {
      this.state = createSeedState(new Date().toISOString())
      persistState(this.state)
    }

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(CHANNEL_NAME)
        this.channel.onmessage = () => this.reloadFromStorage()
      } catch {
        this.channel = null
      }
    }
    window.addEventListener('storage', event => {
      if (event.key === STORAGE_KEY) this.reloadFromStorage()
    })
  }

  stateSnapshot(): RetentionState {
    return this.state
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit() {
    for (const listener of this.listeners) listener()
  }

  private reloadFromStorage() {
    const next = loadState()
    if (next && next !== this.state) {
      this.state = next
      this.emit()
    }
  }

  private notifyOtherTabs() {
    try {
      this.channel?.postMessage({ type: 'retention-changed', at: Date.now() })
    } catch {
      /* 广播不可用时仍有 storage 事件兜底 */
    }
  }

  /** 执行一个台账动作并返回业务结果；异常也被归一化为 Outcome。 */
  private dispatch(action: RetentionAction): Promise<Outcome> {
    const runCriticalSection = (): Outcome => {
      try {
        // 锁内重新读取，确保拿到其他标签页刚提交的最新状态。
        const fresh = loadState() ?? this.state
        const reduced = reduceRetention(fresh, action)
        if (reduced.outcome.changed) {
          const writeError = persistState(reduced.state)
          if (writeError) {
            return { ok: false, code: 'error', changed: false, message: writeError }
          }
          this.state = reduced.state
          this.notifyOtherTabs()
          this.emit()
        }
        return reduced.outcome
      } catch (error) {
        return {
          ok: false,
          code: 'error',
          changed: false,
          message: error instanceof Error ? `台账操作失败：${error.message}` : '台账操作失败，请重试。',
        }
      }
    }

    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      // 跨标签页同源排他锁；回调返回的 Outcome 会成为 promise 的结果。
      return navigator.locks.request(LOCK_NAME, () => Promise.resolve(runCriticalSection()))
    }
    // 无 Web Locks 的环境：页内 promise 链串行；同步读改写本身也不会被打断。
    const task = this.fallbackChain.then(runCriticalSection)
    this.fallbackChain = task.catch(() => undefined)
    return task
  }

  /** 提交领料申请。requestKey 由调用方在“一次申请意图”内持有，重试必须复用。 */
  submitRequisition(input: { requestKey: string; applicant: string; group: GroupId }): Promise<Outcome> {
    return this.dispatch({
      type: 'SUBMIT',
      at: new Date().toISOString(),
      tabId: this.tabId,
      requestId: uuid(),
      requestKey: input.requestKey,
      applicant: input.applicant,
      group: input.group,
    })
  }

  cancelRequisition(requestId: string): Promise<Outcome> {
    return this.dispatch({ type: 'CANCEL', at: new Date().toISOString(), requestId })
  }

  openSeal(requestId: string): Promise<Outcome> {
    return this.dispatch({ type: 'OPEN', at: new Date().toISOString(), requestId })
  }

  saveReweigh(input: { requestId: string; layers: LayerReading[]; parameters: Parameters }): Promise<Outcome> {
    const existing = this.state.reweighs.find(record => record.requestId === input.requestId)
    return this.dispatch({
      type: 'SAVE_REWEIGH',
      at: new Date().toISOString(),
      reweighId: existing?.id ?? uuid(),
      requestId: input.requestId,
      layers: input.layers,
      parameters: input.parameters,
    })
  }

  certify(note: string, by: string): Promise<Outcome> {
    return this.dispatch({
      type: 'CERTIFY',
      at: new Date().toISOString(),
      certificateId: 'CERT-' + uuid().slice(0, 8),
      by,
      note,
    })
  }

  resetDemo(): Promise<Outcome> {
    return this.dispatch({ type: 'RESET', at: new Date().toISOString() })
  }
}

export const retentionWorkspace = new RetentionWorkspace()

/** 供测试 / 调试使用：重置后返回初始状态。 */
export const retentionStorageKey = STORAGE_KEY
