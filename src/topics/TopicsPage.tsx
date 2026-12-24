// Added by the RUOK fork on 2026-11-17: 智能选题 module page (local rules, no network).
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { insightFromEvidencePack, mergeTopicInsights, parseEvidencePack, type EvidencePack } from './topic-evidence'
import { detectUnresolvedQuestions, generateGapTopics, type UnresolvedQuestion } from './topic-gaps'
import { loadEvidencePacks, removeEvidencePack, saveEvidencePack } from './evidence-store'
import { fetchBilibiliCommentEvidence, fetchMultiPlatformEvidence, fetchRedditEvidence, fetchXhsCommentEvidence, fetchYouTubeCommentEvidence } from './topic-evidence-client'
import { Link, useNavigate } from 'react-router'
import { Check, ChevronDown, Copy, Lightbulb, MessageSquare, PenLine, RefreshCw, ShieldCheck, Sparkles, Trash2, TrendingUp, Upload } from 'lucide-react'
import { TOPIC_ANGLES, TOPIC_PLATFORMS, generateTopics, insightFromDistill, type Topic, type TopicAngle, type TopicInsight, type TopicPlatform } from './topic-generator'
import { checkHook, hookCaption, hookVariantLabel } from './hook-formulas'
import { reissuePlan, titleFromFormula } from './viral-remix'
import { fetchTopicModelStatus, generateTopicsWithModel, type TopicModelStatus } from './topic-ai-client'
import { copyText } from '@/workspace/clipboard'
import BrandIcon from '@/workspace/BrandIcon'
import { PageHeader, PageHeaderLink } from '@/workspace/PageHeader'
import { takeTopicsHandoff, topicSource, writePublishHandoff, type TopicsHandoff } from '@/workspace/handoff'
import { loadDistillHistory, type StoredDistill } from '@/analytics/distill-store'
import './topics.css'

const SAVED_KEY = 'ruok-topic-basket'
const AI_SOURCE_KEY = 'ruok.topics.ai-connection.v1'
const YOUTUBE_KEY_STORAGE = 'ruok.youtube.apiKey'
const MAX_IMPORT_BYTES = 2_000_000

const loadAiSource = (): string => {
  try { return window.localStorage.getItem(AI_SOURCE_KEY) ?? '' } catch { return '' }
}
const saveAiSource = (connectionId: string) => {
  try {
    if (connectionId) window.localStorage.setItem(AI_SOURCE_KEY, connectionId)
    else window.localStorage.removeItem(AI_SOURCE_KEY)
  } catch { /* 存不下只影响下次默认选择 */ }
}

type SavedTopic = Pick<Topic, 'id' | 'title' | 'hook' | 'angle' | 'platform' | 'format'> & { readonly savedAt: number; readonly evidence?: string; readonly evidenceUrl?: string }
type TrendSourceOption = { readonly id: string; readonly name: string; readonly note: string }
type TrendItem = { readonly title: string; readonly link?: string; readonly publishedAt?: string }
type TrendResponse = { ok?: boolean; error?: string; source?: { name: string }; fetchedAt?: string; cached?: boolean; items?: TrendItem[] }

type MultiEvidencePlatform = 'bilibili' | 'x' | 'douyin' | 'xiaohongshu'
const MULTI_PLATFORM_OPTIONS: readonly {readonly value: MultiEvidencePlatform; readonly label: string}[] = [
  { value: 'bilibili', label: 'B 站' },
  { value: 'x', label: 'X' },
  { value: 'douyin', label: '抖音' },
  { value: 'xiaohongshu', label: '小红书' },
]
const MULTI_FIELD: Readonly<Record<MultiEvidencePlatform, {label: string; placeholder: string}>> = {
  bilibili: { label: '作品链接、BV 号或 av 号（每行一个）', placeholder: 'https://www.bilibili.com/video/BV...' },
  x: { label: '帖子链接或推文 ID（每行一个）', placeholder: 'https://x.com/.../status/...' },
  douyin: { label: '作品链接、分享短链或视频 ID（每行一个）', placeholder: 'https://www.douyin.com/video/...' },
  xiaohongshu: { label: '带 xsec_token 的完整笔记链接（每行一个）', placeholder: 'https://www.xiaohongshu.com/explore/...?xsec_token=...' },
}

const platformName = (id: TopicPlatform) => TOPIC_PLATFORMS.find(item => item.id === id)?.name ?? id
const angleName = (id: TopicAngle) => TOPIC_ANGLES.find(item => item.id === id)?.name ?? id

/** 钩子自检与首帧大字：对应「黄金 3 秒钩子公式」的自检清单与画面 + 字幕双通道。 */
function HookMeta({ topic }: { topic: Topic }) {
  const check = checkHook(topic.hook)
  const hints = check.failed.map(item => item.hint).join(' ')
  return <p className="topics-hookmeta">
    <span className="topics-hookmeta__caption" title="首帧大字：文字抛悬念，画面同步给醒目大字">{hookCaption(topic.title)}</span>
    <span
      className="topics-hookmeta__check"
      data-state={check.passed === check.total ? 'ok' : 'todo'}
      title={hints || '四条钩子心法都已满足'}
    >
      <ShieldCheck size={12} aria-hidden="true" />钩子自检 {check.passed}/{check.total} · {check.verdict}
    </span>
  </p>
}

/** 开头赛马：同一条脚本的多个备选开场，小流量测点击，跑赢的那条再放大。 */
function HookRace({ topic, open, onToggle }: { topic: Topic; open: boolean; onToggle: () => void }) {
  const variants = topic.hookVariants ?? []
  if (variants.length < 2) return null
  return <div className="topics-race">
    <button type="button" className="topics-race__toggle" aria-expanded={open} onClick={onToggle}>
      开头赛马 {variants.length} 条
      <ChevronDown size={12} aria-hidden="true" className="topics-race__chevron" />
    </button>
    {open && <ol className="topics-race__list">
      {variants.map((variant, index) => <li key={variant.text}>
        <span className="topics-race__tag">{hookVariantLabel(variant.formula, index)}</span>
        <span className="topics-race__text">{variant.text}</span>
      </li>)}
    </ol>}
  </div>
}

/** 互动设计：讨论缺口、二选一与置顶评论，评论权重高于点赞，写的时候就要给评论区留接口。 */
function EngagementDesign({ topic, onCopy }: { topic: Topic; onCopy: (text: string, done: string) => void }) {
  const plan = topic.engagement
  if (!plan) return null
  return <div className="topics-engage">
    <p className="topics-engage__row"><span className="topics-engage__tag">讨论缺口</span>{plan.gap}</p>
    <p className="topics-engage__row"><span className="topics-engage__tag">二选一</span>{plan.poll}</p>
    {plan.seedComment && <p className="topics-engage__row">
      <span className="topics-engage__tag">置顶评论</span>
      <span className="topics-engage__body">{plan.seedComment}</span>
      <button type="button" className="topics-engage__copy" onClick={() => onCopy(plan.seedComment, '已复制置顶评论')}>复制</button>
    </p>}
  </div>
}

