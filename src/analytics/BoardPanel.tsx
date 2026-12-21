import {useCallback,useEffect,useMemo,useState} from 'react'
import {Link} from 'react-router'
import {Eye, Heart, Percent, UserPlus} from 'lucide-react'
import {PLATFORMS} from './model.ts'
import {fetchBoard,type Board,type BoardPlatform,type BoardTrendPoint,type BoardWork} from './metrics-client.ts'
import type {DailyCollectConfig} from './daily-collect.ts'
import {explainBoardError} from './board-error.ts'
import PlatformSelect from '@/workspace/PlatformSelect'

/** 与运营分析页同一套口径：超过 1 万折成「1.2 万」，其余走千分位；null 一律显示「—」。 */
const pct = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`)
const count = (value: number | null) => (value === null ? '—' : value >= 10000 ? `${(value / 10000).toFixed(1)} 万` : value.toLocaleString('zh-CN'))

/** 环比只用文字与符号表达，不靠颜色区分，色弱用户也读得出来。 */
function ringOf(delta: number | null) {
  if (delta === null) return {text: '无环比', tone: 'flat'}
  if (delta === 0) return {text: '持平 0.0%', tone: 'flat'}
  return delta > 0
    ? {text: `▲ 上升 ${(delta * 100).toFixed(1)}%`, tone: 'up'}
    : {text: `▼ 下降 ${(Math.abs(delta) * 100).toFixed(1)}%`, tone: 'down'}
}

/** 采集断档提醒：按最近数据日距今天数给出四种状态，避免把空档误读成「播放跌到 0」。 */
function gapNotice(board: Board): {tone: 'ok' | 'warn' | 'alert' | 'empty'; title: string; text: string} {
  const {daysSinceLastData, lastDataDay} = board.health
  if (lastDataDay === null || daysSinceLastData === null) {
    return {tone: 'empty', title: '还没有运营数据', text: '先做一次平台采集、手动录入或 CSV 导入，看板才有可分析的数据。'}
  }
  if (daysSinceLastData === 0) {
    return {tone: 'ok', title: '今天已有数据', text: `最近数据日 ${lastDataDay}，当天增量口径正常。`}
  }
  if (daysSinceLastData === 1) {
    return {tone: 'warn', title: '今天还没采集', text: `最近数据日是昨天（${lastDataDay}）；今天采一次才能得到今天的「当天新增」。`}
  }
  return {tone: 'alert', title: `采集断档 ${daysSinceLastData} 天`, text: `最近一次数据是 ${lastDataDay}；期间的新增会挤在下次采集的区间里，趋势会缺日。`}
}

const CARDS: {key: 'views' | 'interaction' | 'engagementRate' | 'follows'; label: string; icon: typeof Eye; format: (value: number | null) => string}[] = [
  {key: 'views', label: '播放', icon: Eye, format: count},
  {key: 'interaction', label: '互动', icon: Heart, format: count},
  {key: 'engagementRate', label: '互动率', icon: Percent, format: pct},
  {key: 'follows', label: '涨粉', icon: UserPlus, format: count},
]

/** 空值在趋势里是断点：一段连续有值的点画一条线，遇到 null 就断开，绝不连到 0。 */
function segments(points: BoardTrendPoint[], key: 'views' | 'interaction', project: (index: number, value: number) => [number, number]) {
  const runs: [number, number][][] = []
  let run: [number, number][] = []
  points.forEach((point, index) => {
    const value = point[key]
    if (value === null) {
      if (run.length) runs.push(run)
      run = []
      return
    }
    run.push(project(index, value))
  })
  if (run.length) runs.push(run)
  return runs
}

function TrendChart({points, intervalDays = []}: {points: BoardTrendPoint[]; intervalDays?: {day: string; spanDays: number}[]}) {
  const width = 720, height = 240, left = 56, right = 16, top = 16, bottom = 30
  const max = Math.max(1, ...points.flatMap(point => [point.views ?? 0, point.interaction ?? 0]))
  const step = points.length > 1 ? (width - left - right) / (points.length - 1) : 0
  const x = (index: number) => (points.length > 1 ? left + index * step : left + (width - left - right) / 2)
  const y = (value: number) => top + (1 - value / max) * (height - top - bottom)
  const hitWidth = Math.max(step, 6)
  const labels = points.length > 1 ? [0, Math.floor((points.length - 1) / 2), points.length - 1] : [0]
  const ticks = [...new Set([0, Math.round(max / 2), max])]
  const intervalByDay = useMemo(() => new Map(intervalDays.map(item => [item.day, item.spanDays])), [intervalDays])

  return (
    <>
      <p className="bd-legend">
        <span><i className="is-views" />播放</span>
        <span><i className="is-interaction" />互动</span>
        <span className="an-hint">没有数据的日期断线，不按 0 画{intervalByDay.size > 0 ? '；△ 表示区间增量（跨多天补采）' : ''}</span>
      </p>
      <svg className="an-trend bd-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="播放与互动的按天趋势">
        {ticks.map(value => (
          <g key={value}>
            <line className="bd-grid" x1={left} y1={y(value)} x2={width - right} y2={y(value)} />
            <text className="bd-tick" x={left - 8} y={y(value) + 3} textAnchor="end">{count(value)}</text>
          </g>
        ))}
        <line className="an-axis" x1={left} y1={height - bottom} x2={width - right} y2={height - bottom} />
        {(['views', 'interaction'] as const).map(key => (
          <g key={key}>
            {segments(points, key, (index, value) => [x(index), y(value)]).map((run, index) => (
              <polyline key={`${key}-${index}`} className={`an-line bd-line--${key}`} points={run.map(([px, py]) => `${px},${py}`).join(' ')} />
            ))}
            {points.map((point, index) => {
              const value = point[key]
              return value === null ? null : (
                <circle key={`${key}-${point.day}`} className={`an-dot bd-dot--${key}`} cx={x(index)} cy={y(value)} r={2.6} />
              )
            })}
          </g>
        ))}
        {points.map((point, index) => {
          const span = intervalByDay.get(point.day)
          return span ? (
            <text key={`interval-${point.day}`} className="bd-interval-mark" x={x(index)} y={top + 10} textAnchor="middle">
              △<title>{`${point.day} 含 ${span} 天区间增量`}</title>
            </text>
          ) : null
        })}
        {points.map((point, index) => (
          <rect key={point.day} className="bd-hit" x={x(index) - hitWidth / 2} y={top} width={hitWidth} height={height - top - bottom}>
            <title>{`${point.day} · 播放 ${count(point.views)} · 互动 ${count(point.interaction)} · 涨粉 ${count(point.follows)}${intervalByDay.has(point.day) ? ` · 区间增量（跨 ${intervalByDay.get(point.day)} 天）` : ''}`}</title>
          </rect>
        ))}
        {labels.map(index => (
          <text key={points[index].day} className="bd-tick" x={x(index)} y={height - 10} textAnchor={index === 0 && points.length > 1 ? 'start' : index === points.length - 1 && points.length > 1 ? 'end' : 'middle'}>
            {points[index].day.slice(5)}
          </text>
        ))}
      </svg>
    </>
  )
}

function PlatformBars({rows}: {rows: BoardPlatform[]}) {
  const max = Math.max(1, ...rows.map(row => row.views))
  return (
    <div className="an-bars">
      {rows.map(row => (
        <div key={row.platform} className="an-bar bd-bar">
          <span className="an-bar__label" title={`${row.platformName} · ${row.works} 条作品`}>{row.platformName}</span>
          <span className="an-bar__track"><i style={{width: `${row.views > 0 ? Math.max(3, row.views / max * 100) : 0}%`}} /></span>
          <b>{row.views > 0 ? count(row.views) : '—'}{row.views > 0 && <small>{pct(row.engagementRate)}</small>}</b>
        </div>
      ))}
    </div>
  )
}

function WorkTable({rows}: {rows: BoardWork[]}) {
  return (
    <div className="bd-table-wrap">
      <table className="an-table bd-table">
        <thead><tr><th>#</th><th>标题</th><th>平台</th><th>播放</th><th>互动率</th></tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.platform}-${row.platformWorkId}`}>
              <td>{index + 1}</td>
              <td className="bd-table__title" title={row.title}>{row.title}</td>
              <td>{row.platformName}</td>
              <td>{count(row.views)}</td>
              <td>{pct(row.engagementRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export type BoardPanelProps = {
  /** 已保存的每日采集配置：看板断档提醒里据此提供「立即补采」。 */
  dailyConfigs?: readonly DailyCollectConfig[]
  dailyRunning?: boolean
  /** 由运营分析页执行一次每日采集；返回结果摘要供看板展示，随后看板自己刷新数据。 */
  onQuickCollect?: () => Promise<{ok: boolean; summary: string}>
}

export default function BoardPanel({dailyConfigs = [], dailyRunning = false, onQuickCollect}: BoardPanelProps = {}) {
  const [days, setDays] = useState(30)
  const [platform, setPlatform] = useState('')
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [quickBusy, setQuickBusy] = useState(false)
  const [quickNote, setQuickNote] = useState('')

  /** 取数只走 metrics-client，组件自己不拼接口地址。 */
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setBoard(await fetchBoard(platform ? {days, platform} : {days}))
    } catch (failure) {
      setBoard(null)
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setLoading(false)
    }
  }, [days, platform])

  useEffect(() => { void load() }, [load])

  /** 立即补采：调用运营分析页的每日采集，完成后强制刷新看板，让断档提醒与趋势马上更新。 */
  const quickCollect = async () => {
    if (quickBusy || dailyRunning || !onQuickCollect) return
    setQuickBusy(true)
    setQuickNote('')
    try {
      const result = await onQuickCollect()
      setQuickNote(result.summary)
      await load()
    } catch (failure) {
      setQuickNote(`补采失败：${failure instanceof Error ? failure.message : String(failure)}`)
    } finally {
      setQuickBusy(false)
    }
  }

  return (
    <>
      <section className="an-panel bd-overview">
        <div className="an-panel__head bd-head">
          <h2>运营监控看板</h2>
          <div className="bd-controls">
            <div className="an-tabs bd-range" role="group" aria-label="统计周期">
              {[7, 30, 90].map(item => <button key={item} type="button" aria-pressed={days === item} onClick={() => setDays(item)}>{item} 天</button>)}
            </div>
            <label className="an-field bd-platform">
              <span>平台</span>
              <PlatformSelect value={platform} onChange={setPlatform} options={[{ value: '', label: '全部平台', iconId: 'all' }, ...PLATFORMS.map(name => ({ value: name, label: name }))]} ariaLabel="按平台筛选" />
            </label>
          </div>
        </div>
        <p className="an-hint">
          {board ? `统计区间 ${board.range.from} ~ ${board.range.to}（${board.range.days} 天，环比对上一等长周期）` : '按天聚合服务端运营库，环比对比上一个等长周期'}
          {board?.health.intervalDays?.length ? ` · 含 ${board.health.intervalDays.length} 天区间增量` : ''}
          {loading ? ' · 正在刷新…' : ''}
        </p>
        {error && (() => {
          const copy = explainBoardError(error)
          return (
            <div className="bd-error" role="alert">
              <div className="bd-error__copy">
                <b>{copy.title}</b>
                <p>{copy.message}</p>
                {copy.detail && (
                  <details className="bd-error__detail">
                    <summary>技术信息</summary>
                    <code>{copy.detail}</code>
                  </details>
                )}
              </div>
              <div className="bd-error__actions">
                <button type="button" className="an-btn an-btn--primary" onClick={() => { void load() }}>重试</button>
                <Link className="an-btn" to="/analytics?view=analysis">去手动录入</Link>
              </div>
            </div>
          )
        })()}
        {!error && !board && <p className="an-empty" role="status">正在读取运营库…</p>}
      </section>

      {board && !error && (
        <>
          <section className="an-kpis bd-cards" aria-label="核心指标">
            {CARDS.map(item => {
              const card = board.cards[item.key]
              const ring = ringOf(card.delta)
              const Icon = item.icon
              return (
                <div key={item.key} className={`bd-card bd-card--${item.key}`}>
                  <div className="bd-card__top">
                    <i className="bd-card__icon" aria-hidden="true"><Icon size={15} strokeWidth={1.8} /></i>
                    <span>{item.label}</span>
                  </div>
                  <b>{item.format(card.value)}</b>
                  <div className="bd-card__foot">
                    <em className={`bd-delta bd-delta--${ring.tone}`}>{ring.text}</em>
                    {card.previous !== null && <span className="bd-card__prev">上期 {item.format(card.previous)}</span>}
                  </div>
                </div>
              )
            })}
          </section>

          <div className="an-grid">
            <section className="an-panel">
              <div className="an-panel__head"><h2>趋势</h2><span className="an-hint">播放与互动 · 按天</span></div>
              <TrendChart points={board.trend} intervalDays={board.health.intervalDays ?? []} />
            </section>

            <section className="an-panel">
              <div className="an-panel__head"><h2>平台对比</h2><span className="an-hint">按播放降序</span></div>
              {board.platforms.length ? <PlatformBars rows={board.platforms} /> : <p className="an-empty">这个区间里各平台都还没有数据。</p>}
              <p className="an-hint">条形按最大播放归一；播放为 0 的平台显示「—」，不是 0。</p>
            </section>
          </div>

          <div className="an-grid">
            <section className="an-panel">
              <div className="an-panel__head"><h2>作品 Top 10</h2><span className="an-hint">每条作品取区间内最近一天的快照</span></div>
              {board.topWorks.length ? <WorkTable rows={board.topWorks} /> : <p className="an-empty">这个区间里还没有作品快照。</p>}
            </section>

            <section className="an-panel">
              <div className="an-panel__head"><h2>数据健康</h2><span className="an-hint">空白天数 = 区间内没有任何数据的天数</span></div>
              {(() => {
                const notice = gapNotice(board)
                return (
                  <>
                    <div className={`bd-gap bd-gap--${notice.tone}`} role="status">
                      <div>
                        <b>{notice.title}</b>
                        <p>{notice.text}</p>
                      </div>
                      <div className="bd-gap__actions">
                        {dailyConfigs.length > 0 && onQuickCollect && (
                          <button type="button" className="an-btn an-btn--primary" disabled={quickBusy || dailyRunning} onClick={() => { void quickCollect() }}>
                            {quickBusy || dailyRunning ? '补采中…' : '立即补采'}
                          </button>
                        )}
                        <Link className="an-btn" to="/analytics?view=analysis">{dailyConfigs.length > 0 ? '每日采集配置' : '去每日采集'}</Link>
                      </div>
                    </div>
                    {quickNote && <p className="an-hint" role="status">{quickNote}</p>}
                  </>
                )
              })()}
              {(board.health.intervalDays?.length ?? 0) > 0 && (
                <p className="an-hint bd-interval-note">
                  区间增量提示：{board.health.intervalDays!.map(item => `${item.day}（跨 ${item.spanDays} 天）`).join('、')} 的数值是漏采后补采的累计差值，不是当天新增；看趋势与环比时不要和单日数据直接比较。
                </p>
              )}
              <dl className="an-facts">
                <div><dt>超过 14 天未回填</dt><dd>{board.health.staleWorks} 条作品</dd></div>
                <div><dt>标题兜底的作品</dt><dd>{board.health.titleFallbackWorks} 条</dd></div>
                <div><dt>最近采集时间</dt><dd>{board.health.lastCollectedAt ? board.health.lastCollectedAt.slice(0, 16).replace('T', ' ') : '还没有采集记录'}</dd></div>
                <div><dt>区间空白天数</dt><dd>{board.health.emptyDays} / {board.range.days} 天</dd></div>
              </dl>
              {board.health.platformFreshness.length > 0 && (
                <p className="an-hint">
                  各平台最近数据日：{board.health.platformFreshness.map(item => `${item.platformName} ${item.lastDay}${item.daysSince > 0 ? `（${item.daysSince} 天前）` : '（今天）'}`).join(' · ')}
                </p>
              )}
              {board.health.titleFallbackWorks > 0 && <p className="an-hint">标题兜底的作品没有平台作品 ID：同一天同标题会被合并成一条，补上 ID 最稳。</p>}
              {board.health.emptyDays === board.range.days && (
                <p className="an-hint">服务端还没有入库数据，先手动录入或用 CSV 导入；导入后在「分析」标签里能按作品看指标。</p>
              )}
            </section>
          </div>
        </>
      )}
    </>
  )
}