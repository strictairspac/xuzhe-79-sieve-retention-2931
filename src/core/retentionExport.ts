import type { Certificate } from '../domain/retention'
import { meta } from './workspace'

/** 导出留样复核签发凭证（含裁定、领料/拆封链、甲乙两组原称与复称曲线及原始称量）。 */
export function exportCertificate(certificate: Certificate) {
  const payload = {
    document: '筛岸课堂 · 留样复核签发凭证',
    workspace: meta.title,
    exportedAt: new Date().toISOString(),
    certificate,
  }
  const text = JSON.stringify(payload, null, 2)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const anchor = Object.assign(document.createElement('a'), {
    href: url,
    download: `${meta.slug}-retention-${certificate.id.slice(0, 12)}.json`,
  })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
