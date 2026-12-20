import { computeOverview, platformBreakdown, stageDistribution, workAttribution } from './insights.ts'
import { fmtPercent } from './crm-format.ts'
import type { CrmState } from './model.ts'
import BrandIcon from '@/workspace/BrandIcon'

type Props = { state: CrmState }

export default function CrmInsightsTab({ state }: Props) {
  const overview = computeOverview(state.customers, state.tasks)
  const stages = stageDistribution(state.customers)
  const platforms = platformBreakdown(state.customers)
  const works = workAttribution(state.customers)

  if (!state.customers.length) {
    return (
      <section className="crm-panel">
        <h2>来源与漏斗</h2>
        <p className="crm-empty">客户池为空，导入线索或新增客户后，这里会显示阶段分布、平台来源和来源作品归因。</p>
      </section>
    )
  }

  return (
    <div className="crm-insights">
      <div className="crm-overview">
        <div className="crm-stat"><span>客户总数</span><strong>{overview.total}</strong></div>
        <div className="crm-stat"><span>高意向</span><strong>{overview.highIntent}</strong></div>
        <div className="crm-stat"><span>已转化</span><strong>{overview.converted}</strong></div>
        <div className="crm-stat"><span>转化率</span><strong>{fmtPercent(overview.conversionRate)}</strong></div>
        <div className="crm-stat"><span>待跟进任务</span><strong>{overview.openTasks}</strong></div>
        <div className="crm-stat"><span>今日/逾期任务</span><strong>{overview.dueSoonTasks}</strong></div>
      </div>

      <div className="crm-tab-grid">
        <section className="crm-panel" aria-label="阶段分布">
          <h2>阶段分布</h2>
          <div className="crm-bars">
            {stages.map(item => (
              <div key={item.id} className="crm-bar">
                <span className="crm-bar__label">{item.name}</span>
                <span className="crm-bar__track"><span className="crm-bar__fill" style={{ width: `${Math.round(item.rate * 100)}%` }} /></span>
                <span className="crm-bar__value">{item.count} · {fmtPercent(item.rate)}</span>
              </div>
            ))}
          </div>
          <p className="crm-hint">共 {overview.totalInteractions} 条互动记录；阶段由人工维护，转化率 = 已转化 / 客户总数。</p>
        </section>

        <section className="crm-panel" aria-label="平台来源">
          <h2>平台来源</h2>
          <div className="crm-bars">
            {platforms.map(item => {
              const share = overview.total ? item.total / overview.total : 0
              return (
                <div key={item.id} className="crm-bar">
                  <span className="crm-bar__label"><BrandIcon id={item.id} size={15} />{item.name}</span>
                  <span className="crm-bar__track"><span className="crm-bar__fill" style={{ width: `${Math.round(share * 100)}%` }} /></span>
                  <span className="crm-bar__value">{item.total} 位 · 高意向 {item.intent} · 已转化 {item.converted}</span>
                </div>
              )
            })}
          </div>
          <p className="crm-hint">抖音、小红书、视频号、B 站等公域来源统一进本机客户池，转化与跟进仍由人工在官方平台或合规渠道完成。</p>
        </section>
      </div>

      <section className="crm-panel" aria-label="来源作品归因">
        <h2>来源作品归因（首次来源）</h2>
        <div className="crm-table-wrap">
          <table className="crm-table">
            <thead>
              <tr>
                <th>来源作品</th>
                <th>线索数</th>
                <th>高意向</th>
                <th>已转化</th>
                <th>转化率</th>
              </tr>
            </thead>
            <tbody>
              {works.map(item => (
                <tr key={item.work}>
                  <td>
                    {item.url ? <a href={item.url} target="_blank" rel="noreferrer">{item.work}</a> : item.work}
                  </td>
                  <td>{item.total}</td>
                  <td>{item.intent}</td>
                  <td>{item.converted}</td>
                  <td>{fmtPercent(item.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="crm-hint">同一客户多次出现时按首次来源作品归因，互动时间线里仍保留每次作品信息，方便判断哪条内容带来的线索更值得跟进。</p>
      </section>
    </div>
  )
}
