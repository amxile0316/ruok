import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {Link, useLocation, useNavigate} from 'react-router'
import {attribute,captureMetrics,emptyWork,METRICS_STALE_DAYS,metricsOf,parseCsv,pendingMetrics,PLATFORMS,staleWorks,summarize,suggestions,trend,type Work} from './model.ts'
import {fetchFollowers,fetchWorks,saveFollowers,collectFromPlatform,loginXiaohongshu,distillYouTubeChannels,distillBilibiliChannels,type FollowerPoint,type YouTubeDistillResult} from './metrics-client.ts'
import {takeAnalyticsHandoff,topicsHandoffFromWork,writeTopicsHandoff,type AnalyticsHandoff} from '@/workspace/handoff'
import {useOperations} from '@/operations/useOperations.ts'
import {appendProfileMemory} from '@/operations/model.ts'
import {PageHeader, PageHeaderLink} from '@/workspace/PageHeader'
import PlatformSelect from '@/workspace/PlatformSelect'
import BrandIcon from '@/workspace/BrandIcon'
import BoardPanel from './BoardPanel.tsx'
import {collectPlatformName,describeCollectConfig,describeDailyRun,describeStoredOutcome,loadDailyCollectConfigs,loadDailyCollectLastRun,mergeDailyOutcomes,removeDailyCollectConfig,runDailyCollect,saveDailyCollectConfig,saveDailyCollectLastRun,summarizeDailyCollect,type DailyCollectConfig,type DailyCollectOutcome,type StoredDailyRun} from './daily-collect.ts'
import {loadDistillInput,saveDistillInput,loadBilibiliDistillInput,saveBilibiliDistillInput,saveDistillResult} from './distill-store.ts'
import './analytics.css'

const pct = (value: number) => `${(value * 100).toFixed(1)}%`
const compact = (value: number) => (value >= 10000 ? `${(value / 10000).toFixed(1)} 万` : String(value))
const sourceLabel = (source: Work['metricsSource']) => source === 'csv' ? 'CSV 导入' : source === 'api' ? '平台回采' : '手动录入'

/** 采集器目前覆盖五个平台；抖音靠浏览器渲染公开页，小红书靠已登录的持久化浏览器会话，YouTube 走官方 Data API。 */
const COLLECT_PLATFORMS = [
  {id: 'bilibili', label: 'B 站', hint: '贴作品链接或 BV 号；填 UID 就顺带采最近作品与粉丝'},
  {id: 'x', label: 'X', hint: '贴帖子链接；X 只公开赞与回复，没有播放量'},
  {id: 'douyin', label: '抖音', hint: '贴作品链接、视频 ID 或分享短链；填主页链接就顺带取粉丝总数，公开页没有播放量'},
  {id: 'xiaohongshu', label: '小红书', hint: '贴带 xsec_token 的完整笔记链接（https://www.xiaohongshu.com/explore/…?xsec_token=…）；先点「登录小红书」扫码，公开页没有播放量'},
  {id: 'youtube', label: 'YouTube', hint: '贴视频链接或 11 位视频 ID；填频道链接、@handle 或频道 ID 可顺带取粉丝与最新作品，需要 YouTube API Key'},
] as const

const YOUTUBE_KEY_STORAGE = 'ruok.youtube.apiKey'

