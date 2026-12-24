// Added by the RUOK fork on 2026-11-17: 智能选题, local rules only (no network, no model call).
/** The rule engine behind 智能选题: a keyword, a platform and an angle become a batch of shootable topics. */
import type {YouTubeDistillResult} from '../analytics/metrics-client.ts'
import {engagementPlan, type EngagementPlan} from './engagement.ts'
import {HOOK_RACE_SIZE, type HookFormulaId} from './hook-formulas.ts'
import {formulaBank} from './viral-remix.ts'

export type TopicPlatform = 'xiaohongshu' | 'douyin' | 'shipinhao' | 'bilibili'
export type TopicAngle = 'checklist' | 'review' | 'contrarian' | 'pitfall' | 'tutorial' | 'cross-niche' | 'reissue'

/** 从真实采集的对标蒸馏里提炼出的参考依据；可选，不传就像以前一样只按规则生成。 */
export type TopicInsight = {
  /** 摘要来源，例如「YouTube 对标蒸馏 · 1 个频道 15 条作品」 */
  readonly source: string
  readonly channels: readonly string[]
  readonly viral: readonly {
    readonly videoId: string
    readonly url: string
    readonly title: string
    readonly channelTitle: string
    readonly views: number | null
    readonly viralMultiple: number | null
    readonly bucketLabel: string
    readonly durationSec: number | null
  }[]
  readonly keywords: readonly {readonly word: string; readonly count: number}[]
  readonly bestBucket: {readonly label: string; readonly medianViews: number | null; readonly count: number} | null
  /** 高赞评论原话：来自 YouTube 评论采集或导入的数据包。 */
  readonly comments?: readonly {
    readonly text: string
    readonly likes: number | null
    readonly videoTitle?: string
    readonly videoUrl?: string
  }[]
  /** 评论需求分组：例如痛点/疑问/反对意见及代表原话。 */
  readonly voiceGroups?: readonly {
    readonly tag: string
    readonly quotes: readonly string[]
    readonly count: number
  }[]
  /** 评论区里识别出的未解决问题（提问/求助），可直接转成缺口选题。 */
  readonly gaps?: readonly TopicInsightGap[]
  /** 爆款标题的句式库：句式分布与代表标题，用来拆解而非死抄同行。 */
  readonly titleFormulas?: readonly {readonly label: string; readonly count: number; readonly example: string}[]
}

/** 评论区里尚未解决的问题：原话、点赞数与来源视频。 */
export type TopicInsightGap = {
  readonly question: string
  readonly likes: number | null
  readonly videoTitle?: string
  readonly videoUrl?: string
}

export type Topic = {
  readonly id: string
  readonly title: string
  readonly hook: string
  /** 开头赛马：同一条脚本写出的多条不同心法开头，前 3 秒小流量测点击，跑赢的那条再放大。 */
  readonly hookVariants?: readonly HookVariant[]
  readonly outline: readonly string[]
  readonly angle: TopicAngle
  readonly platform: TopicPlatform
  /** How long the finished clip should run. */
  readonly duration: string
  /** 建议的内容形式：图文清单、口播、实测对比、教程演示等。 */
  readonly format?: string
  /** 这条选题引用的对标数据依据；没有参考蒸馏时省略。 */
  readonly evidence?: string
  /** 依据对应的原视频链接（来自对标爆款榜），选题卡上直接可点。 */
  readonly evidenceUrl?: string
  /** 互动设计：讨论缺口与二选一提问，写的时候就给评论区留接口。 */
  readonly engagement?: EngagementPlan
}

/** 赛马用的备选开场：规则生成带心法标签，模型给的只按顺序编号。 */
export type HookVariant = {
  readonly text: string
  readonly formula?: HookFormulaId
}

export const TOPIC_PLATFORMS: readonly { readonly id: TopicPlatform; readonly name: string; readonly note: string }[] = [
  { id: 'xiaohongshu', name: '小红书', note: '标题带数字，正文分点，结尾引导收藏' },
  { id: 'douyin', name: '抖音', note: '三秒给结论，节奏快，一句一个动作' },
  { id: 'shipinhao', name: '视频号', note: '口播为主，先讲判断再说方法' },
  { id: 'bilibili', name: 'B 站', note: '标题写清范围，内容按流程完整拆' },
]

