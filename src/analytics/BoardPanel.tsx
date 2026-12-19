import {useCallback,useEffect,useState} from 'react'
import {Link} from 'react-router'
import {PLATFORMS} from './model.ts'
import {fetchBoard,type Board,type BoardPlatform,type BoardTrendPoint,type BoardWork} from './metrics-client.ts'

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

const CARDS: {key: 'views' | 'interaction' | 'engagementRate' | 'follows'; label: string; format: (value: number | null) => string}[] = [
  {key: 'views', label: '播放', format: count},
  {key: 'interaction', label: '互动', format: count},
  {key: 'engagementRate', label: '互动率', format: pct},
  {key: 'follows', label: '涨粉', format: count},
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

function TrendChart({points}: {points: BoardTrendPoint[]}) {
  const width = 720, height = 240, left = 56, right = 16, top = 16, bottom = 30
  const max = Math.max(1, ...points.flatMap(point => [point.views ?? 0, point.interaction ?? 0]))
  const step = points.length > 1 ? (width - left - right) / (points.length - 1) : 0
  const x = (index: number) => (points.length > 1 ? left + index * step : left + (width - left - right) / 2)
  const y = (value: number) => top + (1 - value / max) * (height - top - bottom)
  const hitWidth = Math.max(step, 6)
  const labels = points.length > 1 ? [0, Math.floor((points.length - 1) / 2), points.length - 1] : [0]
  const ticks = [...new Set([0, Math.round(max / 2), max])]

  return (
    <>
      <p className="bd-legend">
        <span><i className="is-views" />播放</span>
        <span><i className="is-interaction" />互动</span>
        <span className="an-hint">没有数据的日期断线，不按 0 画</span>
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
        {points.map((point, index) => (
          <rect key={point.day} className="bd-hit" x={x(index) - hitWidth / 2} y={top} width={hitWidth} height={height - top - bottom}>
            <title>{`${point.day} · 播放 ${count(point.views)} · 互动 ${count(point.interaction)} · 涨粉 ${count(point.follows)}`}</title>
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
  )
}

export default function BoardPanel() {
  const [days, setDays] = useState(30)
  const [platform, setPlatform] = useState('')
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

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

  return (
    <>
      <section className="an-panel">
        <div className="an-panel__head bd-head">
          <h2>运营监控看板</h2>
          <div className="bd-controls">
            <div className="an-tabs bd-range" role="group" aria-label="统计周期">
              {[7, 30, 90].map(item => <button key={item} type="button" aria-pressed={days === item} onClick={() => setDays(item)}>{item} 天</button>)}
            </div>
            <label className="an-field bd-platform">
              <span>平台</span>
              <select value={platform} onChange={event => setPlatform(event.target.value)}>
                <option value="">全部平台</option>
                {PLATFORMS.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>
        </div>
        <p className="an-hint">
          {board ? `统计区间 ${board.range.from} ~ ${board.range.to}（${board.range.days} 天，环比对上一等长周期）` : '按天聚合服务端运营库，环比对比上一个等长周期'}
          {loading ? ' · 正在刷新…' : ''}
        </p>
        {error && (
          <div className="bd-error" role="alert">
            <p>看板数据没取到：{error}</p>
            <button type="button" className="an-btn" onClick={() => { void load() }}>重试</button>
          </div>
        )}
        {!error && !board && <p className="an-empty">正在读取运营库…</p>}
      </section>

      {board && !error && (
        <>
          <section className="an-kpis bd-cards">
            {CARDS.map(item => {
              const card = board.cards[item.key]
              const ring = ringOf(card.delta)
              return (
                <div key={item.key}>
                  <span>{item.label}</span>
                  <b>{item.format(card.value)}</b>
                  <em className={`bd-delta bd-delta--${ring.tone}`}>
                    {ring.text}{card.previous === null ? '' : ` · 上期 ${item.format(card.previous)}`}
                  </em>
                </div>
              )
            })}
          </section>

          <div className="an-grid">
            <section className="an-panel">
              <div className="an-panel__head"><h2>趋势</h2><span className="an-hint">按天</span></div>
              <TrendChart points={board.trend} />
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
                  <div className={`bd-gap bd-gap--${notice.tone}`} role="status">
                    <div>
                      <b>{notice.title}</b>
                      <p>{notice.text}</p>
                    </div>
                    <Link className="an-btn" to="/analytics?view=analysis">去每日采集</Link>
                  </div>
                )
              })()}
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