const fmtCount = (value: number | null) => (value === null ? '—' : value.toLocaleString('zh-CN'))
const fmtDuration = (seconds: number | null) => {
  if (seconds === null) return '—'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${minutes}:${String(rest).padStart(2, '0')}`
}
const fmtDate = (iso: string) => (iso ? iso.slice(0, 10) : '—')
/** 分档里播放中位数最高、且至少有 1 条作品的档位，用来高亮。 */
const bestBucketId = (channel: {buckets: {id: string; count: number; medianViews: number | null}[]}) => {
  let best: {id: string; median: number} | null = null
  for (const bucket of channel.buckets) {
    if (bucket.count > 0 && bucket.medianViews !== null && (!best || bucket.medianViews > best.median)) {
      best = {id: bucket.id, median: bucket.medianViews}
    }
  }
  return best?.id ?? ''
}

type Rejection = {line: string | number; error: string}
type ImportedRows = {inserted: number; updated: number; rejected: Rejection[]; warnings: string[]}

function BarChart({ works }: { works: Work[] }) {
  const rows = [...works].sort((a, b) => b.views - a.views).slice(0, 8)
  const max = Math.max(1, ...rows.map(work => work.views))
  return <div className="an-bars">
    {rows.map(work => (
      <div key={work.id} className="an-bar">
        <span className="an-bar__label" title={work.title}>{work.title}</span>
        <span className="an-bar__track"><i style={{width: `${Math.max(3, work.views / max * 100)}%`}} /></span>
        <b>{compact(work.views)}</b>
      </div>
    ))}
  </div>
}

function TrendChart({ works }: { works: Work[] }) {
  const rows = trend(works)
  if (rows.length < 2) return <p className="an-empty">至少两条带日期的作品才画趋势。</p>
  const width = 640, height = 200, pad = 22
  const max = Math.max(1, ...rows.map(work => work.views))
  const step = (width - pad * 2) / (rows.length - 1)
  const points = rows.map((work, index) => `${pad + index * step},${height - pad - work.views / max * (height - pad * 2)}`).join(' ')
  return <svg className="an-trend" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="按发布日期排列的播放趋势">
    <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} className="an-axis" />
    <polyline points={points} className="an-line" />
    {rows.map((work, index) => (
      <circle key={work.id} cx={pad + index * step} cy={height - pad - work.views / max * (height - pad * 2)} r={3.4} className="an-dot">
        <title>{`${work.publishedAt} · ${work.title} · ${work.views} 播放`}</title>
      </circle>
    ))}
  </svg>
}

const VIEWS: {id: 'board' | 'analysis'; label: string}[] = [
  {id: 'board', label: '看板'},
  {id: 'analysis', label: '分析与录入'},
]

export default function AnalyticsPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const operations = useOperations()
  const localWorks = operations.state.works
  const [view, setView] = useState<'board' | 'analysis'>(() => {
    try { return new URLSearchParams(window.location.search).get('view') === 'analysis' ? 'analysis' : 'board' } catch { return 'board' }
  })
  const [remoteWorks, setRemoteWorks] = useState<Work[] | null>(null)
  const [remoteNote, setRemoteNote] = useState('')
  const [rejected, setRejected] = useState<Rejection[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [followers, setFollowers] = useState<FollowerPoint[]>([])
  const [followerDraft, setFollowerDraft] = useState<{day: string; platform: string; total: string}>({day: new Date().toISOString().slice(0, 10), platform: PLATFORMS[0], total: ''})
  const [collectDraft, setCollectDraft] = useState<{platform: 'bilibili' | 'x' | 'douyin' | 'xiaohongshu' | 'youtube'; targets: string; uid: string}>(() => {
    const first = loadDailyCollectConfigs()[0]
    return first ? {platform: first.platform, targets: first.targets, uid: first.uid} : {platform: 'bilibili', targets: '', uid: ''}
  })
  const [youtubeKey, setYoutubeKey] = useState(() => { try { return localStorage.getItem(YOUTUBE_KEY_STORAGE) ?? '' } catch { return '' } })
  const [collecting, setCollecting] = useState(false)
  const [collectNote, setCollectNote] = useState('')
  const [dailyConfigs, setDailyConfigs] = useState<DailyCollectConfig[]>(() => loadDailyCollectConfigs())
  const [dailyRunning, setDailyRunning] = useState(false)
  const [dailyNote, setDailyNote] = useState('')
  const [dailyLast, setDailyLast] = useState<StoredDailyRun | null>(() => loadDailyCollectLastRun())
  const [dailyEdit, setDailyEdit] = useState<{platform: DailyCollectConfig['platform']; targets: string; uid: string} | null>(null)
  const [dailyRetry, setDailyRetry] = useState<DailyCollectConfig['platform'] | ''>('')
  const [distillPlatform, setDistillPlatform] = useState<'youtube' | 'bilibili'>('youtube')
  const [distillChannels, setDistillChannels] = useState(() => loadDistillInput()?.channels ?? '')
  const [distillLimit, setDistillLimit] = useState(() => loadDistillInput()?.limit ?? 30)
  const [biliDistillChannels, setBiliDistillChannels] = useState(() => loadBilibiliDistillInput()?.channels ?? '')
  const [biliDistillLimit, setBiliDistillLimit] = useState(() => loadBilibiliDistillInput()?.limit ?? 30)
  const [distilling, setDistilling] = useState(false)
  const [distillNote, setDistillNote] = useState('')
  const [distillResult, setDistillResult] = useState<YouTubeDistillResult | null>(null)
  const [xhsLoggingIn, setXhsLoggingIn] = useState(false)
  const [xhsLoginNote, setXhsLoginNote] = useState('')
  const [selected, setSelected] = useState('')
  const [editingId, setEditingId] = useState('')
  const [draft, setDraft] = useState<Omit<Work, 'id'> | null>(null)
  const [dimension, setDimension] = useState<'style' | 'hook' | 'topic' | 'bucket'>('style')
  const [message, setMessage] = useState('')
  const [origin, setOrigin] = useState<AnalyticsHandoff | null>(null)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [memoryProfileId, setMemoryProfileId] = useState('')
  const [memoryText, setMemoryText] = useState('')
  const [memoryWork, setMemoryWork] = useState<{id: string; title: string} | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  /** 运营库接口优先；接口没起来或还没有数据时，界面回落到 localStorage。 */
  const loadRemoteWorks = useCallback(async () => {
    try {
      const {works: rows, note} = await fetchWorks()
      setRemoteWorks(rows.length ? rows : null)
      setRemoteNote(note)
    } catch (failure) {
      setRemoteWorks(null)
      setRemoteNote(failure instanceof Error ? failure.message : String(failure))
    }
  }, [])

  /** 账号粉丝日序列：接口不可用就当没有，不打断页面其他部分。 */
  const loadFollowers = useCallback(async () => {
    try {
      setFollowers(await fetchFollowers())
    } catch {
      setFollowers([])
    }
  }, [])

  useEffect(() => { void loadRemoteWorks(); void loadFollowers() }, [loadRemoteWorks, loadFollowers])
  /** 同页链接「去每日采集」只改查询参数不会重挂载页面，这里跟随 view 参数切换标签。 */
  useEffect(() => {
    const requested = new URLSearchParams(location.search).get('view')
    if (requested === 'analysis' || requested === 'board') setView(requested)
  }, [location.search])

  /**
   * 展示用的作品列表：有服务端快照就以它为准，每条取最近一天；
   * 本机录入（含针对某条快照的手工修正）按平台作品 ID 顶掉同名快照行，避免同一条作品出现两次。
   */
  const works = useMemo(() => {
    if (!remoteWorks?.length) return localWorks
    const patches = new Map(localWorks.flatMap(work => (work.platformWorkId ? [[work.platformWorkId, work] as const] : [])))
    const covered = new Set(remoteWorks.flatMap(work => (work.platformWorkId ? [work.platformWorkId] : [])))
    return [
      ...remoteWorks.map(work => (work.platformWorkId ? patches.get(work.platformWorkId) ?? work : work)),
      ...localWorks.filter(work => !work.platformWorkId || !covered.has(work.platformWorkId)),
    ]
  }, [localWorks, remoteWorks])

  const localIds = useMemo(() => new Set(localWorks.map(work => work.id)), [localWorks])
  const sourceHint = !remoteWorks?.length
    ? `数据来源：本机浏览器存储${remoteNote ? `（${remoteNote}）` : ''}`
    : localWorks.length
      ? `数据来源：服务端运营库 · 另有 ${localWorks.length} 条本机录入`
      : '数据来源：服务端运营库（每条取最近一天的快照）'

  // 文案发布 hands over the title, platform and hook; only the numbers are left to fill in.
  const handed = useRef(false)
  useEffect(() => {
    if (handed.current) return
    handed.current = true
    const handoff = takeAnalyticsHandoff()
    if (!handoff) return
    setOrigin(handoff)
    if (handoff.workId) {
      const linked = works.find(work => work.id === handoff.workId)
      if (linked) {
        setSelected(linked.id)
        setMessage('已定位人工确认发布的作品；点「更新数据」补录播放与互动，不会重复新增。')
      } else {
        setMessage('未找到这条已发布作品，请返回发布中心检查关联记录；本次不会重复新增。')
      }
      return
    }
    setEditingId('')
    setDraft({
      ...emptyWork(),
      title: handoff.title,
      platform: (PLATFORMS as readonly string[]).includes(handoff.platform) ? handoff.platform : PLATFORMS[0],
      hook: handoff.hook ?? '',
      topic: handoff.topic ?? '',
    })
  }, [])

  useEffect(() => { if (!selected && works.length) setSelected(works[0].id) }, [works, selected])

  const stats = useMemo(() => summarize(works), [works])
  const current = works.find(work => work.id === selected) ?? null
  const groups = useMemo(() => attribute(works, dimension), [works, dimension])
  const advice = useMemo(() => suggestions(works), [works])
  const stale = useMemo(() => staleWorks(works), [works])
  const pending = useMemo(() => pendingMetrics(works), [works])

  const flash = (text: string) => { setMessage(text); setTimeout(() => setMessage(''), 2600) }

  const save = () => {
    if (!draft) return
    if (!draft.title.trim()) return flash('先填作品标题')
    const id = editingId || crypto.randomUUID()
    const platformWorkId = draft.platformWorkId?.trim() ?? ''
    const values: Omit<Work, 'id'> = {...draft, title: draft.title.trim()}
    // 留空就不写字段，避免空串占位：服务端按有没有平台作品 ID 决定去重方式
    if (platformWorkId) values.platformWorkId = platformWorkId
    else delete values.platformWorkId
    const row = {...captureMetrics(values, 'manual'), id}
    const result = operations.commit(current => ({
      ...current,
      works: current.works.some(work => work.id === id)
        ? current.works.map(work => work.id === id ? row : work)
        : [...current.works, row],
    }))
    // 状态已经换了但没落盘时必须说失败，不能让界面显示成功而刷新即丢
    if (!result.ok) return flash(`保存失败：${result.error.message}，刷新后这条记录会丢`)
    setSelected(id)
    setDraft(null)
    setEditingId('')
    setOrigin(null)
    flash(editingId ? '作品数据已更新' : '已录入一条作品')
  }

  const remove = (id: string) => {
    if (works.find(work => work.id === id)?.draftId) return flash('这条作品关联已发布草稿，为避免破坏发布记录，暂不支持删除')
    const result = operations.commit(current => ({...current, works: current.works.filter(work => work.id !== id)}))
    if (!result.ok) return flash(`删除失败：${result.error.message}，刷新后这条记录会回来`)
    if (selected === id) setSelected('')
  }

  /** 运营分析 → 智能选题: the review of this work becomes the next batch's keyword and platform. */
  const nextRound = (work: Work) => {
    const handoff = topicsHandoffFromWork(work)
    if (!handoff) return flash('这条作品还没有题材或标题，先补上再复盘')
    writeTopicsHandoff({
      ...handoff,
      reason: `《${work.title}》${compact(work.views)} 播放、互动率 ${pct(metricsOf(work).engagement)}，接着这个题材再做一批。`,
    })
    navigate('/topics')
  }

  /** 把这条作品的复盘结论拟写成一条画像记忆，用户确认后写入目标画像（人在回路，防流水账）。 */
  const openMemory = (work: Work) => {
    const profiles = operations.state.profiles
    if (!profiles.length) return flash('先到发布中心创建一个账号画像，才能沉淀复盘记忆')
    const detail: string[] = [`${compact(work.views)} 播放，互动率 ${pct(metricsOf(work).engagement)}`]
    if (work.style) detail.push(`风格「${work.style}」`)
    if (work.hook) detail.push(`钩子「${work.hook}」`)
    if (work.topic) detail.push(`题材「${work.topic}」`)
    setMemoryProfileId(profiles[0].id)
    setMemoryWork({id: work.id, title: work.title})
    setMemoryText(`复盘《${work.title}》：${detail.join('，')}。`)
    setMemoryOpen(true)
  }

  const confirmMemory = () => {
    if (!memoryProfileId) return flash('选择目标画像')
    if (!memoryText.trim()) return flash('记忆内容不能为空')
    const result = operations.commit(state => appendProfileMemory(state, memoryProfileId, {
      text: memoryText,
      ...(memoryWork ? {workId: memoryWork.id, workTitle: memoryWork.title} : {}),
    }))
    if (!result.ok) return flash(`沉淀失败：${result.error.message}`)
    flash('已沉淀到账号画像记忆')
    setMemoryOpen(false)
  }

  /** CSV 走服务端导入：按 (day, platform, platformWorkId) 幂等，重复导入只更新，逐行返回拒收原因。 */
  const importToServer = async (csv: string): Promise<ImportedRows | null> => {
    try {
      const response = await fetch('/api/metrics/import', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({csv, source: 'csv'}),
      })
      const data = await response.json() as {ok?: boolean; result?: {inserted?: number; updated?: number; rejected?: Rejection[]; warnings?: string[]}; error?: string}
      if (!response.ok || !data.ok || !data.result) return null
      const imported = {
        inserted: data.result.inserted ?? 0,
        updated: data.result.updated ?? 0,
        rejected: data.result.rejected ?? [],
        warnings: data.result.warnings ?? [],
      }
      setRejected(imported.rejected)
      setWarnings(imported.warnings)
      return imported
    } catch {
      return null
    }
  }

  const importCsv = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    setRejected([])
    setWarnings([])
    const imported = await importToServer(text)
    if (imported && (imported.inserted > 0 || imported.updated > 0)) {
      await loadRemoteWorks()
      return flash(`服务端入库：新增 ${imported.inserted} 条，更新 ${imported.updated} 条${imported.rejected.length ? `，拒收 ${imported.rejected.length} 行` : ''}`)
    }
    // 服务端没写进任何一行（接口没起来，或表头与服务端不一致）：回落本地解析，保证照样能录数据
    const {works: rows, skipped} = parseCsv(text)
    if (!rows.length) return flash(imported ? `服务端一条都没写入：${imported.rejected[0]?.error ?? '检查表头是否带日期与标题'}` : 'CSV 里没有识别到作品，检查表头是否有「标题」')
    const local = rows.map(row => ({...row, id: crypto.randomUUID()}))
    const result = operations.commit(current => ({...current, works: [...current.works, ...local]}))
    if (!result.ok) return flash(`导入失败：${result.error.message}`)
    flash(`导入 ${rows.length} 条${skipped ? `，跳过 ${skipped} 行` : ''}（本机存储，服务端未入库）`)
  }

  const editWork = (work: Work) => {
    const {id, ...values} = work
    setEditingId(id)
    setDraft(values)
    setOrigin(null)
  }

  const exportCsv = () => {
    const header = '标题,平台,发布日期,时长,风格,钩子,题材,播放,点赞,评论,转发,收藏,涨粉,平台作品ID'
    const body = works.map(work => [work.title, work.platform, work.publishedAt, work.durationSec, work.style, work.hook, work.topic, work.views, work.likes, work.comments, work.shares, work.saves, work.follows, work.platformWorkId ?? ''].map(value => `"${String(value).replace(/"/g, '""')}"`).join(','))
    const url = URL.createObjectURL(new Blob([[header, ...body].join('\n')], {type: 'text/csv'}))
    const link = document.createElement('a')
    link.href = url; link.download = '作品数据.csv'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  /** 账号粉丝录入：服务端按 (day, platform) 覆盖写入，写完把列表刷新回来。 */
  const submitFollowers = async () => {
    const total = Number(followerDraft.total)
    if (!followerDraft.total.trim()) return flash('先填账号粉丝总数')
    if (!Number.isFinite(total) || total < 0) return flash('粉丝总数要填一个不小于 0 的整数')
    try {
      const saved = await saveFollowers({day: followerDraft.day, platform: followerDraft.platform, total: Math.round(total)})
      await loadFollowers()
      flash(`已记录 ${saved.day} ${followerDraft.platform} 粉丝总数 ${compact(Math.round(total))}`)
    } catch (failure) {
      flash(`粉丝数据没写入：${failure instanceof Error ? failure.message : String(failure)}`)
    }
  }

  /**
   * 平台采集：服务端只读公开数据，采完刷新作品与粉丝列表。
   * 每条作品都可能带一句 note（首次采集没有增量、平台不公开播放、累计回退），原样展示给用户。
   */
  const submitCollect = async () => {
    if (collecting) return
    const uidPlatform = collectDraft.platform === 'bilibili' || collectDraft.platform === 'douyin' || collectDraft.platform === 'youtube'
    if (!collectDraft.targets.trim() && !(uidPlatform && collectDraft.uid.trim())) {
      return flash(
        collectDraft.platform === 'douyin'
          ? '先贴抖音作品链接或视频 ID，或者填一个抖音主页链接'
          : collectDraft.platform === 'xiaohongshu'
            ? '先贴带 xsec_token 的小红书完整笔记链接'
            : collectDraft.platform === 'youtube'
              ? '先贴 YouTube 视频链接或 ID，或者填一个频道链接、@handle 或频道 ID'
              : '先贴作品链接或 BV 号，或者填一个 B 站账号 UID',
      )
    }
    setCollecting(true)
    setCollectNote('')
    try {
      if (collectDraft.platform === 'youtube' && youtubeKey.trim()) {
        try { localStorage.setItem(YOUTUBE_KEY_STORAGE, youtubeKey.trim()) } catch { /* 存不了就只用于这一次 */ }
      }
      const result = await collectFromPlatform({
        platform: collectDraft.platform,
        targets: collectDraft.targets,
        uid: collectDraft.uid,
        ...(collectDraft.platform === 'youtube' && youtubeKey.trim() ? {apiKey: youtubeKey.trim()} : {}),
      })
      setDailyConfigs(saveDailyCollectConfig({platform: collectDraft.platform, targets: collectDraft.targets, uid: collectDraft.uid}))
      await Promise.all([loadRemoteWorks(), loadFollowers()])
      const follower = result.followers
        ? `；账号粉丝 ${compact(result.followers.total)}${result.followers.gain === null ? '（还没有上一次可比）' : `（较上次 +${result.followers.gain}${(result.followers.spanDays ?? 1) > 1 ? `，跨 ${result.followers.spanDays} 天区间增量` : ''}）`}`
        : ''
      const head = `采到 ${result.works.length} 条：新增 ${result.inserted}、覆盖 ${result.updated}`
      setCollectNote(
        [head + follower, ...result.works.filter(work => work.note).slice(0, 3).map(work => `${work.title || work.platformWorkId}：${work.note}`), ...result.warnings.slice(0, 3)].join(' · '),
      )
      flash(head + follower)
    } catch (failure) {
      flash(`采集失败：${failure instanceof Error ? failure.message : String(failure)}`)
    } finally {
      setCollecting(false)
    }
  }

  /** 每日一键采集的共用执行：按配置顺序采集，结果合并进上次记录并落盘；单个平台失败不影响其它平台。 */
  const executeDaily = async (configs: DailyCollectConfig[], options: {retry?: DailyCollectConfig['platform']} = {}): Promise<DailyCollectOutcome[]> => {
    if (!configs.length) return []
    setDailyRunning(true)
    setDailyRetry(options.retry ?? '')
    setDailyNote('')
    try {
      if (youtubeKey.trim()) {
        try { localStorage.setItem(YOUTUBE_KEY_STORAGE, youtubeKey.trim()) } catch { /* 存不了就只用于这一次 */ }
      }
      const outcomes = await runDailyCollect(configs, {
        ...(youtubeKey.trim() ? {apiKey: youtubeKey.trim()} : {}),
        ...(options.retry ? {} : {onProgress: (done: number, total: number) => setDailyNote(`正在采集 ${done}/${total}…`)}),
      })
      await Promise.all([loadRemoteWorks(), loadFollowers()])
      const merged = mergeDailyOutcomes(dailyLast, outcomes)
      setDailyLast(merged)
      saveDailyCollectLastRun(merged)
      setDailyNote(summarizeDailyCollect(outcomes))
      return outcomes
    } catch (failure) {
      setDailyNote(`每日采集失败：${failure instanceof Error ? failure.message : String(failure)}`)
      return []
    } finally {
      setDailyRunning(false)
      setDailyRetry('')
    }
  }

  /** 每日一键采集：按记住的每平台目标顺序采集。 */
  const runDaily = async () => {
    if (dailyRunning || collecting) return
    if (!dailyConfigs.length) return flash('先为至少一个平台保存配置：可以点「添加平台配置」直接填，或在下面采集成功一次自动记住')
    const outcomes = await executeDaily(dailyConfigs)
    if (!outcomes.length) return
    const okCount = outcomes.filter(outcome => outcome.ok).length
    flash(
      okCount === outcomes.length
        ? `每日采集完成：${okCount}/${outcomes.length} 个平台成功`
        : okCount
          ? `每日采集完成：${okCount}/${outcomes.length} 个平台成功，失败的可单独重试`
          : '每日采集全部失败',
    )
  }

  /** 只重试失败的某个平台：其它平台的上次结果保留，不整批重跑。 */
  const retryDaily = async (platform: DailyCollectConfig['platform']) => {
    if (dailyRunning || collecting) return
    const config = dailyConfigs.find(item => item.platform === platform)
    if (!config) return flash(`${collectPlatformName(platform)} 的配置已移除，先重新添加并保存配置`)
    const outcomes = await executeDaily([config], {retry: platform})
    const outcome = outcomes[0]
    if (!outcome) return
    flash(outcome.ok ? `${collectPlatformName(platform)} 重试成功` : `${collectPlatformName(platform)} 重试仍失败`)
  }

  /** 看板断档提醒上的「立即补采」：按已保存配置跑一遍，结果摘要回给看板自己展示并刷新。 */
  const quickCollect = async (): Promise<{ok: boolean; summary: string}> => {
    if (!dailyConfigs.length) return {ok: false, summary: '还没有保存每日采集配置，先到分析与录入页配置'}
    if (dailyRunning || collecting) return {ok: false, summary: '正在采集中，请稍候再试'}
    const outcomes = await executeDaily(dailyConfigs)
    const okCount = outcomes.filter(item => item.ok).length
    if (!outcomes.length) return {ok: false, summary: '补采没有结果，请到分析与录入页重试'}
    return {ok: okCount > 0, summary: `补采完成：${okCount}/${outcomes.length} 个平台成功 · ${summarizeDailyCollect(outcomes)}`}
  }

  const openDailyEdit = (config: DailyCollectConfig) => {
    if (dailyRunning) return
    setDailyEdit({platform: config.platform, targets: config.targets, uid: config.uid})
  }

  const openDailyAdd = () => {
    if (dailyRunning) return
    const free = (['bilibili', 'x', 'douyin', 'xiaohongshu', 'youtube'] as const).find(id => !dailyConfigs.some(item => item.platform === id)) ?? 'bilibili'
    const saved = dailyConfigs.find(item => item.platform === free)
    setDailyEdit(saved ? {platform: saved.platform, targets: saved.targets, uid: saved.uid} : {platform: free, targets: '', uid: ''})
  }

  const switchDailyEditPlatform = (platform: DailyCollectConfig['platform']) => {
    const saved = dailyConfigs.find(item => item.platform === platform)
    setDailyEdit(saved ? {platform, targets: saved.targets, uid: saved.uid} : {platform, targets: '', uid: ''})
  }

  const saveDailyEdit = () => {
    if (!dailyEdit) return
    const next = saveDailyCollectConfig(dailyEdit)
    setDailyConfigs(next)
    const kept = next.some(item => item.platform === dailyEdit.platform)
    setDailyEdit(null)
    flash(kept ? `已保存 ${collectPlatformName(dailyEdit.platform)} 每日采集配置` : `已移除 ${collectPlatformName(dailyEdit.platform)}（目标和 UID 都为空）`)
  }

  const forgetDaily = (platform: DailyCollectConfig['platform']) => {
    if (dailyRunning) return
    setDailyConfigs(removeDailyCollectConfig(platform))
    flash(`已从每日采集移除 ${collectPlatformName(platform)}`)
  }

  /** 切平台时带出上次记住的目标；没记过就留空，避免把别的平台链接带错。 */
  const switchCollectPlatform = (platform: DailyCollectConfig['platform']) => {
    const saved = dailyConfigs.find(item => item.platform === platform)
    setCollectDraft({platform, targets: saved?.targets ?? '', uid: saved?.uid ?? ''})
  }

  /** 对标蒸馏：YouTube 走官方 Data API，B 站走公开接口；只读最近公开作品，按分档算中位数、标题句式与跨频道/UP 主爆款榜，不写运营库。 */
  const submitDistill = async () => {
    if (distilling) return
    const bilibili = distillPlatform === 'bilibili'
    const channels = (bilibili ? biliDistillChannels : distillChannels).trim()
    if (!channels) return flash(bilibili ? '先贴至少一个 B 站 UP 主空间链接或 UID' : '先贴至少一个 YouTube 对标频道链接、@handle 或频道 ID')
    const limit = Math.min(50, Math.max(5, Math.round((bilibili ? biliDistillLimit : distillLimit) || 30)))
    setDistilling(true)
    setDistillNote('')
    try {
      if (!bilibili && youtubeKey.trim()) {
        try { localStorage.setItem(YOUTUBE_KEY_STORAGE, youtubeKey.trim()) } catch { /* 存不了就只用于这一次 */ }
      }
      const result = bilibili
        ? await distillBilibiliChannels({channels, limit})
        : await distillYouTubeChannels({
            channels,
            limit,
            ...(youtubeKey.trim() ? {apiKey: youtubeKey.trim()} : {}),
          })
      setDistillResult(result)
      if (bilibili) saveBilibiliDistillInput({channels, limit})
      else saveDistillInput({channels, limit})
      saveDistillResult(result)
      const sampled = result.channels.reduce((sum, channel) => sum + channel.sampled, 0)
      const head = `蒸馏 ${result.channels.length} 个${bilibili ? ' UP 主' : '频道'}、${sampled} 条作品，爆款榜 ${result.viral.length} 条（已存为智能选题的对标依据）`
      setDistillNote([head, ...result.warnings.slice(0, 3)].join(' · '))
      flash(head)
    } catch (failure) {
      flash(`蒸馏失败：${failure instanceof Error ? failure.message : String(failure)}`)
    } finally {
      setDistilling(false)
    }
  }

  /** 小红书登录：弹出一个可见浏览器窗口让用户扫码，检测到登录后窗口自动关闭。 */
  const submitXhsLogin = async () => {
    if (xhsLoggingIn) return
    setXhsLoggingIn(true)
    setXhsLoginNote('请在弹出的浏览器窗口里扫码登录，成功后窗口会自动关闭…')
    try {
      const result = await loginXiaohongshu()
      setXhsLoginNote(result.message)
      flash(result.ok ? '小红书已登录' : `小红书登录未完成：${result.message}`)
    } catch (failure) {
      setXhsLoginNote('')
      flash(`小红书登录失败：${failure instanceof Error ? failure.message : String(failure)}`)
    } finally {
      setXhsLoggingIn(false)
    }
  }

  const field = (label: string, key: keyof Omit<Work, 'id'>, type: 'text' | 'number' | 'date' = 'text') => (
    <label className="an-field">
      <span>{label}</span>
      <input
        type={type}
        value={draft ? (type === 'date' ? String(draft[key] ?? '').slice(0, 10) : String(draft[key] ?? '')) : ''}
        onChange={event => setDraft(value => (value ? {...value, [key]: type === 'number' ? Number(event.target.value) : event.target.value} : value))}
      />
    </label>
  )

  return (
    <main className="an-page">
      <PageHeader
        kicker="运营 · 本地计算"
        title="运营分析"
        lede="手动录入或导入 CSV，记录每条作品的播放与互动；对比作品、看趋势、按内容维度归因。数据优先落到本机服务端的运营库，服务不可用时回落到浏览器存储。"
        actions={<>
          <button type="button" className="an-btn" onClick={() => fileRef.current?.click()}>导入 CSV</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={event => { void importCsv(event.target.files?.[0]); event.target.value = '' }} />
          <button type="button" className="an-btn an-btn--primary" onClick={() => { setEditingId(''); setOrigin(null); setDraft(emptyWork()) }}>录入作品</button>
          <PageHeaderLink to="/">返回首页</PageHeaderLink>
        </>}
      />

      {message && <p className="an-toast" role="status">{message}</p>}
      {(operations.loadError || operations.saveError || operations.operationError) && (
        <p className="an-toast" role="alert">{(operations.loadError ?? operations.saveError ?? operations.operationError)?.message}</p>
      )}

      <nav className="an-viewtabs" aria-label="运营分析视图" role="tablist">
        {VIEWS.map(item => (
          <button
            key={item.id}
            id={`an-viewtab-${item.id}`}
            type="button"
            role="tab"
            className="an-viewtab"
            aria-selected={view === item.id}
            aria-controls={`an-view-${item.id}`}
            onClick={() => setView(item.id)}
          >{item.label}</button>
        ))}
      </nav>

      <div id={`an-view-${view}`} role="tabpanel" aria-labelledby={`an-viewtab-${view}`}>
        {view === 'board' && <BoardPanel dailyConfigs={dailyConfigs} dailyRunning={dailyRunning || collecting} onQuickCollect={quickCollect} />}

        {view === 'analysis' && <>

      {rejected.length > 0 && (
        <section className="an-panel an-stale">
          <div className="an-panel__head"><h2>导入被拒收 · {rejected.length} 行</h2><span className="an-hint">按行报错，改好 CSV 可以整批重导；已入库的只会更新，不会重复</span></div>
          <ul className="an-stale__list">
            {rejected.map((item, index) => (
              <li key={`${index}-${String(item.line)}`}>
                <span className="an-stale__title">第 {String(item.line)} 行</span>
                <span className="an-stale__meta">{item.error}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {warnings.length > 0 && (
        <section className="an-panel an-stale">
          <div className="an-panel__head"><h2>导入提示</h2><span className="an-hint">不影响入库，但会影响去重结果</span></div>
          <ul className="an-stale__list">
            {warnings.map((warning, index) => (
              <li key={index}><span className="an-stale__meta">{warning}</span></li>
            ))}
          </ul>
        </section>
      )}

      <section className="an-kpis">
        <div><span>作品</span><b>{stats.count}</b></div>
        <div><span>总播放</span><b>{compact(stats.views)}</b></div>
        <div><span>平均互动率</span><b>{pct(stats.engagement)}</b></div>
        <div><span>播放中位数</span><b>{compact(Math.round(stats.medianViews))}</b></div>
      </section>

      {draft && (
        <section className="an-panel an-form">
          <h2>{editingId ? '更新作品数据' : '录入作品'}</h2>
          {origin && <p className="an-origin">来自文案发布：<b>{origin.title}</b>。标题、平台和钩子已填好，补上播放与互动数据即可保存。</p>}
          <div className="an-fields">
            {field('标题', 'title')}
            <label className="an-field"><span>平台</span>
              <PlatformSelect value={draft.platform} onChange={value => setDraft({...draft, platform: value})} options={PLATFORMS.map(platform => ({ value: platform, label: platform }))} ariaLabel="平台" />
            </label>
            {field('发布日期', 'publishedAt', 'date')}
            {field('平台作品 ID（可选）', 'platformWorkId')}
            {field('时长（秒）', 'durationSec', 'number')}
            {field('风格', 'style')}
            {field('开头钩子', 'hook')}
            {field('题材', 'topic')}
            {field('播放', 'views', 'number')}
            {field('点赞', 'likes', 'number')}
            {field('评论', 'comments', 'number')}
            {field('转发', 'shares', 'number')}
            {field('收藏', 'saves', 'number')}
            {field('涨粉', 'follows', 'number')}
          </div>
          <p className="an-hint">「平台作品 ID」留空时服务端只能按标题兜底去重，同一天同标题的作品会被合并成一条；从平台后台复制作品 ID 填进来最稳。</p>
          <div className="an-form__actions">
            <button type="button" className="an-btn an-btn--primary" onClick={save}>保存</button>
            <button type="button" className="an-btn" onClick={() => { setDraft(null); setEditingId(''); setOrigin(null) }}>取消</button>
          </div>
        </section>
      )}

      <div className="an-grid">
        <section className="an-panel">
          <div className="an-panel__head"><h2>作品</h2><span className="an-hint">{sourceHint}</span>{works.length > 0 && <button type="button" className="an-link" onClick={exportCsv}>导出 CSV</button>}</div>
          {!works.length && <p className="an-empty">还没有作品。点「录入作品」，或导入一份带「标题,播放,点赞…」表头的 CSV。</p>}
          {works.length > 0 && (
            <ul className="an-list">
              {works.map(work => (
                <li key={work.id} data-selected={work.id === selected ? 'true' : undefined}>
                  <button type="button" className={work.id === selected ? 'is-on' : ''} onClick={() => setSelected(work.id)}>
                    <span className="an-list__title">{work.title}</span>
                    <span className="an-list__meta">{work.publishedAt || '未填日期'} · {work.platform} · {work.durationSec}s</span>
                  </button>
                  <span className="an-list__num">{compact(work.views)}<small>播放</small></span>
                  <span className="an-list__num">{pct(metricsOf(work).engagement)}<small>互动</small></span>
                  {localIds.has(work.id)
                    ? <button type="button" className="an-del" onClick={() => remove(work.id)} aria-label={`删除 ${work.title}`}>删除</button>
                    : <span className="an-hint">服务端</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="an-panel">
          <div className="an-panel__head"><h2>{current ? '单条面板' : '总览'}</h2></div>
          {!current && <p className="an-empty">选一条作品看它的指标、内容维度和可执行建议。</p>}
          {current && (
            <>
              <h3 className="an-work-title">{current.title}</h3>
              <div className="an-metrics">
                <div><b>{compact(current.views)}</b><span>播放</span></div>
                <div><b>{compact(current.likes)}</b><span>点赞</span></div>
                <div><b>{compact(current.comments)}</b><span>评论</span></div>
                <div><b>{compact(current.shares)}</b><span>转发</span></div>
                <div><b>{compact(current.saves)}</b><span>收藏</span></div>
                <div><b>{compact(current.follows)}</b><span>涨粉</span></div>
              </div>
              <dl className="an-facts">
                <div><dt>互动率</dt><dd>{pct(metricsOf(current).engagement)}</dd></div>
                <div><dt>涨粉率</dt><dd>{pct(metricsOf(current).followRate)}</dd></div>
                <div><dt>时长</dt><dd>{current.durationSec}s · {metricsOf(current).bucket}</dd></div>
                <div><dt>风格</dt><dd>{current.style || '未标注'}</dd></div>
                <div><dt>钩子</dt><dd>{current.hook || '未标注'}</dd></div>
                <div><dt>题材</dt><dd>{current.topic || '未标注'}</dd></div>
                {current.metricsCapturedAt && <div><dt>数据更新于</dt><dd>{current.metricsCapturedAt.slice(0, 10)} · {sourceLabel(current.metricsSource)}</dd></div>}
                {(current.extra?.spanDays ?? 1) > 1 && <div><dt>增量口径</dt><dd>{current.extra?.spanDays} 天区间增量（漏采后补采），不是当天新增</dd></div>}
              </dl>
              <div className="an-actions">
                <button type="button" className="an-btn" onClick={() => editWork(current)}>更新数据</button>
                <button type="button" className="an-btn an-btn--primary" onClick={() => nextRound(current)}>用这条结论出选题</button>
                <button type="button" className="an-btn" onClick={() => openMemory(current)}>沉淀为画像记忆</button>
                <span className="an-hint">把这条的题材和平台带回智能选题，直接生成下一批。</span>
              </div>
              {memoryOpen && (
                <div className="an-memory">
                  <label className="an-field">
                    <span>沉淀到画像</span>
                    <select value={memoryProfileId} onChange={event => setMemoryProfileId(event.target.value)}>
                      {operations.state.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.displayName}（{profile.platform}）</option>)}
                    </select>
                  </label>
                  <label className="an-field">
                    <span>记忆内容（会记下写入时间和关联作品，完全相同的内容不会重复）</span>
                    <textarea rows={3} value={memoryText} onChange={event => setMemoryText(event.target.value)} />
                  </label>
                  <div className="an-form__actions">
                    <button type="button" className="an-btn an-btn--primary" onClick={confirmMemory}>确认沉淀</button>
                    <button type="button" className="an-btn" onClick={() => setMemoryOpen(false)}>取消</button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {pending.length === 0 && (
        <section className="an-panel an-stale an-stale--clear">
          <div className="an-panel__head"><h2>待补指标 · 0 条</h2><span className="an-hint">人工确认发布后还没录过播放与互动；点一条直接补录</span></div>
          <p className="an-hint">目前没有待补的作品。手动录入或 CSV 导入会直接带上指标；这里只收「人工确认发布」后还没补数据的作品。</p>
        </section>
      )}

      {pending.length > 0 && (
        <section className="an-panel an-stale">
          <div className="an-panel__head"><h2>待补指标 · {pending.length} 条</h2><span className="an-hint">人工确认发布后还没录过播放与互动；点一条直接补录</span></div>
          <ul className="an-stale__list">
            {pending.slice(0, 6).map(work => (
              <li key={work.id}>
                <button type="button" onClick={() => { setSelected(work.id); editWork(work) }}>
                  <span className="an-stale__title">{work.title}</span>
                  <span className="an-stale__meta">{work.publishedAt || '未填发布日期'} 发布 · 还没录过指标</span>
                </button>
              </li>
            ))}
          </ul>
          {pending.length > 6 && <p className="an-hint">还有 {pending.length - 6} 条。</p>}
        </section>
      )}

      {stale.length === 0 && (
        <section className="an-panel an-stale an-stale--clear">
          <div className="an-panel__head"><h2>待回填指标 · 0 条</h2><span className="an-hint">超过 {METRICS_STALE_DAYS} 天未更新；点一条直接补录</span></div>
          <p className="an-hint">目前没有过期数据。保存指标时会记下更新日期，超过 {METRICS_STALE_DAYS} 天未更新的作品会提醒你回填。</p>
        </section>
      )}

      {stale.length > 0 && (
        <section className="an-panel an-stale">
          <div className="an-panel__head"><h2>待回填指标 · {stale.length} 条</h2><span className="an-hint">超过 {METRICS_STALE_DAYS} 天未更新；点一条直接补录</span></div>
          <ul className="an-stale__list">
            {stale.slice(0, 6).map(({work, days}) => (
              <li key={work.id}>
                <button type="button" onClick={() => { setSelected(work.id); editWork(work) }}>
                  <span className="an-stale__title">{work.title}</span>
                  <span className="an-stale__meta">{days} 天未更新 · {compact(work.views)} 播放</span>
                </button>
              </li>
            ))}
          </ul>
          {stale.length > 6 && <p className="an-hint">还有 {stale.length - 6} 条，按最久未更新排在最前面。</p>}
        </section>
      )}

      <div className="an-grid">
        <section className="an-panel">
          <div className="an-panel__head"><h2>跨作品对比</h2><span className="an-hint">按播放排序，最多 8 条</span></div>
          {works.length ? <BarChart works={works} /> : <p className="an-empty">录入后显示对比。</p>}
          <h2 className="an-sub">发布趋势</h2>
          <TrendChart works={works} />
        </section>

        <section className="an-panel">
          <div className="an-panel__head"><h2>内容归因</h2></div>
          <div className="an-tabs" role="group" aria-label="归因维度">
            {([['style', '风格'], ['hook', '钩子'], ['topic', '题材'], ['bucket', '时长']] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={dimension === id} onClick={() => setDimension(id)}>{label}</button>
            ))}
          </div>
          {groups.length ? (
            <table className="an-table">
              <thead><tr><th>{dimension === 'bucket' ? '时长' : dimension === 'style' ? '风格' : dimension === 'hook' ? '钩子' : '题材'}</th><th>条数</th><th>平均播放</th><th>平均互动率</th></tr></thead>
              <tbody>
                {groups.map(group => (
                  <tr key={group.key} className={group.key === groups[0].key ? 'is-best' : ''}>
                    <td>{group.label}</td><td>{group.count}</td><td>{compact(group.views)}</td><td>{pct(group.engagement)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="an-empty">录入风格、钩子或题材后，这里按互动率排序。</p>}
        </section>
      </div>

      <section className="an-panel an-advice">
        <div className="an-panel__head"><h2>可执行建议</h2><span className="an-hint">按当前数据自动生成</span></div>
        <ol>{advice.map(line => <li key={line}>{line}</li>)}</ol>
      </section>
      <div className="an-tools-head">
        <strong>采集与工具</strong>
        <span>可选：从平台自动采集、蒸馏对标频道、记录账号粉丝；日常查看与录入只需上面的作品区。</span>
      </div>

      <section className="an-panel an-collect">
        <div className="an-panel__head"><h2>平台采集</h2><span className="an-hint">只读平台公开数据，不存账号密码；B 站、YouTube 按天算增量，X 只有赞与回复，抖音用本机浏览器渲染页面，小红书需扫码登录后读已渲染笔记页；后两者都没有播放量</span></div>
        <div className="an-daily">
          <div className="an-daily__head">
            <b>每日一键采集</b>
            <span className="an-hint">每个平台的目标可以直接在这里编辑保存（不必先成功采一次）；每天点一次按顺序全采，看板的「当天新增」要靠每天连续采集</span>
          </div>
          {dailyConfigs.length === 0
            ? <p className="an-hint">还没有保存任何平台配置：点「添加平台配置」填链接或 UID 直接保存，或在下面采集成功一次也会自动记住。</p>
            : <ul className="an-daily__list">
              {dailyConfigs.map(config => (
                <li key={config.platform}>
                  <span className="an-daily__name">{collectPlatformName(config.platform)}</span>
                  <span className="an-hint">{describeCollectConfig(config)}</span>
                  <span className="an-daily__row-actions">
                    <button type="button" className="an-link" disabled={dailyRunning} onClick={() => openDailyEdit(config)}>编辑</button>
                    <button type="button" className="an-link" disabled={dailyRunning} onClick={() => forgetDaily(config.platform)}>移除</button>
                  </span>
                </li>
              ))}
            </ul>}
          {dailyEdit && (
            <div className="an-daily__editor">
              <div className="an-fields">
                <label className="an-field"><span>平台</span>
                  <PlatformSelect value={dailyEdit.platform} onChange={value => switchDailyEditPlatform(value as DailyCollectConfig['platform'])} options={COLLECT_PLATFORMS.map(item => ({ value: item.id, label: item.label }))} ariaLabel="每日采集平台" />
                </label>
                <label className="an-field"><span>{dailyEdit.platform === 'douyin' ? '主页链接或 sec_uid（可选）' : dailyEdit.platform === 'youtube' ? '频道链接 / @handle / 频道 ID（可选）' : '账号 UID（B 站可选）'}</span>
                  <input
                    type="text"
                    placeholder={dailyEdit.platform === 'douyin' ? 'https://www.douyin.com/user/...' : dailyEdit.platform === 'youtube' ? 'https://www.youtube.com/@handle' : '546195 或空间链接'}
                    value={dailyEdit.uid}
                    disabled={dailyEdit.platform === 'x' || dailyEdit.platform === 'xiaohongshu'}
                    onChange={event => setDailyEdit({...dailyEdit, uid: event.target.value})}
                  />
                </label>
              </div>
              <label className="an-field"><span>作品链接或 ID（每行一个；与 UID 都留空保存等于移除该平台）</span>
                <textarea
                  rows={2}
                  value={dailyEdit.targets}
                  placeholder={COLLECT_PLATFORMS.find(item => item.id === dailyEdit.platform)?.hint}
                  onChange={event => setDailyEdit({...dailyEdit, targets: event.target.value})}
                />
              </label>
              <div className="an-form__actions">
                <button type="button" className="an-btn an-btn--primary" onClick={saveDailyEdit}>保存配置</button>
                <button type="button" className="an-btn" onClick={() => setDailyEdit(null)}>取消</button>
              </div>
            </div>
          )}
          <div className="an-form__actions">
            <button type="button" className="an-btn an-btn--primary" disabled={dailyRunning || collecting || dailyConfigs.length === 0} onClick={() => { void runDaily() }}>
              {dailyRunning && !dailyRetry ? '一键采集中…' : `一键采集（${dailyConfigs.length} 个平台）`}
            </button>
            <button type="button" className="an-btn" disabled={dailyRunning || collecting} onClick={openDailyAdd}>
              {dailyConfigs.length === 0 ? '添加平台配置' : '添加 / 编辑平台'}
            </button>
          </div>
          {dailyNote && <p className="an-hint" role="status">{dailyNote}</p>}
          {dailyLast && (
            <div className="an-daily__last">
              <p className="an-hint">上次一键采集：{describeDailyRun(dailyLast)}</p>
              <ul className="an-daily__outcomes">
                {dailyLast.outcomes.map(item => (
                  <li key={item.platform}>
                    <span className={item.ok ? 'an-daily__ok' : 'an-daily__fail'}>{describeStoredOutcome(item)}</span>
                    {!item.ok && (
                      <button type="button" className="an-link" disabled={dailyRunning || collecting} onClick={() => { void retryDaily(item.platform) }}>
                        {dailyRetry === item.platform ? '重试中…' : '重试'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {dailyLast.outcomes.some(item => item.ok && item.spanDays > 1) && (
                <p className="an-hint">提示：标了「区间增量」的平台是漏采多天后补采的，差值是这么多天的总和，不是当天新增。</p>
              )}
            </div>
          )}
        </div>
        <h3 className="an-minor-head">单平台采集一次</h3>
        <div className="an-fields">
          <label className="an-field"><span>平台</span>
            <PlatformSelect value={collectDraft.platform} onChange={value => switchCollectPlatform(value as typeof collectDraft.platform)} options={COLLECT_PLATFORMS.map(item => ({ value: item.id, label: item.label }))} ariaLabel="平台采集" />
          </label>
          <label className="an-field"><span>{collectDraft.platform === 'douyin' ? '主页链接或 sec_uid（可选）' : collectDraft.platform === 'youtube' ? '频道链接 / @handle / 频道 ID（可选）' : '账号 UID（B 站可选）'}</span>
            <input
              type="text"
              placeholder={collectDraft.platform === 'douyin' ? 'https://www.douyin.com/user/...' : collectDraft.platform === 'youtube' ? 'https://www.youtube.com/@handle' : '546195 或空间链接'}
              value={collectDraft.uid}
              disabled={collectDraft.platform === 'x' || collectDraft.platform === 'xiaohongshu'}
              onChange={event => setCollectDraft({...collectDraft, uid: event.target.value})}
            />
          </label>
        </div>
        <label className="an-field"><span>作品链接或 ID（每行一个）</span>
          <textarea
            rows={3}
            value={collectDraft.targets}
            placeholder={COLLECT_PLATFORMS.find(item => item.id === collectDraft.platform)?.hint}
            onChange={event => setCollectDraft({...collectDraft, targets: event.target.value})}
          />
        </label>
        {collectDraft.platform === 'youtube' && (
          <label className="an-field"><span>YouTube API Key</span>
            <input
              type="password"
              placeholder="留空则读环境变量 RUOK_YOUTUBE_API_KEY"
              value={youtubeKey}
              onChange={event => setYoutubeKey(event.target.value)}
            />
          </label>
        )}
        <div className="an-form__actions">
          {collectDraft.platform === 'xiaohongshu' && (
            <button type="button" className="an-btn" disabled={xhsLoggingIn || collecting} onClick={() => { void submitXhsLogin() }}>
              {xhsLoggingIn ? '等待扫码登录…' : '登录小红书'}
            </button>
          )}
          <button type="button" className="an-btn an-btn--primary" disabled={collecting} onClick={() => { void submitCollect() }}>
            {collecting ? '采集进行中…' : '开始采集'}
          </button>
        </div>
        {xhsLoginNote && <p className="an-hint">{xhsLoginNote}</p>}
        {collectNote ? <p className="an-hint">{collectNote}</p> : <p className="an-hint">第一次采集只记下平台累计值，第二天再采才有当天增量。</p>}
      </section>

      <section className="an-panel an-distill">
        <div className="an-panel__head"><h2>{distillPlatform === 'bilibili' ? 'B 站对标 UP 主蒸馏' : 'YouTube 对标频道蒸馏'}</h2><span className="an-hint">{distillPlatform === 'bilibili' ? '贴 UP 主空间链接（如 https://space.bilibili.com/123456）或纯数字 UID（每行一个，最多 5 个）；只读最近公开作品，按时长分档算播放中位数、标题句式与高频词，并排出跨 UP 主爆款榜；公开接口不需要登录或 API Key，不走第三方数据服务' : '贴对标频道链接、@handle 或频道 ID（每行一个，最多 5 个）；只读频道最近公开作品，按时长分档算播放中位数、标题句式与高频词，并排出跨频道爆款榜；与上方共用 YouTube API Key，不走第三方数据服务'}</span></div>
        <div className="an-tabs" role="group" aria-label="蒸馏平台">
          <button type="button" aria-pressed={distillPlatform === 'youtube'} onClick={() => setDistillPlatform('youtube')}><BrandIcon id="youtube" size={14} /> YouTube</button>
          <button type="button" aria-pressed={distillPlatform === 'bilibili'} onClick={() => setDistillPlatform('bilibili')}><BrandIcon id="bilibili" size={14} /> B 站</button>
        </div>
        <div className="an-fields">
          <label className="an-field"><span>采样作品数（每{distillPlatform === 'bilibili' ? '个 UP 主' : '频道'} 5–50）</span>
            <input
              type="number"
              min={5}
              max={50}
              value={distillPlatform === 'bilibili' ? biliDistillLimit : distillLimit}
              onChange={event => {
                const value = Number(event.target.value)
                if (distillPlatform === 'bilibili') setBiliDistillLimit(value)
                else setDistillLimit(value)
              }}
            />
          </label>
        </div>
        <label className="an-field"><span>{distillPlatform === 'bilibili' ? '对标 UP 主（每行一个）' : '对标频道（每行一个）'}</span>
          <textarea
            rows={2}
            value={distillPlatform === 'bilibili' ? biliDistillChannels : distillChannels}
            placeholder={distillPlatform === 'bilibili' ? 'https://space.bilibili.com/123456\n或纯数字 UID' : 'https://www.youtube.com/@handle\n@another-handle 或 UC 开头的频道 ID'}
            onChange={event => {
              const value = event.target.value
              if (distillPlatform === 'bilibili') setBiliDistillChannels(value)
              else setDistillChannels(value)
            }}
          />
        </label>
        <div className="an-form__actions">
          <button type="button" className="an-btn an-btn--primary" disabled={distilling} onClick={() => { void submitDistill() }}>
            {distilling ? '蒸馏中…' : '开始蒸馏'}
          </button>
          <span className="an-hint">上次填的{distillPlatform === 'bilibili' ? ' UP 主' : '频道'}与采样数会自动记住，下次打开直接带出。</span>
        </div>
        {distillNote && <p className="an-hint">{distillNote}</p>}
        {!distillResult && <p className="an-hint">{distillPlatform === 'bilibili' ? '分档播放中位数比平均数更稳，避免一条爆款拉偏；B 站数据来自公开接口（不需要登录），只取最近公开作品的播放、点赞、评论与时长。' : '分档播放中位数比平均数更稳，避免一条爆款拉偏；播放量来自 YouTube Data API，收藏与转发官方不公开。'}</p>}
        {distillResult && (
          <div className="an-distill__result">
            <div className="an-distill__channels">
              {distillResult.channels.map(channel => {
                const best = bestBucketId(channel)
                return (
                  <article key={channel.channelId} className="an-distill__card">
                    <header className="an-distill__cardhead">
                      <div>
                        <h3>{channel.title}</h3>
                        <span className="an-hint">{distillResult.platform === 'bilibili' ? `UID ${channel.channelId}` : channel.channelId} · 粉丝 {fmtCount(channel.subscribers)} · 采样 {channel.sampled}{channel.videoCount !== null ? `/${channel.videoCount}` : ''} 条</span>
                      </div>
                      <div className="an-distill__kpi">
                        <span>播放中位数<b>{fmtCount(channel.medianViews)}</b></span>
                        <span>最高播放<b>{fmtCount(channel.maxViews)}</b></span>
                      </div>
                    </header>
                    <table className="an-table an-distill__table">
                      <thead><tr><th>时长分档</th><th>条数</th><th>播放中位数</th><th>最高播放</th></tr></thead>
                      <tbody>
                        {channel.buckets.map(bucket => (
                          <tr key={bucket.id} className={bucket.id === best ? 'is-best' : undefined}>
                            <td>{bucket.label}</td>
                            <td>{bucket.count}</td>
                            <td>{fmtCount(bucket.medianViews)}</td>
                            <td>{fmtCount(bucket.maxViews)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {channel.patterns.length > 0 && (
                      <div className="an-distill__chips"><span className="an-hint">标题句式</span>{channel.patterns.map(pattern => <span key={pattern.id} className="an-chip">{pattern.label} {pattern.count} 条（{Math.round(pattern.share * 100)}%）</span>)}</div>
                    )}
                    {channel.keywords.length > 0 && (
                      <div className="an-distill__chips"><span className="an-hint">标题高频词</span>{channel.keywords.map(item => <span key={item.word} className="an-chip an-chip--soft">{item.word} ×{item.count}</span>)}</div>
                    )}
                    {channel.warnings.length > 0 && <p className="an-hint">{channel.warnings.slice(0, 2).join(' · ')}</p>}
                  </article>
                )
              })}
            </div>
            <h3 className="an-distill__subhead">爆款榜 · 跨频道/UP 主播放前 {distillResult.viral.length}</h3>
            <table className="an-table an-distill__viral">
              <thead><tr><th>#</th><th>标题</th><th>频道 / UP 主</th><th>时长</th><th>播放</th><th>点赞</th><th>评论</th><th>相对中位数</th><th>发布</th></tr></thead>
              <tbody>
                {distillResult.viral.map((video, index) => (
                  <tr key={video.videoId} className={index === 0 ? 'is-best' : undefined}>
                    <td>{index + 1}</td>
                    <td className="an-distill__title"><a href={video.url} target="_blank" rel="noopener noreferrer">{video.title}</a></td>
                    <td>{video.channelTitle}</td>
                    <td>{fmtDuration(video.durationSec)}</td>
                    <td>{fmtCount(video.views)}</td>
                    <td>{fmtCount(video.likes)}</td>
                    <td>{fmtCount(video.comments)}</td>
                    <td>{video.viralMultiple === null ? '—' : `×${video.viralMultiple}`}</td>
                    <td>{fmtDate(video.publishedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {distillResult.warnings.length > 0 && <p className="an-hint">{distillResult.warnings.slice(0, 4).join(' · ')}</p>}
            <div className="an-form__actions">
              <button type="button" className="an-btn an-btn--primary" onClick={() => { saveDistillResult(distillResult); flash('已带入智能选题'); navigate('/topics') }}>
                带去智能选题
              </button>
            </div>
            <p className="an-hint">蒸馏结果已自动保存在本机，可在「智能选题」里作为对标依据；不写进运营库。</p>
          </div>
        )}
      </section>

      <section className="an-panel an-followers">
        <div className="an-panel__head"><h2>账号粉丝</h2><span className="an-hint">按平台记某天的账号粉丝总数；同一天同一平台再存一次只覆盖，不会多一行</span></div>
        <div className="an-fields">
          <label className="an-field"><span>日期</span>
            <input type="date" value={followerDraft.day} onChange={event => setFollowerDraft({...followerDraft, day: event.target.value})} />
          </label>
          <label className="an-field"><span>平台</span>
            <PlatformSelect value={followerDraft.platform} onChange={value => setFollowerDraft({...followerDraft, platform: value})} options={PLATFORMS.map(platform => ({ value: platform, label: platform }))} ariaLabel="账号粉丝平台" />
          </label>
          <label className="an-field"><span>粉丝总数</span>
            <input type="number" min={0} value={followerDraft.total} onChange={event => setFollowerDraft({...followerDraft, total: event.target.value})} />
          </label>
        </div>
        <div className="an-form__actions">
          <button type="button" className="an-btn an-btn--primary" onClick={() => { void submitFollowers() }}>保存粉丝数据</button>
        </div>
        {followers.length > 0 ? (
          <ul className="an-stale__list">
            {[...followers].reverse().slice(0, 6).map(point => (
              <li key={`${point.day}-${point.platform}`}>
                <span className="an-stale__title">{point.day} · {point.platform}</span>
                <span className="an-stale__meta">粉丝总数 {point.total === null ? '未填' : compact(point.total)}{point.gain === null ? '' : ` · 涨 ${point.gain}${(point.spanDays ?? 1) > 1 ? `（${point.spanDays} 天区间增量）` : ''}`}{point.loss === null ? '' : ` · 掉 ${point.loss}`}</span>
              </li>
            ))}
          </ul>
        ) : <p className="an-hint">还没有粉丝数据；上面的入口会把记录写进服务端运营库。</p>}
      </section>

      </>}
      </div>
    </main>
  )
}