export const TOPIC_ANGLES: readonly { readonly id: TopicAngle; readonly name: string; readonly line: string }[] = [
  { id: 'checklist', name: '干货清单', line: '把方法拆成能照做的几条' },
  { id: 'review', name: '亲测复盘', line: '用自己的过程和结果说话' },
  { id: 'contrarian', name: '反常识观点', line: '先摆常见说法，再给不同判断' },
  { id: 'pitfall', name: '避坑提醒', line: '讲踩过的坑和怎么修' },
  { id: 'tutorial', name: '流程演示', line: '从头到尾演示一遍操作' },
  { id: 'cross-niche', name: '跨界移植', line: '把别的赛道验证过的骨架搬过来' },
  { id: 'reissue', name: '旧母题换壳', line: '把跑过的选题换新案例再讲一次' },
]

const DURATIONS: Readonly<Record<TopicPlatform, string>> = {
  xiaohongshu: '45–60 秒',
  douyin: '30–45 秒',
  shipinhao: '60–90 秒',
  bilibili: '3–5 分钟',
}

/** 各平台建议时长：模型生成的选题也按同一套口径填。 */
export const topicDuration = (platform: TopicPlatform): string => DURATIONS[platform]

const FORMAT_SUGGESTIONS: Readonly<Record<TopicPlatform, Readonly<Record<TopicAngle, string>>>> = {
  xiaohongshu: {
    checklist: '清单图文（可配 45 秒口播）',
    review: '实测笔记图文 + 前后对比图',
    contrarian: '观点图文 + 60 秒口播',
    pitfall: '避坑清单图文',
    tutorial: '步骤教程图文 / 录屏',
    'cross-niche': '双赛道结构对照图文 + 口播',
    reissue: '旧稿重做图文 + 新旧版本对比',
  },
  douyin: {
    checklist: '快节奏口播 + 字幕清单',
    review: '实测对比口播 + 过程截图',
    contrarian: '观点口播 + 反例演示',
    pitfall: '情景演示 + 避坑字幕',
    tutorial: '录屏演示 + 分步字幕',
    'cross-niche': '口播 + 两个赛道画面左右分屏',
    reissue: '重拍口播 + 旧版片段对照',
  },
  shipinhao: {
    checklist: '真人出镜口播 + 要点字幕',
    review: '真人复盘口播 + 数据截图',
    contrarian: '真人观点口播 + 案例对照',
    pitfall: '真人提醒口播 + 情景还原',
    tutorial: '真人演示 + 步骤字幕',
    'cross-niche': '真人讲解 + 跨赛道案例对照',
    reissue: '真人复盘：半年前 vs 现在',
  },
  bilibili: {
    checklist: '中视频清单讲解 + 图示',
    review: '实测复盘 + 屏幕录制',
    contrarian: '观点解析 + 案例对照',
    pitfall: '避坑指南 + 演示片段',
    tutorial: '全流程录屏教程',
    'cross-niche': '跨赛道拆解中视频 + 结构图示',
    reissue: '旧选题重制 + 数据回看',
  },
}

/** 各平台 × 角度的建议内容形式；规则生成与模型缺省兜底共用。 */
export const suggestedTopicFormat = (platform: TopicPlatform, angle: TopicAngle): string =>
  FORMAT_SUGGESTIONS[platform][angle]

const truncateEvidence = (text: string, max = 56) => (text.length > max ? `${text.slice(0, max)}…` : text)

const ANGLE_WORDS: Readonly<Record<TopicAngle, readonly string[]>> = {
  checklist: ['清单', '步骤', '检查表', '方法'],
  review: ['复盘', '实测记录', '真实过程', '经验'],
  contrarian: ['不同看法', '反常识结论', '纠正', '另一种做法'],
  pitfall: ['避坑清单', '踩坑记录', '注意事项', '翻车点'],
  tutorial: ['完整演示', '全流程', '操作步骤', '上手过程'],
  'cross-niche': ['跨赛道框架', '可搬结构', '降维打法', '移植清单'],
  reissue: ['旧题重拍', '换壳方案', '新切口', '复用清单'],
}