function loadSaved(): SavedTopic[] {
  try {
    const raw = window.localStorage.getItem(SAVED_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((item): item is SavedTopic => !!item && typeof item === 'object' && 'title' in item && typeof item.title === 'string') : []
  } catch {
    return []
  }
}

/** 选题 → 文案发布: the draft carries title, hook and outline, so the writer starts from the chosen topic. */
type HandoffTopic = Pick<Topic, 'title' | 'hook' | 'platform' | 'angle' | 'format'> & {readonly outline?: readonly string[]; readonly evidence?: string; readonly evidenceUrl?: string}

const fmtInsightViews = (value: number | null) => (value === null ? '—' : value >= 10000 ? `${(value / 10000).toFixed(1)} 万` : value.toLocaleString('zh-CN'))
const packStats = (pack: EvidencePack) => [
  pack.videos.length ? `${pack.videos.length} 条爆款` : '',
  pack.comments.length ? `${pack.comments.length} 条评论` : '',
  pack.voiceGroups.length ? `${pack.voiceGroups.length} 组需求` : '',
  pack.suggestedTopics.length ? `${pack.suggestedTopics.length} 条原有选题` : '',
].filter(Boolean).join(' · ') || '只有关键词'
const fmtPackTime = (value: number) => new Date(value).toLocaleString('zh-CN', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'})

export default function TopicsPage() {
  const navigate = useNavigate()
  const [keyword, setKeyword] = useState('')
  const [platform, setPlatform] = useState<TopicPlatform>('xiaohongshu')
  const [angle, setAngle] = useState<TopicAngle>('checklist')
  const [seed, setSeed] = useState(1)
  const [batch, setBatch] = useState<Topic[]>([])
  const [saved, setSaved] = useState<SavedTopic[]>([])
  const [notice, setNotice] = useState('')
  /** 展开「开头赛马」的选题 id：只在需要测开头时才展开，默认收起。 */
  const [raceOpen, setRaceOpen] = useState<readonly string[]>([])
  const toggleRace = useCallback((id: string) => {
    setRaceOpen(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]))
  }, [])
  // 选题篮里同时只展开一条「旧母题换壳」，避免整页被清单撑满。
  const [reissueKey, setReissueKey] = useState<string | null>(null)
  const [origin, setOrigin] = useState<TopicsHandoff | null>(null)
  const [history, setHistory] = useState<StoredDistill[]>(() => loadDistillHistory())
  const [distillSavedAt, setDistillSavedAt] = useState<number>(() => loadDistillHistory()[0]?.savedAt ?? 0)
  const [useInsight, setUseInsight] = useState(() => loadDistillHistory().length > 0)
  const [focusVideoId, setFocusVideoId] = useState('')
  const [modelStatus, setModelStatus] = useState<TopicModelStatus | null>(null)
  const [aiConnectionId, setAiConnectionId] = useState(() => loadAiSource())
  const [aiBusy, setAiBusy] = useState(false)
  const [aiNote, setAiNote] = useState('')
  const [trendSources, setTrendSources] = useState<TrendSourceOption[]>([])
  const [trendSourceId, setTrendSourceId] = useState('')
  const [trendItems, setTrendItems] = useState<TrendItem[]>([])
  const [trendMeta, setTrendMeta] = useState<{ name: string; fetchedAt: string; cached: boolean } | null>(null)
  const [trendError, setTrendError] = useState('')
  const [trendBusy, setTrendBusy] = useState(false)
  const [evidencePacks, setEvidencePacks] = useState<EvidencePack[]>(() => loadEvidencePacks())
  const [selectedEvidenceId, setSelectedEvidenceId] = useState(() => loadEvidencePacks()[0]?.id ?? '')
  const [useEvidence, setUseEvidence] = useState(() => loadEvidencePacks().length > 0)
  const [importText, setImportText] = useState('')
  const [evidenceNote, setEvidenceNote] = useState('')
  const [ytVideos, setYtVideos] = useState('')
  const [ytLimit, setYtLimit] = useState('20')
  const [ytKey, setYtKey] = useState(() => {
    try { return window.localStorage.getItem(YOUTUBE_KEY_STORAGE) ?? '' } catch { return '' }
  })
  const [ytBusy, setYtBusy] = useState(false)
  const [biliCommentVideos, setBiliCommentVideos] = useState('')
  const [biliCommentLimit, setBiliCommentLimit] = useState('20')
  const [biliCommentBusy, setBiliCommentBusy] = useState(false)
  const [xhsCommentNotes, setXhsCommentNotes] = useState('')
  const [xhsCommentLimit, setXhsCommentLimit] = useState('20')
  const [xhsCommentBusy, setXhsCommentBusy] = useState(false)
  const [multiPlatform, setMultiPlatform] = useState<MultiEvidencePlatform>('bilibili')
  const [multiTargets, setMultiTargets] = useState('')
  const [multiUid, setMultiUid] = useState('')
  const [multiLimit, setMultiLimit] = useState('10')
  const [multiBusy, setMultiBusy] = useState(false)
  const [redditTargets, setRedditTargets] = useState('')
  const [redditPostLimit, setRedditPostLimit] = useState('10')
  const [redditCommentLimit, setRedditCommentLimit] = useState('20')
  const [redditBusy, setRedditBusy] = useState(false)
  const importFileRef = useRef<HTMLInputElement>(null)
  const handed = useRef(false)

  useEffect(() => { setSaved(loadSaved()) }, [])
  useEffect(() => {
    let alive = true
    void fetch('/api/trends/sources')
      .then(response => response.ok ? response.json() as Promise<{ ok?: boolean; sources?: TrendSourceOption[] }> : null)
      .then(payload => {
        if (!alive || !payload?.ok || !payload.sources?.length) return
        setTrendSources(payload.sources)
        setTrendSourceId(current => current || payload.sources![0].id)
      })
      .catch(() => { /* 热点源清单取不到时，选题仍按本机规则可用 */ })
    return () => { alive = false }
  }, [])
  useEffect(() => {
    try { window.localStorage.setItem(SAVED_KEY, JSON.stringify(saved)) } catch { /* a full disk only costs the basket */ }
  }, [saved])
  useEffect(() => {
    let alive = true
    void fetchTopicModelStatus().then(status => {
      if (!alive) return
      setModelStatus(status)
      const candidates = status.candidates ?? []
      if (!candidates.length) return
      const saved = loadAiSource()
      const picked = candidates.some(item => item.connectionId === saved) ? saved : candidates[0].connectionId
      setAiConnectionId(picked)
      saveAiSource(picked)
    })
    return () => { alive = false }
  }, [])

  const flash = useCallback((text: string) => {
    setNotice(text)
    window.setTimeout(() => setNotice(''), 1600)
  }, [])

  const distill = useMemo(
    () => history.find(item => item.savedAt === distillSavedAt) ?? history[0] ?? null,
    [history, distillSavedAt],
  )
  const fullInsight = useMemo(() => (distill ? insightFromDistill(distill.result) : null), [distill])
  const selectedPack = useMemo(
    () => evidencePacks.find(item => item.id === selectedEvidenceId) ?? evidencePacks[0] ?? null,
    [evidencePacks, selectedEvidenceId],
  )
  const evidenceInsight = useMemo(() => (selectedPack ? insightFromEvidencePack(selectedPack) : null), [selectedPack])
  const selectedGaps = useMemo(() => (selectedPack ? detectUnresolvedQuestions(selectedPack.comments) : []), [selectedPack])
  const activeInsight = useMemo(
    () => mergeTopicInsights(useInsight ? fullInsight : null, useEvidence ? evidenceInsight : null),
    [useInsight, fullInsight, useEvidence, evidenceInsight],
  )

  const regenerate = (nextInsight: TopicInsight | null, nextSeed = seed) => {
    setFocusVideoId('')
    setBatch(generateTopics(keyword, platform, angle, nextSeed, nextInsight))
  }

  const generate = (nextSeed = seed) => {
    setFocusVideoId('')
    setBatch(generateTopics(keyword, platform, angle, nextSeed, activeInsight))
    setSeed(nextSeed)
  }

  /** 勾选/取消带入对标依据时，立即按当前条件重算这一批，依据有没有生效一眼可见。 */
  const toggleInsight = () => {
    const next = !useInsight
    setUseInsight(next)
    regenerate(mergeTopicInsights(next ? fullInsight : null, useEvidence ? evidenceInsight : null))
  }

  const toggleEvidence = () => {
    const next = !useEvidence
    setUseEvidence(next)
    regenerate(mergeTopicInsights(useInsight ? fullInsight : null, next ? evidenceInsight : null))
  }

  /** 选中/重新应用一份证据包：保存已在 localStorage，随即带入当前条件重算这一批。 */
  const applyEvidencePack = (pack: EvidencePack, packs: EvidencePack[], message: string) => {
    setEvidencePacks(packs)
    setSelectedEvidenceId(pack.id)
    setUseEvidence(true)
    regenerate(mergeTopicInsights(useInsight ? fullInsight : null, insightFromEvidencePack(pack)))
    setEvidenceNote(message)
  }

  const chooseEvidencePack = (id: string) => {
    const pack = evidencePacks.find(item => item.id === id)
    if (!pack) return
    setSelectedEvidenceId(id)
    setUseEvidence(true)
    setFocusVideoId('')
    regenerate(mergeTopicInsights(useInsight ? fullInsight : null, insightFromEvidencePack(pack)))
    flash(`已用证据包「${pack.name}」重算这一批`)
  }

  /** 评论区未解决问题直接转成选题：单条或整批（最多 10 条），依据引用问题原话与点赞数。 */
  const generateFromGaps = (gaps: readonly UnresolvedQuestion[], label: string) => {
    const topics = generateGapTopics(gaps, platform, angle, {limit: 10})
    if (!topics.length) {
      flash('没有识别到可转成选题的未解决问题')
      return
    }
    setFocusVideoId('')
    setSeed(current => current + 1)
    setBatch(topics)
    flash(label)
  }

  const importEvidenceText = (text: string, fileName?: string) => {
    try {
      const pack = parseEvidencePack(text, fileName ? {fileName} : {})
      const packs = saveEvidencePack(pack)
      applyEvidencePack(
        pack,
        packs,
        `已保存「${pack.name}」：${packStats(pack)}${pack.warnings.length ? `；注意：${pack.warnings.join('；')}` : ''}`,
      )
      setImportText('')
      flash('已导入数据包并带入选题')
    } catch (error) {
      setEvidenceNote(`导入失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > MAX_IMPORT_BYTES) {
      setEvidenceNote('导入失败：数据包超过 2MB，请只导出需要的评论/爆款，或拆成多份导入')
      return
    }
    try {
      importEvidenceText(await file.text(), file.name)
    } catch {
      setEvidenceNote('导入失败：文件读取不到，请重试')
    }
  }

  const removePack = (id: string) => {
    const nextPacks = removeEvidencePack(id)
    setEvidencePacks(nextPacks)
    if (selectedEvidenceId !== id) {
      flash('已删除证据包')
      return
    }
    const nextSelected = nextPacks[0] ?? null
    setSelectedEvidenceId(nextSelected?.id ?? '')
    setUseEvidence(Boolean(nextSelected))
    regenerate(mergeTopicInsights(useInsight ? fullInsight : null, nextSelected ? insightFromEvidencePack(nextSelected) : null))
    flash(nextSelected ? `已删除，切到证据包「${nextSelected.name}」` : '已删除最后一份证据包')
  }

  /** 抓取 YouTube 公开一级高赞评论：走本机服务端官方 API，Key 只在本机复用，不写入证据包。 */
  const fetchYtComments = async () => {
    if (ytBusy) return
    if (!ytVideos.trim()) {
      setEvidenceNote('先贴 1–5 个 YouTube 视频链接，再抓取高赞评论')
      return
    }
    const numeric = Number(ytLimit)
    const limit = Number.isFinite(numeric) ? Math.min(50, Math.max(5, Math.round(numeric))) : 20
    setYtBusy(true)
    setEvidenceNote('')
    try {
      if (ytKey.trim()) {
        try { window.localStorage.setItem(YOUTUBE_KEY_STORAGE, ytKey.trim()) } catch { /* 存不了就只用于这一次 */ }
      }
      const pack = await fetchYouTubeCommentEvidence({videos: ytVideos, limit, apiKey: ytKey})
      setYtLimit(String(limit))
      const packs = saveEvidencePack(pack)
      applyEvidencePack(
        pack,
        packs,
        pack.warnings.length
          ? `已抓取 ${pack.videos.length} 个视频的 ${pack.comments.length} 条高赞评论并带入选题；注意：${pack.warnings.join('；')}`
          : `已抓取 ${pack.videos.length} 个视频的 ${pack.comments.length} 条高赞评论并带入选题`,
      )
      flash(`已采集 ${pack.comments.length} 条高赞评论`)
    } catch (error) {
      setEvidenceNote(`YouTube 评论抓取失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setYtBusy(false)
    }
  }

  /** 抓取 B 站公开一级评论：走本机服务端公开接口，不需要登录或 API Key。 */
  const fetchBiliComments = async () => {
    if (biliCommentBusy) return
    if (!biliCommentVideos.trim()) {
      setEvidenceNote('先贴 1–5 个 B 站作品链接、BV 号或 av 号，再抓取评论')
      return
    }
    const numeric = Number(biliCommentLimit)
    const limit = Number.isFinite(numeric) ? Math.min(50, Math.max(5, Math.round(numeric))) : 20
    setBiliCommentBusy(true)
    setEvidenceNote('')
    try {
      const pack = await fetchBilibiliCommentEvidence({targets: biliCommentVideos, limit})
      setBiliCommentLimit(String(limit))
      const packs = saveEvidencePack(pack)
      applyEvidencePack(
        pack,
        packs,
        pack.warnings.length
          ? `已抓取 ${pack.videos.length} 个 B 站作品的 ${pack.comments.length} 条公开评论并带入选题；注意：${pack.warnings.join('；')}`
          : `已抓取 ${pack.videos.length} 个 B 站作品的 ${pack.comments.length} 条公开评论并带入选题`,
      )
      flash(`已采集 ${pack.comments.length} 条 B 站评论`)
    } catch (error) {
      setEvidenceNote(`B 站评论抓取失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBiliCommentBusy(false)
    }
  }

  /** 小红书首屏公开评论：复用已登录的持久化浏览器会话，只读笔记页首屏已渲染评论。 */
  const fetchXhsComments = async () => {
    if (xhsCommentBusy) return
    if (!xhsCommentNotes.trim()) {
      setEvidenceNote('先贴 1–5 个带 xsec_token 的小红书笔记链接，再抓取首屏评论')
      return
    }
    const numeric = Number(xhsCommentLimit)
    const limit = Number.isFinite(numeric) ? Math.min(50, Math.max(5, Math.round(numeric))) : 20
    setXhsCommentBusy(true)
    setEvidenceNote('')
    try {
      const pack = await fetchXhsCommentEvidence({targets: xhsCommentNotes, limit})
      setXhsCommentLimit(String(limit))
      const packs = saveEvidencePack(pack)
      applyEvidencePack(
        pack,
        packs,
        pack.warnings.length
          ? `已抓取 ${pack.videos.length} 篇小红书笔记首屏的 ${pack.comments.length} 条评论并带入选题；注意：${pack.warnings.join('；')}`
          : `已抓取 ${pack.videos.length} 篇小红书笔记首屏的 ${pack.comments.length} 条公开评论并带入选题`,
      )
      flash(`已采集 ${pack.comments.length} 条小红书首屏评论`)
    } catch (error) {
      setEvidenceNote(`小红书评论抓取失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setXhsCommentBusy(false)
    }
  }

  /** 直连采集 B 站 / X / 抖音 / 小红书的公开内容为爆款样本证据（不写运营库；评论原文另用 B 站 / 小红书评论、YouTube、Reddit 或导入）。 */
  const fetchMulti = async () => {
    if (multiBusy) return
    const account = (multiPlatform === 'bilibili' || multiPlatform === 'douyin') ? multiUid.trim() : ''
    if (!multiTargets.trim() && !account) {
      setEvidenceNote('先贴作品/笔记/帖子链接，或填可选账号标识，再点击直连采集')
      return
    }
    const limit = Math.min(multiPlatform === 'xiaohongshu' ? 5 : 20, Math.max(1, Math.round(Number(multiLimit) || 10)))
    setMultiBusy(true)
    setEvidenceNote('')
    try {
      const pack = await fetchMultiPlatformEvidence({platform: multiPlatform, targets: multiTargets, uid: account, limit})
      setMultiLimit(String(limit))
      const packs = saveEvidencePack(pack)
      applyEvidencePack(
        pack,
        packs,
        pack.warnings.length
          ? `已直连采集 ${pack.videos.length} 条样本并带入选题；注意：${pack.warnings.join('；')}`
          : `已直连采集 ${pack.videos.length} 条公开样本并带入选题`,
      )
      const multiLabel = MULTI_PLATFORM_OPTIONS.find(item => item.value === multiPlatform)?.label ?? multiPlatform
      flash(`已采集 ${pack.videos.length} 条${multiLabel}样本`)
    } catch (error) {
      setEvidenceNote(`直连采集失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setMultiBusy(false)
    }
  }

  /** 抓取 Reddit 公开热帖/一级评论：走本机服务端公开 JSON，不需要登录或 API Key。 */
  const fetchReddit = async () => {
    if (redditBusy) return
    if (!redditTargets.trim()) {
      setEvidenceNote('先贴 1–5 个 Reddit 社区名（r/xxx）或帖子链接，再抓取')
      return
    }
    const postLimit = Math.min(25, Math.max(5, Math.round(Number(redditPostLimit) || 10)))
    const commentLimit = Math.min(50, Math.max(5, Math.round(Number(redditCommentLimit) || 20)))
    setRedditBusy(true)
    setEvidenceNote('')
    try {
      const pack = await fetchRedditEvidence({targets: redditTargets, limit: postLimit, commentsLimit: commentLimit})
      setRedditPostLimit(String(postLimit))
      setRedditCommentLimit(String(commentLimit))
      const packs = saveEvidencePack(pack)
      applyEvidencePack(
        pack,
        packs,
        pack.warnings.length
          ? `已抓取 ${pack.videos.length} 个帖子/社区样本、${pack.comments.length} 条评论并带入选题；注意：${pack.warnings.join('；')}`
          : `已抓取 ${pack.videos.length} 个帖子/社区样本、${pack.comments.length} 条公开评论并带入选题`,
      )
      flash(`已采集 ${pack.comments.length} 条 Reddit 评论`)
    } catch (error) {
      setEvidenceNote(`Reddit 采集失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setRedditBusy(false)
    }
  }

  const refreshDistill = () => {
    const latest = loadDistillHistory()
    setHistory(latest)
    setDistillSavedAt(latest[0]?.savedAt ?? 0)
    setFocusVideoId('')
    if (latest.length) setUseInsight(true)
    flash(latest.length ? '已读取最近多次对标蒸馏' : '本机还没有对标蒸馏结果')
  }

  /** 在历史蒸馏之间切换：换依据后立即按当前条件重算这一批。 */
  const chooseDistill = (savedAt: number) => {
    setDistillSavedAt(savedAt)
    setFocusVideoId('')
    const picked = history.find(item => item.savedAt === savedAt)
    if (!picked) return
    const insight = insightFromDistill(picked.result)
    setUseInsight(true)
    setBatch(generateTopics(keyword, platform, angle, seed, mergeTopicInsights(insight, useEvidence ? evidenceInsight : null)))
    flash(`已切换到 ${new Date(picked.savedAt).toLocaleDateString('zh-CN')} 的对标蒸馏`)
  }

  /** 爆款条目一键「用这条出同款选题」：整批选题都引用这条原视频作依据，关键词为空时用视频标题。 */
  const generateFromViral = (video: { readonly videoId: string; readonly title: string }) => {
    if (!fullInsight) return flash('当前没有对标依据')
    const nextKeyword = keyword.trim() || video.title
    if (!keyword.trim()) setKeyword(nextKeyword)
    setUseInsight(true)
    setFocusVideoId(video.videoId)
    const nextSeed = seed + 1
    setSeed(nextSeed)
    const insight = mergeTopicInsights(fullInsight, useEvidence ? evidenceInsight : null)
    setBatch(generateTopics(nextKeyword, platform, angle, nextSeed, insight, { focusVideoId: video.videoId }))
    flash(`已按爆款《${video.title}》生成同款选题（整批引用它作依据）`)
  }

  /** 模型生成 10 条带依据选题；没有可用模型或调用失败时回落到本机规则生成。 */
  const generateWithModel = async () => {
    if (aiBusy) return
    setAiBusy(true)
    setAiNote('')
    const fallback = () => {
      const nextSeed = seed + 1
      setSeed(nextSeed)
      setBatch(generateTopics(keyword, platform, angle, nextSeed, activeInsight))
      setFocusVideoId('')
    }
    try {
      const status = await fetchTopicModelStatus()
      setModelStatus(status)
      const candidates = status.candidates ?? []
      const chosen = candidates.some(item => item.connectionId === aiConnectionId)
        ? aiConnectionId
        : candidates[0]?.connectionId ?? ''
      if (chosen && chosen !== aiConnectionId) {
        setAiConnectionId(chosen)
        saveAiSource(chosen)
      }
      if (!status.available && !chosen) {
        setAiNote(`${status.reason ?? '还没有接通模型'}；已用本机规则生成兜底。`)
        fallback()
        flash('未接通模型，已用规则生成兜底')
        return
      }
      const result = await generateTopicsWithModel({
        keyword,
        platform,
        angle,
        insight: activeInsight,
        ...(chosen ? { connectionId: chosen } : {}),
      })
      setFocusVideoId('')
      setBatch(result.topics)
      const who = result.connection?.name ? `${result.connection.name}${result.connection.model ? ` · ${result.connection.model}` : ''}` : '模型'
      setAiNote(`已用 ${who} 生成 ${result.topics.length} 条带依据选题`)
      flash(`模型生成 ${result.topics.length} 条选题`)
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure)
      setAiNote(`模型生成失败：${message}；已用本机规则生成兜底。`)
      fallback()
      flash('模型生成失败，已用规则兜底')
    } finally {
      setAiBusy(false)
    }
  }

  /** 热点取词只拿公开 RSS 的标题，填进关键词由人决定要不要用。 */
  const fetchTrend = async () => {
    if (!trendSourceId || trendBusy) return
    setTrendBusy(true)
    setTrendError('')
    try {
      const response = await fetch('/api/trends/fetch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceId: trendSourceId }),
      })
      const payload = await response.json() as TrendResponse
      if (!payload.ok) throw new Error(payload.error || '热点源暂时取不到')
      setTrendItems(payload.items ?? [])
      setTrendMeta({ name: payload.source?.name ?? '', fetchedAt: payload.fetchedAt ?? new Date().toISOString(), cached: !!payload.cached })
    } catch (error) {
      setTrendItems([])
      setTrendMeta(null)
      setTrendError(error instanceof Error ? error.message : '热点源暂时取不到')
    } finally {
      setTrendBusy(false)
    }
  }

  /** 运营复盘 hands over a keyword and platform; without it the first batch is ready on arrival, so the page is never an empty form. */
  useEffect(() => {
    if (handed.current) return
    handed.current = true
    const handoff = takeTopicsHandoff()
    if (!handoff) { setBatch(generateTopics('', 'xiaohongshu', 'checklist', 1, activeInsight)); return }
    setOrigin(handoff)
    setKeyword(handoff.keyword)
    setPlatform(handoff.platform)
    setBatch(generateTopics(handoff.keyword, handoff.platform, 'checklist', 1, activeInsight))
  }, [])

  const keep = (topic: Topic) => {
    setSaved(current => current.some(item => item.title === topic.title)
      ? current
      : [{
        id: topic.id,
        title: topic.title,
        hook: topic.hook,
        angle: topic.angle,
        platform: topic.platform,
        savedAt: Date.now(),
        ...(topic.format ? { format: topic.format } : {}),
        ...(topic.evidence ? { evidence: topic.evidence } : {}),
        ...(topic.evidenceUrl ? { evidenceUrl: topic.evidenceUrl } : {}),
      }, ...current].slice(0, 60))
    flash('已存进选题篮')
  }

  const keptTitles = useMemo(() => new Set(saved.map(item => item.title)), [saved])

  const toPublish = (topic: HandoffTopic) => {
    writePublishHandoff({ source: topicSource(topic), platform: topic.platform, title: topic.title, angle: angleName(topic.angle) })
    navigate('/publish')
  }

  return <main className="topics-page">
    <PageHeader
      kicker="选题 · 本机规则"
      title="智能选题"
      lede="给一个关键词，按平台和角度生成一批可以直接开拍的选题：标题、开场钩子、结构大纲和建议内容形式。"
      sublede="默认在本机按规则生成、不调用模型；接通模型 API 后可参考对标蒸馏或评论证据生成 10 条带依据选题，未接通或失败会自动回落。热点取词只读公开 RSS 标题；支持 YouTube / B 站对标蒸馏、YouTube / B 站 / 小红书首屏 / Reddit 公开评论、B 站 / X / 抖音 / 小红书链接直连采集、外部数据包（insights.json、CSV、Markdown 等）；评论里的提问会自动识别为「评论区未解决问题」，可一键变成回应这些问题的选题。不写稿、不发布。"
      actions={<PageHeaderLink to="/">返回首页</PageHeaderLink>}
    />

    <div className="topics-grid">
      <section className="topics-panel" aria-label="选题条件">
        {origin && <p className="topics-origin">来自运营复盘：{origin.reason ?? `上次做的是「${origin.keyword}」。`}关键词和平台已按复盘填好，可以直接换一批或改条件。</p>}
        <h2>关键词</h2>
        <label className="topics-field">
          <span>这一条讲什么</span>
          <input value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="例如：口播录制、录屏转场、选题方法" spellCheck={false} />
        </label>

        <h2>热点取词</h2>
        <div className="topics-trend">
          <div className="topics-trend__row">
            <select value={trendSourceId} onChange={event => setTrendSourceId(event.target.value)} aria-label="热点源">
              {trendSources.length === 0
                ? <option value="">{trendError ? '热点源清单取不到' : '读取热点源…'}</option>
                : trendSources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
            </select>
            <button type="button" className="topics-btn" disabled={trendBusy || !trendSourceId} onClick={() => void fetchTrend()}>
              <TrendingUp size={13} aria-hidden="true" />{trendBusy ? '取词中…' : '取热点'}
            </button>
          </div>
          {trendMeta && <p className="topics-note">{trendMeta.name}<i aria-hidden="true">·</i>采集于 {new Date(trendMeta.fetchedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}{trendMeta.cached ? ' · 缓存' : ''}</p>}
          {trendError && <p className="topics-trend__error" role="status">{trendError}</p>}
          {trendItems.length > 0
            ? <ul className="topics-trend__list">{trendItems.slice(0, 8).map(item => <li key={item.title}>
              <button type="button" onClick={() => { setKeyword(item.title); flash('已填入关键词') }} title={item.title}>{item.title}</button>
            </li>)}</ul>
            : !trendError && <p className="topics-hint">取来的只是标题，用哪条做选题由你决定；不会自动写稿或发布。</p>}
        </div>

        <h2>平台</h2>
        <div className="topics-chips" role="group" aria-label="发布平台">
          {TOPIC_PLATFORMS.map(item => <button key={item.id} type="button" className="topics-chip" aria-pressed={platform === item.id} onClick={() => setPlatform(item.id)}><BrandIcon id={item.id} size={15} />{item.name}</button>)}
        </div>
        <p className="topics-note">{TOPIC_PLATFORMS.find(item => item.id === platform)?.note}</p>

        <h2>角度</h2>
        <div className="topics-chips" role="group" aria-label="内容角度">
          {TOPIC_ANGLES.map(item => <button key={item.id} type="button" className="topics-chip" aria-pressed={angle === item.id} onClick={() => setAngle(item.id)}>{item.name}</button>)}
        </div>
        <p className="topics-note">{TOPIC_ANGLES.find(item => item.id === angle)?.line}</p>

        <div className="topics-actions">
          <button type="button" className="topics-go" onClick={() => generate(seed + 1)}><Sparkles size={15} aria-hidden="true" />生成一批选题</button>
          <button type="button" className="topics-btn" onClick={() => generate(seed + 1)}><RefreshCw size={14} aria-hidden="true" />换一批</button>
          <button type="button" className="topics-btn topics-btn--ai" disabled={aiBusy} onClick={() => { void generateWithModel() }}>
            <Sparkles size={14} aria-hidden="true" />{aiBusy ? '模型生成中…' : '用模型生成 10 条'}
          </button>
        </div>
        {(modelStatus?.candidates?.length ?? 0) > 1 && (
          <label className="topics-field topics-ai-source">
            <span>模型来源（切换后记住选择）</span>
            <select
              value={modelStatus?.candidates?.some(item => item.connectionId === aiConnectionId) ? aiConnectionId : modelStatus?.candidates?.[0]?.connectionId ?? ''}
              onChange={event => {
                const next = event.target.value
                setAiConnectionId(next)
                saveAiSource(next)
                setAiNote('')
              }}
            >
              {(modelStatus?.candidates ?? []).map(item => (
                <option key={item.connectionId} value={item.connectionId}>{item.name} · {item.model}</option>
              ))}
            </select>
          </label>
        )}
        <p className="topics-model-note" data-ready={modelStatus?.available ? 'true' : undefined}>
          {modelStatus === null
            ? '正在检查模型连接…未配置模型时规则生成照常可用。'
            : modelStatus.available
              ? (() => {
                  const picked = modelStatus.candidates?.find(item => item.connectionId === aiConnectionId)
                  const name = picked?.name ?? modelStatus.name ?? '模型 API'
                  const model = picked?.model ?? modelStatus.model ?? ''
                  return `模型生成已就绪：${name}${model ? ` · ${model}` : ''}；生成 10 条带对标依据选题，失败会回落到规则生成。`
                })()
              : `模型生成暂不可用：${modelStatus.reason ?? '还没有接通模型'}；不配置也能用上面的规则生成。`}
        </p>
        {aiNote && <p className="topics-ai-note" role="status">{aiNote}</p>}
        <p className="topics-hint topics-hint--foot">同一关键词换一批会给不同的标题骨架；满意的那条存进选题篮，点「去写稿」会带着标题、钩子和大纲进入文案发布。</p>

        <div className="topics-advanced">
          <p className="topics-advanced__head"><strong>可选依据</strong><span>补充对标蒸馏或评论证据后，可生成带依据的选题；只用关键词也能直接生成。</span></p>
          <h2>对标依据（频道 / UP 主蒸馏）</h2>
          <div className="topics-insight">
            {!distill && <p className="topics-hint">还没有对标数据：先到 <Link className="topics-inline-link" to="/analytics?view=analysis">运营分析 → 对标频道蒸馏</Link> 跑一次（支持 YouTube 频道与 B 站 UP 主），结果会自动保存在这里，最近 5 次都能在下面切换。</p>}
            {distill && (
              <>
                <div className="topics-insight__row">
                  <span className="topics-tag">{fullInsight?.source ?? '对标频道蒸馏'} · {new Date(distill.savedAt).toLocaleDateString('zh-CN')}</span>
                  <label className="topics-insight__toggle">
                    <input type="checkbox" checked={useInsight} onChange={toggleInsight} />带入选题
                  </label>
                </div>
                {history.length > 1 && (
                  <label className="topics-field topics-insight__switch">
                    <span>切换蒸馏记录（本机保留最近 {history.length} 次）</span>
                    <select value={String(distill.savedAt)} onChange={event => chooseDistill(Number(event.target.value))}>
                      {history.map(item => (
                        <option key={item.savedAt} value={item.savedAt}>
                          {new Date(item.savedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {insightFromDistill(item.result)?.source ?? '蒸馏结果'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                      <p className="topics-hint">勾选后每条选题会附「对标依据」（按当前关键词匹配爆款并附原视频链接，不改标题规则）；取消勾选则按纯规则生成。</p>
                {fullInsight && fullInsight.viral.length > 0 && (
                  <ul className="topics-insight__viral">
                    {fullInsight.viral.slice(0, 5).map(video => (
                      <li key={video.videoId || video.title}>
                        <span>{video.title}</span>
                        <em>{video.channelTitle} · {fmtInsightViews(video.views)} 播放{video.viralMultiple !== null ? ` · ×${video.viralMultiple}` : ''}</em>
                        <div className="topics-insight__viral-actions">
                          {video.url && <a className="topics-inline-link" href={video.url} target="_blank" rel="noopener noreferrer">原视频</a>}
                          <button type="button" className="topics-btn topics-btn--small" onClick={() => generateFromViral(video)}>用这条出同款选题</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {fullInsight && fullInsight.keywords.length > 0 && (
                  <div className="topics-insight__chips">
                    <span className="topics-hint">高频词（点一下填入关键词）</span>
                    {fullInsight.keywords.slice(0, 8).map(item => (
                      <button key={item.word} type="button" className="topics-chip" onClick={() => { setKeyword(item.word); flash(`已填入关键词：${item.word}`) }}>{item.word} ×{item.count}</button>
                    ))}
                  </div>
                )}
                {fullInsight && (fullInsight.titleFormulas ?? []).length > 0 && (
                  <div className="topics-formulas">
                    <span className="topics-hint">标题句式库（拆解用，别逐字照抄）</span>
                    {(fullInsight.titleFormulas ?? []).map(formula => (
                      <p key={formula.label} className="topics-formulas__row">
                        <span className="topics-formulas__label">{formula.label}</span>
                        <span className="topics-formulas__count">{formula.count} 条</span>
                        <span className="topics-formulas__example">{formula.example}</span>
                        <button
                          type="button"
                          className="topics-btn topics-btn--small"
                          onClick={() => { void copyText(titleFromFormula(formula.label, keyword)).then(ok => flash(ok ? `已复制「${formula.label}」起的标题` : '复制失败，请手动选择')) }}
                        >按这个句式起标题</button>
                      </p>
                    ))}
                  </div>
                )}
                {focusVideoId && (
                  <p className="topics-note">当前整批选题引用指定爆款：{fullInsight?.viral.find(video => video.videoId === focusVideoId)?.title ?? focusVideoId}（点「重新生成一批」可恢复轮流引用）</p>
                )}
                <div className="topics-insight__actions">
                  <button type="button" className="topics-btn" onClick={refreshDistill}>刷新对标数据</button>
                  <Link className="topics-ghost" to="/analytics?view=analysis">去重新蒸馏</Link>
                </div>
              </>
            )}
          </div>

          <h2>评论证据 / 导入数据包</h2>
        <div className="topics-insight topics-evidence-panel">
          <div className="topics-evidence__subhead"><MessageSquare size={13} aria-hidden="true" />YouTube 高赞评论（官方 API）</div>
          <label className="topics-field">
            <span>视频链接（1–5 个，每行一个，支持 watch / youtu.be / shorts / 11 位 ID）</span>
            <textarea
              rows={2}
              value={ytVideos}
              onChange={event => setYtVideos(event.target.value)}
              placeholder={'https://www.youtube.com/watch?v=...\nhttps://youtu.be/...'}
              spellCheck={false}
            />
          </label>
          <div className="topics-evidence__grid">
            <label className="topics-field">
              <span>YouTube API Key（只在本机复用，不写进证据包）</span>
              <input
                type="password"
                value={ytKey}
                onChange={event => setYtKey(event.target.value)}
                placeholder="留空则用环境变量 RUOK_YOUTUBE_API_KEY"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="topics-field topics-evidence__limit">
              <span>每视频评论数（5–50）</span>
              <input type="number" min={5} max={50} value={ytLimit} onChange={event => setYtLimit(event.target.value)} />
            </label>
          </div>
          <div className="topics-evidence__actions">
            <button type="button" className="topics-btn topics-btn--ai" disabled={ytBusy} onClick={() => { void fetchYtComments() }}>
              <MessageSquare size={13} aria-hidden="true" />{ytBusy ? '抓取评论中…' : '抓取高赞评论'}
            </button>
            <span className="topics-hint">只读公开一级评论，按点赞排序；最多 5 个视频 × 每视频 50 条，不抓楼中楼，也不会保存或展示 Key。</span>
          </div>

          <div className="topics-evidence__subhead"><MessageSquare size={13} aria-hidden="true" />B 站公开评论（公开接口）</div>
          <label className="topics-field">
            <span>作品链接、BV 号或 av 号（1–5 个，每行一个）</span>
            <textarea
              rows={2}
              value={biliCommentVideos}
              onChange={event => setBiliCommentVideos(event.target.value)}
              placeholder={'https://www.bilibili.com/video/BV...\n或 BV1xxxxxxxxx'}
              spellCheck={false}
            />
          </label>
          <div className="topics-evidence__grid">
            <label className="topics-field topics-evidence__limit">
              <span>每作品评论数（5–50）</span>
              <input type="number" min={5} max={50} value={biliCommentLimit} onChange={event => setBiliCommentLimit(event.target.value)} />
            </label>
          </div>
          <div className="topics-evidence__actions">
            <button type="button" className="topics-btn topics-btn--ai" disabled={biliCommentBusy} onClick={() => { void fetchBiliComments() }}>
              <MessageSquare size={13} aria-hidden="true" />{biliCommentBusy ? '抓取评论中…' : '抓取 B 站评论'}
            </button>
            <span className="topics-hint">只读公开一级评论，按点赞排序；不需要登录或 API Key，不抓楼中楼；评论会自动识别未解决问题。</span>
          </div>

          <div className="topics-evidence__subhead"><MessageSquare size={13} aria-hidden="true" />小红书首屏评论（需先登录小红书）</div>
          <label className="topics-field">
            <span>带 xsec_token 的完整笔记链接（1–5 篇，每行一个）</span>
            <textarea
              rows={2}
              value={xhsCommentNotes}
              onChange={event => setXhsCommentNotes(event.target.value)}
              placeholder={'https://www.xiaohongshu.com/explore/...?xsec_token=...\n先从运营分析「登录小红书」扫码'}
              spellCheck={false}
            />
          </label>
          <div className="topics-evidence__grid">
            <label className="topics-field topics-evidence__limit">
              <span>每篇首屏评论（5–50）</span>
              <input type="number" min={5} max={50} value={xhsCommentLimit} onChange={event => setXhsCommentLimit(event.target.value)} />
            </label>
          </div>
          <div className="topics-evidence__actions">
            <button type="button" className="topics-btn topics-btn--ai" disabled={xhsCommentBusy} onClick={() => { void fetchXhsComments() }}>
              <MessageSquare size={13} aria-hidden="true" />{xhsCommentBusy ? '抓取评论中…' : '抓取小红书评论'}
            </button>
            <span className="topics-hint">复用已登录浏览器会话，只读笔记页首屏已渲染的公开评论，不滚动加载更多、不调签名接口；首屏没评论时会提示；评论会自动识别未解决问题。</span>
          </div>

          <div className="topics-evidence__subhead"><TrendingUp size={13} aria-hidden="true" />多平台链接直连采集（B 站 / X / 抖音 / 小红书）</div>
          <div className="topics-chips" role="group" aria-label="直连采集平台">
            {MULTI_PLATFORM_OPTIONS.map(item => (
              <button
                key={item.value}
                type="button"
                className="topics-chip"
                aria-pressed={multiPlatform === item.value}
                onClick={() => setMultiPlatform(item.value)}
              >
                <BrandIcon id={item.value} size={14} />{item.label}
              </button>
            ))}
          </div>
          <label className="topics-field">
            <span>{MULTI_FIELD[multiPlatform].label}</span>
            <textarea
              rows={2}
              value={multiTargets}
              onChange={event => setMultiTargets(event.target.value)}
              placeholder={MULTI_FIELD[multiPlatform].placeholder}
              spellCheck={false}
            />
          </label>
          {(multiPlatform === 'bilibili' || multiPlatform === 'douyin') && (
            <label className="topics-field">
              <span>{multiPlatform === 'bilibili' ? 'UP 主 UID（可选，顺带采最近作品）' : '主页链接 / sec_uid（可选，顺带采粉丝）'}</span>
              <input
                value={multiUid}
                onChange={event => setMultiUid(event.target.value)}
                placeholder={multiPlatform === 'bilibili' ? '如 123456 或空间链接' : '如 https://www.douyin.com/user/MS4wLjABAAAA...'}
                spellCheck={false}
              />
            </label>
          )}
          <div className="topics-evidence__grid">
            <label className="topics-field">
              <span>最多条数（1–{multiPlatform === 'xiaohongshu' ? 5 : 20}）</span>
              <input type="number" min={1} max={multiPlatform === 'xiaohongshu' ? 5 : 20} value={multiLimit} onChange={event => setMultiLimit(event.target.value)} />
            </label>
          </div>
          <div className="topics-evidence__actions">
            <button type="button" className="topics-btn topics-btn--ai" disabled={multiBusy} onClick={() => { void fetchMulti() }}>
              <TrendingUp size={13} aria-hidden="true" />{multiBusy ? '采集中…' : '直连采集到证据'}
            </button>
            <span className="topics-hint">只读平台公开页/公开接口，不走第三方数据服务；小红书需先在运营分析扫码登录；评论区原文可另用上方 B 站 / 小红书评论、YouTube、Reddit 或数据包导入；TikTok 暂无公开匿名接口。</span>
          </div>

          <div className="topics-evidence__subhead"><MessageSquare size={13} aria-hidden="true" />Reddit 公开热帖 / 评论（公开 JSON）</div>
          <label className="topics-field">
            <span>社区名或帖子链接（1–5 个，每行一个；社区取近一月热帖，帖子抓公开一级评论）</span>
            <textarea
              rows={2}
              value={redditTargets}
              onChange={event => setRedditTargets(event.target.value)}
              placeholder={'r/LocalLLaMA\nhttps://www.reddit.com/r/SomeSub/comments/abc123/...'}
              spellCheck={false}
            />
          </label>
          <div className="topics-evidence__grid">
            <label className="topics-field">
              <span>每社区热帖数（5–25）</span>
              <input type="number" min={5} max={25} value={redditPostLimit} onChange={event => setRedditPostLimit(event.target.value)} />
            </label>
            <label className="topics-field topics-evidence__limit">
              <span>每帖评论（5–50）</span>
              <input type="number" min={5} max={50} value={redditCommentLimit} onChange={event => setRedditCommentLimit(event.target.value)} />
            </label>
          </div>
          <div className="topics-evidence__actions">
            <button type="button" className="topics-btn topics-btn--ai" disabled={redditBusy} onClick={() => { void fetchReddit() }}>
              <MessageSquare size={13} aria-hidden="true" />{redditBusy ? '抓取中…' : '抓取 Reddit 证据'}
            </button>
            <span className="topics-hint">不需要登录或 API Key；只读公开数据，最多 5 个目标；帖子评论会自动识别未解决问题。</span>
          </div>

          <div className="topics-evidence__subhead"><Upload size={13} aria-hidden="true" />导入数据包</div>
          <textarea
            className="topics-evidence__paste"
            rows={3}
            value={importText}
            onChange={event => setImportText(event.target.value)}
            placeholder="粘贴 insights.json / 原始 YouTube 评论 JSON / CSV / Markdown 笔记…"
            spellCheck={false}
            aria-label="导入数据包内容"
          />
          <div className="topics-evidence__actions">
            <input
              ref={importFileRef}
              type="file"
              accept=".json,.csv,.tsv,.md,.txt,application/json,text/csv,text/markdown,text/plain"
              hidden
              onChange={event => { void handleImportFile(event) }}
            />
            <button type="button" className="topics-btn" onClick={() => importFileRef.current?.click()}>
              <Upload size={13} aria-hidden="true" />选择文件
            </button>
            <button type="button" className="topics-btn" disabled={!importText.trim()} onClick={() => importEvidenceText(importText)}>
              <Check size={13} aria-hidden="true" />解析并保存
            </button>
          </div>
          <p className="topics-hint">支持 viral-topic-distill 的 insights.json、YouTube / Reddit 评论 JSON、CSV（标题/评论列）、Markdown 笔记；导入或抓取评论后会自动识别评论区未解决问题；只在本机解析、保存最近 5 份，不上传。</p>
          {evidenceNote && <p className="topics-evidence__note" role="status">{evidenceNote}</p>}

          {evidencePacks.length > 0 && (
            <div className="topics-evidence__saved">
              <div className="topics-insight__row">
                <span className="topics-tag">已保存证据包 {evidencePacks.length} 份 · 只存在本机</span>
                <label className="topics-insight__toggle">
                  <input type="checkbox" checked={useEvidence} onChange={toggleEvidence} />带入选题
                </label>
              </div>
              <ul className="topics-evidence__packs">
                {evidencePacks.map(pack => (
                  <li key={pack.id} data-selected={pack.id === selectedPack?.id || undefined}>
                    <button
                      type="button"
                      className="topics-evidence__pack"
                      aria-pressed={pack.id === selectedPack?.id}
                      onClick={() => chooseEvidencePack(pack.id)}
                    >
                      <strong>{pack.name}</strong>
                      <em>{pack.sourceLabel} · {packStats(pack)} · {fmtPackTime(pack.createdAt)}</em>
                    </button>
                    <button
                      type="button"
                      className="topics-icon"
                      aria-label={`删除证据包：${pack.name}`}
                      title="删除证据包"
                      onClick={() => removePack(pack.id)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              {selectedPack && (
                <div className="topics-evidence__detail">
                  <p className="topics-hint">{selectedPack.summary}</p>
                  {selectedPack.keywords.length > 0 && (
                    <div className="topics-insight__chips">
                      <span className="topics-hint">证据高频词（点一下填入关键词）</span>
                      {selectedPack.keywords.slice(0, 8).map(item => (
                        <button key={item.word} type="button" className="topics-chip" onClick={() => { setKeyword(item.word); flash(`已填入关键词：${item.word}`) }}>{item.word} ×{item.count}</button>
                      ))}
                    </div>
                  )}
                  {selectedPack.voiceGroups.length > 0 && (
                    <ul className="topics-evidence__groups">
                      {selectedPack.voiceGroups.slice(0, 4).map(group => (
                        <li key={group.tag}>
                          <span className="topics-chip topics-chip--static">{group.tag} ×{group.count}</span>
                          <em>{group.quotes[0]}</em>
                        </li>
                      ))}
                    </ul>
                  )}
                  {selectedGaps.length > 0 && (
                    <div className="topics-gaps">
                      <div className="topics-gaps__head">
                        <span className="topics-hint">评论区未解决问题 {selectedGaps.length} 条 · 点一条直接变成选题</span>
                        <button
                          type="button"
                          className="topics-btn topics-btn--small"
                          onClick={() => generateFromGaps(selectedGaps, `已把 ${Math.min(10, selectedGaps.length)} 个未解决问题变成选题`)}
                        >
                          <Sparkles size={12} aria-hidden="true" />一键全部出选题
                        </button>
                      </div>
                      <ul className="topics-gaps__list">
                        {selectedGaps.slice(0, 6).map((gap, index) => (
                          <li key={`${index}-${gap.question}`}>
                            <button
                              type="button"
                              className="topics-gap"
                              title={`用这条评论问题出选题：${gap.question}`}
                              onClick={() => generateFromGaps([gap], '已按这条评论区问题生成选题')}
                            >
                              <span>{gap.question}</span>
                              <em>{gap.likes !== null ? `${fmtInsightViews(gap.likes)} 赞` : '赞数未知'}</em>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {selectedGaps.length > 6 && <p className="topics-hint">还有 {selectedGaps.length - 6} 条未解决问题，点「一键全部出选题」会按点赞顺序一起生成（最多 10 条）。</p>}
                    </div>
                  )}
                  {selectedPack.comments.length > 0 && (
                    <ul className="topics-evidence__comments">
                      {selectedPack.comments.slice(0, 4).map((comment, index) => (
                        <li key={`${index}-${comment.text}`}>
                          <span>{comment.text}</span>
                          <em>{comment.likes !== null ? `${fmtInsightViews(comment.likes)} 赞` : '赞数未知'}{comment.videoTitle ? ` · ${comment.videoTitle}` : ''}</em>
                        </li>
                      ))}
                    </ul>
                  )}
                  {selectedPack.suggestedTopics.length > 0 && (
                    <ul className="topics-evidence__topics">
                      {selectedPack.suggestedTopics.slice(0, 4).map((topic, index) => (
                        <li key={`${index}-${topic.title}`}>
                          <span>{topic.title}</span>
                          {topic.format && <em>建议形式：{topic.format}</em>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {selectedPack.warnings.length > 0 && <p className="topics-trend__error" role="status">{selectedPack.warnings.join('；')}</p>}
                  <div className="topics-insight__actions">
                    <button type="button" className="topics-btn topics-btn--small" onClick={() => chooseEvidencePack(selectedPack.id)}>用这份证据重算这一批</button>
                    <span className="topics-hint">{selectedPack.comments.length ? '规则/模型会优先把高赞评论、未解决问题与需求分组写成选题依据。' : '会按证据里的选题/爆款/原话生成带依据选题。'}</span>
                  </div>
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </section>

      <section className="topics-result" aria-labelledby="topics-result-title">
        <div className="topics-result__head">
          <h2 id="topics-result-title">这一批<span className="topics-result__count">{batch.length} 条</span></h2>
          <span className="topics-tag"><BrandIcon id={platform} size={13} />{platformName(platform)} · {angleName(angle)}</span>
        </div>
        {batch.length === 0
          ? <p className="topics-empty">填一个关键词，再点「生成一批选题」。</p>
          : <ul className="topics-list">{batch.map((topic, index) => <li key={topic.id} className="topics-card">
            <div className="topics-card__top">
              <span className="topics-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="topics-mini">{angleName(topic.angle)}<i aria-hidden="true">·</i>{topic.duration}</span>
            </div>
            <h3>{topic.title}</h3>
            <p className="topics-hook"><Lightbulb size={13} aria-hidden="true" />{topic.hook}</p>
            <HookMeta topic={topic} />
            <HookRace topic={topic} open={raceOpen.includes(topic.id)} onToggle={() => toggleRace(topic.id)} />
            <EngagementDesign topic={topic} onCopy={(text, done) => { void copyText(text).then(ok => flash(ok ? done : '复制失败，请手动选择')) }} />
            {topic.format && <p className="topics-format"><span>建议形式</span>{topic.format}</p>}
            {topic.evidence && (
              <p className="topics-evidence">
                <TrendingUp size={13} aria-hidden="true" />
                <span className="topics-evidence__text">对标依据：{topic.evidence}</span>
                {topic.evidenceUrl && (
                  <a className="topics-evidence__link" href={topic.evidenceUrl} target="_blank" rel="noopener noreferrer">看原视频</a>
                )}
              </p>
            )}
            <ol className="topics-outline">{topic.outline.map((line, lineIndex) => <li key={lineIndex}>{line}</li>)}</ol>
            <div className="topics-card__actions">
              <button type="button" className="topics-btn" onClick={() => { void copyText(topic.title).then(ok => flash(ok ? '已复制标题' : '复制失败，请手动选择')) }}><Copy size={13} aria-hidden="true" />复制标题</button>
              <button type="button" className="topics-btn" onClick={() => { void copyText(topicSource(topic)).then(ok => flash(ok ? '已复制整条脚本' : '复制失败，请手动选择')) }}><Copy size={13} aria-hidden="true" />复制脚本</button>
              <button type="button" className="topics-btn topics-btn--keep" data-kept={keptTitles.has(topic.title) || undefined} onClick={() => keep(topic)}>
                {keptTitles.has(topic.title) ? <Check size={13} aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
                {keptTitles.has(topic.title) ? '已在选题篮' : '存进选题篮'}
              </button>
              <button type="button" className="topics-btn topics-btn--go" onClick={() => toPublish(topic)}><PenLine size={13} aria-hidden="true" />去写稿</button>
            </div>
          </li>)}</ul>}
        {notice && <p className="topics-notice" role="status">{notice}</p>}
      </section>
    </div>

    <section className="topics-basket" aria-labelledby="topics-basket-title">
      <div className="topics-result__head">
        <h2 id="topics-basket-title">选题篮</h2>
        <div className="topics-basket__tools">
          <span className="topics-tag">{saved.length} 条 · 只存在本机</span>
          {saved.length > 0 && <button type="button" className="topics-btn" onClick={() => { setSaved([]); flash('选题篮已清空') }}>清空</button>}
        </div>
      </div>
      {saved.length === 0
        ? <p className="topics-empty">还没有存下的选题。存下来的会一直留在这台机器上。</p>
        : <ul className="topics-basket__list">{saved.map(item => <li key={`${item.id}-${item.savedAt}`}>
          <div>
            <p className="topics-basket__title">{item.title}</p>
            <p className="topics-basket__meta"><BrandIcon id={item.platform} size={13} />{platformName(item.platform)}<i aria-hidden="true">·</i>{angleName(item.angle)}{item.format && <><i aria-hidden="true">·</i>{item.format}</>}<i aria-hidden="true">·</i>{new Date(item.savedAt).toLocaleDateString('zh-CN')}</p>
          </div>
          <div className="topics-basket__actions">
            <button type="button" className="topics-icon topics-icon--go" aria-label={`写稿：${item.title}`} title="带去文案发布" onClick={() => toPublish(item)}><PenLine size={14} aria-hidden="true" /></button>
            <button type="button" className="topics-icon" aria-label={`复制：${item.title}`} title="复制标题" onClick={() => { void copyText(item.title).then(ok => flash(ok ? '已复制标题' : '复制失败')) }}><Copy size={14} aria-hidden="true" /></button>
            <button type="button" className="topics-icon" aria-label={`换壳：${item.title}`} aria-expanded={reissueKey === `${item.id}-${item.savedAt}`} title="旧母题换壳重拍" onClick={() => setReissueKey(current => (current === `${item.id}-${item.savedAt}` ? null : `${item.id}-${item.savedAt}`))}><RefreshCw size={14} aria-hidden="true" /></button>
            <button type="button" className="topics-icon" aria-label={`删除：${item.title}`} title="从选题篮删除" onClick={() => setSaved(current => current.filter(entry => entry.savedAt !== item.savedAt))}><Trash2 size={14} aria-hidden="true" /></button>
          </div>
          {reissueKey === `${item.id}-${item.savedAt}` && (() => {
            const plan = reissuePlan({title: item.title, savedAt: item.savedAt, now: Date.now()})
            return <div className="topics-reissue">
              <p className="topics-reissue__head">旧母题换壳 · 保留「{plan.formula}」句式，只换三处</p>
              <p className="topics-reissue__keep">{plan.keep}</p>
              <ol className="topics-reissue__list">
                {plan.swaps.map(swap => <li key={swap.label}><span className="topics-reissue__tag">{swap.label}</span>{swap.suggestion}</li>)}
              </ol>
              <button type="button" className="topics-btn topics-btn--small" onClick={() => { void copyText(plan.checklist).then(ok => flash(ok ? '已复制换壳清单' : '复制失败，请手动选择')) }}>复制换壳清单</button>
            </div>
          })()}
        </li>)}</ul>}
    </section>
  </main>
}