const STEPS = ['定方向', '做准备', '执行', '收尾', '复盘', '发布', '对标', '打磨'] as const

/** 开场钩子按角度给不同拦截方式，每条带一个心法标签：零铺垫、数字痛点或好奇缺口。{k}/{n}/{a}/{b} 随选题替换。 */
type HookTemplate = {readonly formula: HookFormulaId; readonly text: string}

const HOOK_PATTERNS: Readonly<Record<TopicAngle, readonly HookTemplate[]>> = {
  checklist: [
    {formula: 'number-pain', text: '先别急着上手「{k}」：这 {n} 个检查项没做，后面很容易返工。'},
    {formula: 'number-pain', text: '如果你也在「{k}」上反复返工，先看这 {n} 条清单，能少走弯路。'},
    {formula: 'curiosity-gap', text: '「{k}」真正拉开差距的不是工具，是这 {n} 个动作的顺序。'},
    {formula: 'zero-fluff', text: '我把「{k}」压成 {n} 条清单：照着做，比收藏十篇教程更有用。'},
    {formula: 'zero-fluff', text: '「{k}」我只留了 {n} 个动作，其余都可以删掉。'},
    {formula: 'curiosity-gap', text: '都说做好「{k}」要先搞定{a}，可你做完多半会发现顺序正好相反。'},
  ],
  review: [
    {formula: 'zero-fluff', text: '我把「{k}」从{a}到{b}重做了一遍，结果和踩过的坑都摊开讲。'},
    {formula: 'curiosity-gap', text: '如果你正准备做「{k}」，先听一句：我重来一次会从{a}开始。'},
    {formula: 'curiosity-gap', text: '「{k}」我做了很久才明白，最贵的不是工具，是{a}上的判断。'},
    {formula: 'number-pain', text: '同一套「{k}」，我改了 {n} 次才跑通；这次把前后对比和原因都放出来。'},
    {formula: 'zero-fluff', text: '「{k}」这次先放数据：{n} 次尝试，只留下一条能复用的做法。'},
    {formula: 'number-pain', text: '做「{k}」最贵的不是设备，是我在{a}上白花的 {n} 天。'},
  ],
  contrarian: [
    {formula: 'curiosity-gap', text: '很多人说「{k}」要先把{a}做好，我的结论刚好相反。'},
    {formula: 'curiosity-gap', text: '先别急着照做：关于「{k}」最常见的说法，可能正让你多走弯路。'},
    {formula: 'curiosity-gap', text: '「{k}」做不好，往往不是不够努力，而是一开始就选错了{a}。'},
    {formula: 'zero-fluff', text: '「{k}」里最容易被高估的一步，恰恰是大多数人最先做的{a}。'},
    {formula: 'number-pain', text: '关于「{k}」，我见过 {n} 种做法，只有一种真能出结果。'},
    {formula: 'zero-fluff', text: '「{k}」我劝你先别学{a}，那条路已经挤满了人。'},
  ],
  pitfall: [
    {formula: 'curiosity-gap', text: '如果你正在做「{k}」，先停下来检查：{a}这一步很多人都会做反。'},
    {formula: 'number-pain', text: '这是我做「{k}」踩过的 {n} 个坑，能帮你省下一遍返工。'},
    {formula: 'curiosity-gap', text: '「{k}」最容易翻车的地方，不是{a}，而是后面这 {n} 个细节。'},
    {formula: 'number-pain', text: '别等发布后才发现：「{k}」在{a}和{b}上的坑，我提前替你踩了。'},
    {formula: 'zero-fluff', text: '「{k}」翻车的真正原因，我在{a}这一步就看到了。'},
    {formula: 'number-pain', text: '「{k}」的 {n} 个坑，最后一个最容易让人白做一整晚。'},
  ],
  tutorial: [
    {formula: 'zero-fluff', text: '不用再找教程了：「{k}」从{a}到{b}，这条完整演示一遍。'},
    {formula: 'number-pain', text: '接下来 30 秒，我把「{k}」从{a}到{b}走一遍，照着做就行，不用再翻别的教程。'},
    {formula: 'zero-fluff', text: '「{k}」全流程演示：先看最终结果，再一步一步拆。'},
    {formula: 'curiosity-gap', text: '如果你想把「{k}」一次做对，先看{a}这一步，后面会省很多返工。'},
    {formula: 'zero-fluff', text: '「{k}」我一条视频演示完，中间不切走去讲原理。'},
    {formula: 'number-pain', text: '「{k}」就 {n} 步，其中一步 90% 的人会漏。'},
  ],
  'cross-niche': [
    {formula: 'zero-fluff', text: '「{k}」不用从零想：这套结构在别的赛道已经跑过 {n} 年。'},
    {formula: 'curiosity-gap', text: '做「{k}」最省力的路，是把{a}那一整套直接搬过来，比你从零琢磨省 {n} 天。'},
    {formula: 'number-pain', text: '同样的「{k}」，跨赛道借结构的人比我这种死磕同行的少走 {n} 步。'},
    {formula: 'curiosity-gap', text: '同行都在抄同行，所以「{k}」越来越像；其实你换个赛道看，结构完全不同。'},
    {formula: 'zero-fluff', text: '「{k}」其实不用自己发明：我把别的赛道验证过的 {n} 步骨架拆下来，换成你的案例讲。'},
    {formula: 'number-pain', text: '「{k}」我拆了 {n} 条爆款，只留四件套：题、钩、构、情。'},
  ],
  reissue: [
    {formula: 'zero-fluff', text: '「{k}」这条我半年前讲过，今天只换 {n} 个新案例再讲一次。'},
    {formula: 'curiosity-gap', text: '如果你觉得「{k}」早就讲烂了，其实是没人换过案例。'},
    {formula: 'number-pain', text: '旧选题重发不是偷懒：同样的「{k}」，换 {n} 个新切口，数据还能再跑一次。'},
    {formula: 'zero-fluff', text: '「{k}」我没做新选题，只把旧的换壳重拍，结果比新写的还好。'},
    {formula: 'curiosity-gap', text: '「{k}」真正该复用的不是文案，是那个被验证过的母题。'},
    {formula: 'number-pain', text: '别急着写新脚本：「{k}」这条旧选题还有 {n} 个切口没讲。'},
  ],
}

/** `{a}` / `{b}` become two different steps, `{k}` the keyword, so two topics of one angle never read the same. */
const OUTLINES: Readonly<Record<TopicAngle, readonly string[]>> = {
  checklist: ['开场：一句话给出{k}的结论，前 3 秒看到结果', '主体：从{a}到{b}，三条并列讲清', '每条后面跟一个可以立刻照做的动作', '结尾：一句总结，给一个收藏的理由'],
  review: ['开场：我做{k}做了什么、做了多久', '过程：从{a}到{b}，三个节点各讲一个决定', '结果：给出数字和前后对比', '结尾：如果重来，我会改哪一步'],
  contrarian: ['开场：先摆出大家关于{k}都信的说法', '转折：我为什么不同意，用{a}和{b}作证据', '给出替代做法和适用条件', '结尾：留一个反例给评论区'],
  pitfall: ['开场：直接说{k}里踩过的坑，不铺垫', '逐个讲：{a}和{b}上的现象 → 原因 → 怎么修', '给一张自查清单', '结尾：请观众对照自己的情况'],
  tutorial: ['开场：先展示{k}的最终效果', '拆步骤：{a} → {b} → 收尾', '每一步给参数或口径', '结尾：常见问题快问快答'],
  'cross-niche': ['开场：先给结论——{k}正在被哪个赛道的做法重做', '拆四件套：题、钩、构、情各拿一个别的赛道的例子', '换血肉：把别人的案例和数据换成{k}的', '结尾：说清哪部分能直接搬、哪部分搬过来会翻车'],
  reissue: ['开场：先说这条是旧选题重拍，并给出这次的新案例', '对比：半年前怎么讲、现在为什么要改', '换壳：新切口、新数据、新形式各换一处', '结尾：提醒新观众值得看，老观众看变化'],
}

/** Small deterministic PRNG so 换一批 gives a different but reproducible batch. */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T,>(items: readonly T[], next: () => number) => items[Math.floor(next() * items.length) % items.length]

const TITLE_PATTERNS: Readonly<Record<TopicPlatform, readonly ((k: string, n: number, word: string, step: string, step2: string, next: () => number) => string)[]>> = {
  xiaohongshu: [
    (k, n, word, _step, _step2, next) => `${k}｜${n}个${word}，第 ${1 + Math.floor(next() * n)} 个我现在还在用`,
    (k, n, word) => `做${k}前先看这篇：${n}条${word}，少返工两个月`,
    (k, n) => `关于${k}，很少有人讲清的 ${n} 件事`,
    (k, n, word, step) => `${k}卡在${step}？这 ${n} 个${word}照着改`,
    (k, _n, word, step, step2) => `${k}的${word}，从${step}到${step2}我重排了一遍`,
    (k, n, word) => `${k}换个赛道照做：${n} 个能直接搬的${word}`,
    (k, n) => `${k}这条旧选题，换 ${n} 个新案例再发一次`,
  ],
  douyin: [
    (k, _n, _word, step) => `${k}别急着${step}，先看这 30 秒`,
    (k, _n, _word, step) => `大部分做${k}的人，都卡在${step}`,
    (k, n, _word, _step, step2) => `${k}最快的一条路，其实只剩 ${n} 步到${step2}`,
    (k, _n, _word, _step, _step2, next) => `${k}做不好，${50 + Math.floor(next() * 4) * 10}% 是因为这一个动作`,
    (k, n) => `${k}，我踩过的 ${n} 个坑都在这了`,
    (k, _n, _word, step) => `${k}别自己摸索，先把${step}这一套搬过来`,
    (k, n) => `${k}我重拍了一遍，只换了 ${n} 个地方`,
  ],
  shipinhao: [
    (k, _n, _word, step) => `${k}这件事，很多人第一步就错了：${step}`,
    (k, _n, word, step) => `做${k}这么久，我才明白${word}要从${step}开始`,
    (k) => `如果你也在做${k}，这条能省下不少弯路`,
    (k, n, word, step) => `${k}的${word}：${n} 个判断标准，先看${step}`,
    (k, n) => `把${k}讲清楚：${n} 个环节，一个不落`,
    (k, n, word) => `${k}不用从零想：${n} 个成熟${word}搬过来就能用`,
    (k, n) => `${k}半年后再讲一次，八成新粉没看过`,
  ],
  bilibili: [
    (k, _n, _word, step, step2) => `【${k}】从${step}到${step2}，完整拆解一遍`,
    (k, n) => `${k}全流程：${n} 个环节，逐个演示`,
    (k, n) => `${k}到底怎么做？${n} 个问题一次讲完`,
    (k, n) => `${k}避坑指南：${n} 个常见错误与修正`,
    (k, _n, word, step) => `【${k}】${word}，从${step}开始重做`,
    (k, n) => `【${k}】跨界移植：从别的赛道搬来 ${n} 个结构`,
    (k, n) => `【${k}】旧选题重制：新案例、新切口、新数据`,
  ],
}

const compactViews = (value: number | null) => (value === null ? '—' : value >= 10000 ? `${(value / 10000).toFixed(1)} 万` : String(value))

/** 把一次 YouTube 对标蒸馏压成选题可引用的依据；没有任何可用数据时返回 null。 */
export function insightFromDistill(result: YouTubeDistillResult): TopicInsight | null {
  const channels = result.channels
  const sampled = channels.reduce((sum, channel) => sum + (channel.sampled || 0), 0)
  const viral = result.viral.slice(0, 10).map(video => ({
    videoId: video.videoId,
    url: video.url,
    title: video.title,
    channelTitle: video.channelTitle,
    views: video.views,
    viralMultiple: video.viralMultiple,
    bucketLabel: video.bucketLabel,
    durationSec: video.durationSec,
  }))
  const keywordTotals = new Map<string, number>()
  for (const channel of channels) {
    for (const item of channel.keywords) keywordTotals.set(item.word, (keywordTotals.get(item.word) ?? 0) + item.count)
  }
  const keywords = [...keywordTotals]
    .map(([word, count]) => ({word, count}))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, 12)
  // 最值得做的时长档位：优先选样本 ≥2 的档位，避免「单条视频」把中位数带偏；都只有 1 条时才退回全部档位
  const sampleBuckets = channels
    .flatMap(channel => channel.buckets)
    .filter(bucket => bucket.count > 0 && bucket.medianViews !== null)
  const robust = sampleBuckets.filter(bucket => bucket.count >= 2)
  const pool = robust.length ? robust : sampleBuckets
  let bestBucket: TopicInsight['bestBucket'] = null
  for (const bucket of pool) {
    if (!bestBucket || (bucket.medianViews ?? -1) > (bestBucket.medianViews ?? -1)) {
      bestBucket = {label: bucket.label, medianViews: bucket.medianViews, count: bucket.count}
    }
  }
  if (!channels.length && !viral.length && !keywords.length) return null
  // 句式库：先用爆款榜标题，不够再用各频道自己的最近作品标题补齐。
  const titles = [
    ...result.viral.map(video => video.title),
    ...channels.flatMap(channel => (channel.topVideos ?? []).map(video => video.title)),
  ].filter(Boolean)
  const titleFormulas = formulaBank(titles, 5)
  const bilibili = result.platform === 'bilibili'
  return {
    source: bilibili
      ? `B 站 UP 主蒸馏 · ${channels.length} 个 UP 主 ${sampled} 条作品`
      : `YouTube 对标蒸馏 · ${channels.length} 个频道 ${sampled} 条作品`,
    channels: channels.map(channel => channel.title),
    viral,
    keywords,
    bestBucket,
    ...(titleFormulas.length ? {titleFormulas} : {}),
  }
}

/** 按当前关键词给爆款榜排序：标题命中关键词/词的排前面，命中的才算匹配，没命中保持原顺序。 */
export function matchViralVideos(insight: TopicInsight, keyword: string, focusVideoId?: string) {
  const focus = focusVideoId ? insight.viral.find(video => video.videoId === focusVideoId) ?? null : null
  if (focus) return [focus, ...insight.viral.filter(video => video.videoId !== focus.videoId)]
  const key = keyword.trim().toLowerCase()
  if (!key || !insight.viral.length) return insight.viral
  const tokens = key.split(/[\s,，、|｜/]+/).map(token => token.trim()).filter(token => token.length >= 2)
  const scored = insight.viral.map((video, index) => {
    const title = video.title.toLowerCase()
    const channel = video.channelTitle.toLowerCase()
    let score = title.includes(key) ? 3 : 0
    for (const token of tokens) {
      if (title.includes(token)) score += 1
      else if (token !== key && channel.includes(token)) score += 0.5
    }
    return {video, score, index}
  })
  const matched = scored.filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).map(item => item.video)
  if (!matched.length) return insight.viral
  return [...matched, ...scored.filter(item => item.score === 0).map(item => item.video)]
}

/**
 * 一条选题的对标依据：优先用「指定爆款」（一键用这条出同款），否则按关键词匹配后轮流引用爆款榜里的真实数据。
 * 返回文字依据与对应原视频链接；没有爆款时也尽量给出档位/高频词依据。
 */
export function pickEvidence(
  insight: TopicInsight | null,
  index: number,
  keyword = '',
  focusVideoId?: string,
): {text: string; url?: string} {
  if (!insight) return {text: ''}
  const focus = focusVideoId ? insight.viral.find(video => video.videoId === focusVideoId) ?? null : null
  const ordered = matchViralVideos(insight, keyword, focusVideoId)
  const video = focus ?? (ordered.length ? ordered[index % ordered.length] : null)
  const parts: string[] = []
  if (video) {
    const multiple = video.viralMultiple !== null ? `，中位数的 ${video.viralMultiple} 倍` : ''
    parts.push(`参考对标爆款《${video.title}》（${video.channelTitle}，${compactViews(video.views)} 播放${multiple}）`)
  }
  if (index === 0 && insight.bestBucket && insight.bestBucket.medianViews !== null) {
    parts.push(`对标${insight.bestBucket.label}档播放中位数 ${compactViews(insight.bestBucket.medianViews)}（${insight.bestBucket.count} 条）`)
  }
  const top = insight.keywords.slice(0, 3)
  if (top.length) parts.push(`对标高频词：${top.map(item => `${item.word}×${item.count}`).join('、')}`)
  const comments = insight.comments?.filter(comment => comment.text.trim()) ?? []
  if (comments.length) {
    const comment = comments[index % comments.length]
    if (comment) {
      const likes = comment.likes !== null ? `（${compactViews(comment.likes)} 赞）` : ''
      parts.push(`高赞评论${likes}：「${truncateEvidence(comment.text)}」`)
    }
  } else {
    const groups = insight.voiceGroups?.filter(group => group.quotes.length) ?? []
    if (groups.length) {
      const group = groups[index % groups.length]
      const quote = group?.quotes[0]
      if (group && quote) parts.push(`评论需求「${group.tag}」：「${truncateEvidence(quote)}」`)
    }
  }
  return {text: parts.join('；'), ...(video ? {url: video.url} : {})}
}

export type GenerateTopicsOptions = {
  /** 指定某一爆款原视频：整批选题都引用它（「用这条出同款选题」）。 */
  readonly focusVideoId?: string
}

export function generateTopics(
  keyword: string,
  platform: TopicPlatform,
  angle: TopicAngle,
  seed: number,
  insight: TopicInsight | null = null,
  options: GenerateTopicsOptions = {},
): Topic[] {
  const key = keyword.trim() || '这个主题'
  const next = random(seed + 17)
  const patterns = TITLE_PATTERNS[platform]
  const words = ANGLE_WORDS[angle]
  const outline = OUTLINES[angle]
  const hooks = HOOK_PATTERNS[angle]
  const used = new Set<string>()
  const usedHooks = new Set<string>()
  const topics: Topic[] = []
  // 有数据依据时一批给 10 条（与模型生成口径一致）；没有依据保持 6 条。
  const batchSize = insight ? 10 : 6
  const renderHook = (pattern: string, count: number, step: string, step2: string) => pattern
    .replaceAll('{k}', key)
    .replaceAll('{n}', String(count))
    .replaceAll('{a}', step)
    .replaceAll('{b}', step2)
  for (let index = 0; topics.length < batchSize && index < 60; index += 1) {
    const count = 3 + Math.floor(next() * 4)
    const step = pick(STEPS, next)
    const step2 = pick(STEPS.filter(item => item !== step), next)
    const pattern = patterns[(seed + index) % patterns.length]
    const title = pattern(key, count, pick(words, next), step, step2, next)
    if (used.has(title)) continue
    const start = Math.floor(next() * hooks.length)
    let hook = ''
    let startIndex = start
    for (let attempt = 0; attempt < hooks.length; attempt += 1) {
      const hookIndex = (start + attempt) % hooks.length
      const candidate = renderHook(hooks[hookIndex].text, count, step, step2)
      if (!usedHooks.has(candidate)) {
        hook = candidate
        startIndex = hookIndex
        break
      }
    }
    // 钩子模板数量有限：都试过一遍时允许复用，保证有依据时仍能凑满 10 条。
    if (!hook) hook = renderHook(hooks[start].text, count, step, step2)
    // 开头赛马：从主钩子往后轮转，给这条选题凑够 5 条不同心法的备选开场。
    const hookVariants: HookVariant[] = []
    for (let offset = 0; offset < hooks.length && hookVariants.length < HOOK_RACE_SIZE; offset += 1) {
      const template = hooks[(startIndex + offset) % hooks.length]
      const text = offset === 0 ? hook : renderHook(template.text, count, step, step2)
      if (hookVariants.some(variant => variant.text === text)) continue
      hookVariants.push({text, formula: template.formula})
    }
    used.add(title)
    usedHooks.add(hook)
    const evidence = insight ? pickEvidence(insight, index, keyword, options.focusVideoId) : {text: ''}
    topics.push({
      id: `${seed}-${index}-${platform}-${angle}`,
      title,
      hook,
      hookVariants,
      outline: outline.map(line => line.replaceAll('{k}', key).replaceAll('{a}', step).replaceAll('{b}', step2)),
      angle,
      platform,
      duration: DURATIONS[platform],
      format: suggestedTopicFormat(platform, angle),
      engagement: engagementPlan({keyword: key, angle, step, step2}),
      ...(evidence.text ? {evidence: evidence.text} : {}),
      ...(evidence.url ? {evidenceUrl: evidence.url} : {}),
    })
  }
  return topics
}
