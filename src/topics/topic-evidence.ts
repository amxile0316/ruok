/**
 * Added by the RUOK fork on 2026-12-20: 智能选题的外部证据包（MVP）。
 *
 * 支撑两条轻量数据来源：
 * 1. 导入 viral-topic-distill 的 insights.json / 原始评论 JSON / CSV / Markdown 笔记；
 * 2. 通过 YouTube Data API 采集的高赞评论证据。
 * 纯函数模块：不访问网络、不读写 localStorage，方便单测，也供页面按需调用。
 * 不依赖 Monid / popost 等第三方数据服务，不复制 viral-topic-distill 代码。
 */
import type {TopicInsight, TopicInsightGap} from './topic-generator.ts'
import {detectUnresolvedQuestions} from './topic-gaps.ts'

export type EvidenceVideo = {
  readonly platform: string
  readonly title: string
  readonly url: string
  readonly channel: string
  readonly views: number | null
  readonly likes: number | null
  readonly comments: number | null
  readonly publishedAt: string
}

export type EvidenceComment = {
  readonly text: string
  readonly likes: number | null
  readonly author?: string
  readonly videoTitle?: string
  readonly videoUrl?: string
  readonly publishedAt?: string
}

export type EvidenceVoiceGroup = {
  readonly tag: string
  readonly quotes: readonly string[]
  readonly count: number
}

export type EvidenceTopicIdea = {
  readonly title: string
  readonly evidence?: string
  readonly format?: string
}

export type EvidenceSource = 'import' | 'youtube-comments' | 'bilibili-comments' | 'xiaohongshu-comments' | 'reddit' | 'platform'

export type EvidencePack = {
  readonly version: 1
  readonly id: string
  readonly name: string
  readonly source: EvidenceSource
  readonly sourceLabel: string
  readonly createdAt: number
  readonly summary: string
  readonly videos: readonly EvidenceVideo[]
  readonly comments: readonly EvidenceComment[]
  readonly voiceGroups: readonly EvidenceVoiceGroup[]
  readonly keywords: readonly {readonly word: string; readonly count: number}[]
  readonly suggestedTopics: readonly EvidenceTopicIdea[]
  readonly warnings: readonly string[]
}

export type YouTubeCommentsResult = {
  generatedAt: string
  limit: number
  videos: Array<{
    videoId: string
    title: string
    url: string
    channelTitle: string
    views: number | null
    likes: number | null
    comments: number | null
    publishedAt: string
  }>
  comments: Array<{
    id: string
    videoId: string
    videoTitle: string
    videoUrl: string
    text: string
    likes: number | null
    author: string
    publishedAt: string
  }>
  warnings: string[]
}

/** B 站公开一级评论采集结果：结构与 YouTube 评论一致，便于共用证据包与未解决问题识别。 */
export type BilibiliCommentsResult = YouTubeCommentsResult

/** 小红书首屏公开评论采集结果：结构同样与 YouTube 评论一致。 */
export type XhsCommentsResult = YouTubeCommentsResult

export type RedditEvidenceResult = {
  generatedAt: string
  targets: Array<{kind: 'subreddit' | 'post'; value: string}>
  posts: Array<{
    id: string
    title: string
    subreddit: string
    author: string
    score: number | null
    comments: number | null
    createdAt: string
    url: string
  }>
  comments: Array<{
    id: string
    postId: string
    postTitle: string
    postUrl: string
    text: string
    score: number | null
    author: string
    createdAt: string
  }>
  warnings: string[]
}

export type MultiPlatformEvidenceResult = {
  generatedAt: string
  platform: 'bilibili' | 'x' | 'douyin' | 'xiaohongshu'
  items: Array<{
    id: string
    platform: string
    title: string
    url: string
    author: string
    views: number | null
    likes: number | null
    comments: number | null
    publishedAt: string
    text?: string
  }>
  warnings: string[]
}

export type EvidenceParseOptions = {
  readonly fileName?: string
  readonly now?: number
  readonly id?: string
}

const MAX_IMPORT_CHARS = 2_000_000
const MAX_VIDEOS = 30
const MAX_COMMENTS = 200
const MAX_VOICE_GROUPS = 12
const MAX_TEXT = 1_200

const EnglishStop = new Set(
  'the a an and or but of to in on for with at by from as is are was were be been being this that these those it its you your yours we our us they them their he she his her him i me my how what why when where who which can could will would should do does did not no yes new get make more most all any about into than then so if just one out up down over after before very really much many some like also'.split(' '),
)

const ChineseStop = new Set(
  '的了是在我你他她它们这那有和与就都也不吗呢吧啊呀着过把被让给到说要会能做很太最更个些第为以之于及而或但如因所其已并等一二三上下里中'.split(''),
)

const ChineseStopWords = new Set([
  '什么', '怎么', '为什么', '可以', '这个', '那个', '一个', '我们', '你们', '他们', '真的', '就是', '不是', '没有',
  '还是', '已经', '感觉', '因为', '所以', '但是', '如果', '然后', '现在', '时候', '知道', '觉得', '这种', '那种',
  '一下', '这么', '那么', '自己', '大家', '其实', '然后', '不会', '不能', '需要', '应该', '可能', '这种', '那种',
])

const numberOrNull = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value))
  if (typeof value === 'string') {
    const cleaned = value.replace(/[,，\s]/g, '').replace(/万$/, '')
    if (!cleaned) return null
    const parsed = Number(cleaned)
    if (Number.isFinite(parsed)) return Math.max(0, Math.round(/万$/.test(value.trim()) ? parsed * 10_000 : parsed))
  }
  return null
}

const textOf = (value: unknown, max = MAX_TEXT) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

function firstText(row: Record<string, unknown>, keys: readonly string[]) {
  for (const key of keys) {
    const value = textOf(row[key])
    if (value) return value
  }
  return ''
}

function firstNumber(row: Record<string, unknown>, keys: readonly string[]) {
  for (const key of keys) {
    if (key in row && row[key] !== null && row[key] !== '') {
      const value = numberOrNull(row[key])
      if (value !== null) return value
    }
  }
  return null
}

/** 从标题、评论和原话里抽高频词：英文按词，中文按二元组，过滤常见停用词。 */
export function extractEvidenceKeywords(texts: readonly string[], limit = 12): {word: string; count: number}[] {
  const counts = new Map<string, number>()
  const add = (word: string) => {
    const token = word.trim()
    if (token.length < 2) return
    counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  for (const raw of texts) {
    const text = (raw ?? '').toLowerCase()
    if (!text.trim()) continue
    for (const match of text.matchAll(/[a-z][a-z0-9'-]{1,}/g)) {
      const word = match[0]
      if (!EnglishStop.has(word)) add(word)
    }
    for (const match of raw.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
      const run = match[0]
      for (let index = 0; index < run.length - 1; index += 1) {
        const left = run[index]
        const right = run[index + 1]
        if (ChineseStop.has(left) || ChineseStop.has(right)) continue
        const bigram = left + right
        if (!ChineseStopWords.has(bigram)) add(bigram)
      }
    }
  }
  return [...counts]
    .map(([word, count]) => ({word, count}))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, limit)
}

function normalizeVideo(raw: unknown, fallbackPlatform = ''): EvidenceVideo | null {
  if (typeof raw === 'string') {
    const title = raw.trim()
    return title ? {platform: fallbackPlatform, title: title.slice(0, 300), url: '', channel: '', views: null, likes: null, comments: null, publishedAt: ''} : null
  }
  const row = asObject(raw)
  if (!row) return null
  const title = firstText(row, ['title', 'name', '标题', '视频标题', 'videoTitle', 'desc'])
  const url = firstText(row, ['url', 'link', 'webUrl', '网页链接', '链接', 'videoUrl'])
  if (!title && !url) return null
  return {
    platform: firstText(row, ['platform', '平台', 'type']) || fallbackPlatform,
    title: (title || url).slice(0, 300),
    url,
    channel: firstText(row, ['channel', 'channelTitle', 'author', 'nickname', '频道', '作者', '账号']).slice(0, 120),
    views: firstNumber(row, ['views', 'playCount', 'play', '播放', '播放量', 'viewCount']),
    likes: firstNumber(row, ['likes', 'likeCount', 'diggCount', '点赞', '点赞数', 'likesCount']),
    comments: firstNumber(row, ['comments', 'commentCount', '评论数']),
    publishedAt: firstText(row, ['publishedAt', 'publishTime', 'createdAt', '发布时间']).slice(0, 40),
  }
}

function normalizeComment(raw: unknown, fallbackVideo?: {title?: string; url?: string}): EvidenceComment | null {
  if (typeof raw === 'string') {
    const text = raw.trim().slice(0, MAX_TEXT)
    return text ? {text, likes: null, ...(fallbackVideo?.title ? {videoTitle: fallbackVideo.title} : {}), ...(fallbackVideo?.url ? {videoUrl: fallbackVideo.url} : {})} : null
  }
  const row = asObject(raw)
  if (!row) return null
  const text = firstText(row, ['text', 'comment', 'content', '评论', '评论内容', '评论正文', 'textOriginal', 'textDisplay', 'body'])
  if (!text) return null
  const videoTitle = firstText(row, ['videoTitle', '视频标题', 'title']) || fallbackVideo?.title || ''
  const videoUrl = firstText(row, ['videoUrl', '视频链接', 'url', 'link']) || fallbackVideo?.url || ''
  const author = firstText(row, ['author', 'authorDisplayName', 'nickname', '作者', '用户名'])
  const publishedAt = firstText(row, ['publishedAt', 'publishTime', 'time', '发布时间'])
  return {
    text: text.slice(0, MAX_TEXT),
    likes: firstNumber(row, ['likes', 'likeCount', 'digg_count', 'diggCount', '评论点赞', '评论点赞数', '点赞', '点赞数', 'upvoteCount']),
    ...(author ? {author: author.slice(0, 80)} : {}),
    ...(videoTitle ? {videoTitle: videoTitle.slice(0, 200)} : {}),
    ...(videoUrl ? {videoUrl} : {}),
    ...(publishedAt ? {publishedAt: publishedAt.slice(0, 40)} : {}),
  }
}

function normalizeVoiceGroups(raw: unknown): EvidenceVoiceGroup[] {
  const groups: EvidenceVoiceGroup[] = []
  const seen = new Set<string>()
  const push = (tag: string, quote: string) => {
    const cleanTag = tag.trim().slice(0, 80)
    const cleanQuote = quote.trim().slice(0, MAX_TEXT)
    if (!cleanQuote) return
    let group = groups.find(item => item.tag === cleanTag)
    if (!group) {
      if (groups.length >= MAX_VOICE_GROUPS) return
      group = {tag: cleanTag || '评论原声', quotes: [], count: 0}
      groups.push(group)
    }
    if (group.quotes.length >= 20) return
    const key = `${cleanTag}|${cleanQuote}`
    if (seen.has(key)) return
    seen.add(key)
    ;(group.quotes as string[]).push(cleanQuote)
    ;(group as {count: number}).count += 1
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') { push('评论原声', item); continue }
      const row = asObject(item)
      if (!row) continue
      const tag = firstText(row, ['tag', 'label', 'name', '标签', '分类']) || '评论原声'
      const quote = firstText(row, ['quote', 'text', '原话', 'comment'])
      if (quote) push(tag, quote)
      const quotes = row.quotes
      if (Array.isArray(quotes)) {
        for (const entry of quotes) {
          const text = typeof entry === 'string' ? entry : firstText(asObject(entry) ?? {}, ['quote', 'text'])
          if (text) push(tag, text)
        }
      }
    }
  } else {
    const obj = asObject(raw)
    if (obj) {
      for (const [tag, value] of Object.entries(obj)) {
        if (Array.isArray(value)) for (const quote of value) push(tag, typeof quote === 'string' ? quote : textOf(asObject(quote)?.quote ?? asObject(quote)?.text))
        else if (typeof value === 'string') push(tag, value)
      }
    }
  }
  return groups
}

function normalizeSuggestedTopics(raw: unknown): EvidenceTopicIdea[] {
  if (!Array.isArray(raw)) return []
  const topics: EvidenceTopicIdea[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      const title = item.trim()
      if (title) topics.push({title: title.slice(0, 160)})
      continue
    }
    const row = asObject(item)
    if (!row) continue
    const title = firstText(row, ['title', 'h', '标题', 'name'])
    if (!title) continue
    const evidence = firstText(row, ['evidence', 'p', '依据', 'reason', 'evidence_text'])
    const format = firstText(row, ['format', 'content_type', 'contentType', '形式', '建议形式'])
    topics.push({
      title: title.slice(0, 160),
      ...(evidence ? {evidence: evidence.slice(0, 400)} : {}),
      ...(format ? {format: format.slice(0, 80)} : {}),
    })
    if (topics.length >= 20) break
  }
  return topics
}

function normalizeKeywords(raw: unknown): {word: string; count: number}[] {
  const list = Array.isArray(raw) ? raw : []
  const map = new Map<string, number>()
  for (const item of list) {
    if (typeof item === 'string') {
      const word = item.trim()
      if (word) map.set(word, (map.get(word) ?? 0) + 1)
    } else {
      const row = asObject(item)
      if (!row) continue
      const word = firstText(row, ['word', 'keyword', '词', 'name'])
      const count = firstNumber(row, ['count', 'freq', '频次']) ?? 1
      if (word) map.set(word, (map.get(word) ?? 0) + count)
    }
  }
  return [...map].map(([word, count]) => ({word, count})).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, 12)
}

function cleanLists(videos: EvidenceVideo[], comments: EvidenceComment[], voiceGroups: EvidenceVoiceGroup[]) {
  return {
    videos: videos.slice(0, MAX_VIDEOS),
    comments: comments.slice(0, MAX_COMMENTS).sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1)),
    voiceGroups: voiceGroups.slice(0, MAX_VOICE_GROUPS),
  }
}

function buildPack(input: {
  name: string
  source: EvidenceSource
  sourceLabel: string
  summary?: string
  videos: EvidenceVideo[]
  comments: EvidenceComment[]
  voiceGroups: EvidenceVoiceGroup[]
  keywords?: {word: string; count: number}[]
  suggestedTopics?: EvidenceTopicIdea[]
  warnings?: string[]
}, options: EvidenceParseOptions): EvidencePack {
  const cleaned = cleanLists(input.videos, input.comments, input.voiceGroups)
  const allTexts = [
    ...cleaned.videos.map(video => video.title),
    ...cleaned.comments.map(comment => comment.text),
    ...cleaned.voiceGroups.flatMap(group => [...group.quotes]),
    ...(input.suggestedTopics ?? []).map(topic => topic.title),
  ]
  const keywords = input.keywords?.length ? input.keywords.slice(0, 12) : extractEvidenceKeywords(allTexts)
  const now = options.now ?? Date.now()
  const name = input.name.trim().slice(0, 120) || '导入数据包'
  const summary = input.summary?.trim()
    || `共 ${cleaned.videos.length} 条爆款样本、${cleaned.comments.length} 条评论、${cleaned.voiceGroups.length} 组评论需求${(input.suggestedTopics ?? []).length ? `、${(input.suggestedTopics ?? []).length} 条原有选题` : ''}`
  return {
    version: 1,
    id: options.id ?? `pack-${now}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    source: input.source,
    sourceLabel: input.sourceLabel,
    createdAt: now,
    summary: summary.slice(0, 600),
    ...cleaned,
    keywords,
    suggestedTopics: (input.suggestedTopics ?? []).slice(0, 20),
    warnings: (input.warnings ?? []).map(item => item.slice(0, 400)).slice(0, 10),
  }
}

function packFromRows(
  rows: Record<string, unknown>[],
  name: string,
  options: EvidenceParseOptions,
  fallbackVideo?: {title: string; url: string},
): EvidencePack | null {
  const videos: EvidenceVideo[] = []
  const comments: EvidenceComment[] = []
  const suggestedTopics: EvidenceTopicIdea[] = []
  const groups = new Map<string, EvidenceVoiceGroup>()
  for (const row of rows) {
    const type = (firstText(row, ['type', '类型', 'recordType', 'kind']) || '').toLowerCase()
    const ownTitle = firstText(row, ['title', '标题'])
    const columnVideoTitle = firstText(row, ['videoTitle', '视频标题'])
    const directUrl = firstText(row, ['url', 'link', '链接'])
    const columnVideoUrl = firstText(row, ['videoUrl', '视频链接'])
    const title = ownTitle || columnVideoTitle
    const url = directUrl || columnVideoUrl
    const text = firstText(row, ['text', 'comment', 'content', '评论', '评论内容', '评论正文'])
    if (/topic|选题/.test(type) && title) {
      const evidence = firstText(row, ['evidence', '依据', 'reason'])
      suggestedTopics.push({title: title.slice(0, 160), ...(evidence ? {evidence: evidence.slice(0, 400)} : {})})
      continue
    }
    const explicitComment = /comment|评论/.test(type)
    const explicitVideo = /video|爆款|视频/.test(type)
    const commentOnlyRow = explicitComment || (Boolean(text) && !explicitVideo && !ownTitle && !directUrl)
    if (commentOnlyRow) {
      if (text) {
        const comment = normalizeComment(row, title || url ? {title, url} : fallbackVideo)
        if (comment) comments.push(comment)
      }
      continue
    }
    if (explicitVideo || ownTitle || directUrl || (url && !text)) {
      const video = normalizeVideo({...row, ...(title ? {title} : {}), ...(url ? {url} : {})}, '')
      if (video) videos.push(video)
    }
    if (text) {
      // 混合表（一行同时含视频列与评论列）或显式评论行：把评论也收入证据
      if (!explicitVideo || explicitComment) {
        const comment = normalizeComment(row, title || url ? {title, url} : fallbackVideo)
        if (comment) comments.push(comment)
      }
      const tag = firstText(row, ['tag', '标签', '需求', 'group'])
      if (tag) {
        const existing = groups.get(tag) ?? {tag, quotes: [], count: 0}
        ;(existing.quotes as string[]).push(text.slice(0, MAX_TEXT))
        ;(existing as {count: number}).count = existing.quotes.length
        groups.set(tag, existing)
      }
    }
  }
  if (fallbackVideo && comments.length && !videos.length) {
    videos.push({platform: 'youtube', title: fallbackVideo.title, url: fallbackVideo.url, channel: '', views: null, likes: null, comments: null, publishedAt: ''})
  }
  if (!videos.length && !comments.length && !suggestedTopics.length && !groups.size) return null
  return buildPack({
    name,
    source: 'import',
    sourceLabel: '导入 · 表格/JSON 列表',
    videos,
    comments,
    voiceGroups: [...groups.values()],
    suggestedTopics,
  }, options)
}

function packFromJsonValue(value: unknown, options: EvidenceParseOptions): EvidencePack | null {
  const fileName = options.fileName ?? ''
  if (Array.isArray(value)) {
    const rows = value.map(asObject).filter((row): row is Record<string, unknown> => row !== null)
    if (rows.length) return packFromRows(rows, fileName.replace(/\.[^.]+$/, '') || '导入数据包', options)
    const stringComments = value.filter((item): item is string => typeof item === 'string')
    if (stringComments.length) {
      return buildPack({name: '导入评论', source: 'import', sourceLabel: '导入 · 评论列表', videos: [], comments: stringComments.map(text => ({text: text.slice(0, MAX_TEXT), likes: null})), voiceGroups: []}, options)
    }
    return null
  }
  const obj = asObject(value)
  if (!obj) return null

  // YouTube Data API commentThreads 原始响应（cmt-<videoId>.json 常见）
  if (Array.isArray(obj.items) && obj.items.some(item => asObject(asObject(item)?.snippet)?.topLevelComment)) {
    const fallbackVideoId = /(?:cmt[-_]?)?([A-Za-z0-9_-]{11})(?:\.json)?$/i.exec(fileName)?.[1] ?? ''
    const comments: EvidenceComment[] = []
    let videoId = fallbackVideoId
    for (const item of obj.items) {
      const snippet = asObject(asObject(item)?.snippet)
      const top = asObject(snippet?.topLevelComment)
      const inner = asObject(top?.snippet)
      if (!inner) continue
      const itemVideoId = firstText(snippet ?? {}, ['videoId']) || fallbackVideoId
      if (itemVideoId) videoId = itemVideoId
      const text = firstText(inner, ['textOriginal', 'textDisplay', 'text']) || textOf(inner.textDisplay)
      if (!text) continue
      comments.push({
        text: text.slice(0, MAX_TEXT),
        likes: firstNumber(inner, ['likeCount']),
        ...(firstText(inner, ['authorDisplayName']) ? {author: firstText(inner, ['authorDisplayName']).slice(0, 80)} : {}),
        ...(firstText(inner, ['publishedAt']) ? {publishedAt: firstText(inner, ['publishedAt']).slice(0, 40)} : {}),
        ...(videoId ? {videoTitle: `YouTube 视频 ${videoId}`, videoUrl: `https://www.youtube.com/watch?v=${videoId}`} : {}),
      })
    }
    if (!comments.length) return null
    const videos: EvidenceVideo[] = videoId
      ? [{platform: 'youtube', title: `YouTube 视频 ${videoId}`, url: `https://www.youtube.com/watch?v=${videoId}`, channel: '', views: null, likes: null, comments: null, publishedAt: ''}]
      : []
    return buildPack({name: fileName.replace(/\.[^.]+$/, '') || 'YouTube 评论原始数据', source: 'import', sourceLabel: '导入 · YouTube 评论原始 JSON', videos, comments, voiceGroups: []}, options)
  }

  // viral-topic-distill insights.json，或同结构 JSON
  const isInsightsShape = Boolean(obj.voice || obj.track || obj.headline || obj.findings || obj.channel || Array.isArray(obj.topics))
  if (isInsightsShape) {
    const voice = asObject(obj.voice)
    const channel = asObject(obj.channel)
    const voiceGroups = normalizeVoiceGroups(voice?.groups ?? obj.voiceGroups)
    const suggestedTopics = normalizeSuggestedTopics(obj.topics)
    const videos: EvidenceVideo[] = []
    for (const listKey of ['viral', 'videos', 'samples'] as const) {
      if (Array.isArray(obj[listKey])) {
        for (const item of obj[listKey] as unknown[]) {
          const video = normalizeVideo(item)
          if (video) videos.push(video)
        }
      }
    }
    const commentsRaw = Array.isArray(obj.comments) ? obj.comments : []
    const comments = commentsRaw.map(item => normalizeComment(item)).filter((item): item is EvidenceComment => item !== null)
    const keywordsRaw = Array.isArray(channel?.keywords) ? channel!.keywords as unknown[] : Array.isArray(obj.keywords) ? obj.keywords as unknown[] : []
    const keywords = normalizeKeywords(keywordsRaw)
    const findingsRaw = Array.isArray(obj.findings)
      ? obj.findings
      : Array.isArray(asObject(obj.findings)?.items)
        ? (asObject(obj.findings)!.items as unknown[])
        : []
    const findings = findingsRaw.map(item => {
      if (typeof item === 'string') return item
      const row = asObject(item) ?? {}
      const heading = firstText(row, ['h', 'title', 'label', '结论'])
      const detail = firstText(row, ['p', 'text', '依据'])
      return heading && detail ? `${heading} ${detail}` : heading || detail
    }).filter(Boolean)
    const trackNotesRaw = obj.trackNotes ?? obj.notes
    const trackNotes = typeof trackNotesRaw === 'string'
      ? trackNotesRaw
      : Object.values(asObject(trackNotesRaw) ?? {}).filter((item): item is string => typeof item === 'string' && item.trim().length > 0).join('；')
    const summaryParts = [
      firstText(obj, ['headline', 'track', 'summary']),
      ...findings.slice(0, 3),
      trackNotes,
    ].filter(Boolean)
    const name = firstText(obj, ['track', 'headline', 'name']) || firstText(channel ?? {}, ['name', 'handle', 'title']) || fileName.replace(/\.[^.]+$/, '') || '导入数据包'
    if (!voiceGroups.length && !suggestedTopics.length && !videos.length && !comments.length) return null
    return buildPack({
      name,
      source: 'import',
      sourceLabel: '导入 · viral-topic-distill',
      summary: summaryParts.join('；'),
      videos,
      comments,
      voiceGroups,
      keywords,
      suggestedTopics,
    }, options)
  }

  // 通用证据包 JSON：{ videos, comments, voiceGroups, suggestedTopics, ... }
  const videos = (Array.isArray(obj.videos) ? obj.videos : Array.isArray(obj.viral) ? obj.viral : [])
    .map(item => normalizeVideo(item)).filter((item): item is EvidenceVideo => item !== null)
  const comments = (Array.isArray(obj.comments) ? obj.comments : [])
    .map(item => normalizeComment(item)).filter((item): item is EvidenceComment => item !== null)
  const voiceGroups = normalizeVoiceGroups(obj.voiceGroups ?? (asObject(obj.voice)?.groups) ?? obj.voice)
  const suggestedTopics = normalizeSuggestedTopics(obj.suggestedTopics ?? obj.topics ?? obj.ideas)
  const keywords = normalizeKeywords(obj.keywords)
  if (!videos.length && !comments.length && !voiceGroups.length && !suggestedTopics.length) {
    // 兼容 viral-topic-distill 的 cmt-<videoId>.json（外层可能包了一层 output/data）
    const nestedRows = findRowList(obj)
    if (nestedRows) {
      const cmtId = /(?:^|[\\/])cmt[-_]?([A-Za-z0-9_-]{11})(?:\.json)?$/i.exec(fileName)?.[1]
      const fallbackVideo = cmtId ? {title: `YouTube 视频 ${cmtId}`, url: `https://www.youtube.com/watch?v=${cmtId}`} : undefined
      return packFromRows(nestedRows, fileName.replace(/\.[^.]+$/, '') || '导入数据包', options, fallbackVideo)
    }
    return null
  }
  const summary = firstText(obj, ['summary', 'headline', 'description', 'notes'])
  const name = firstText(obj, ['name', 'title', 'track']) || fileName.replace(/\.[^.]+$/, '') || '导入数据包'
  return buildPack({
    name,
    source: 'import',
    sourceLabel: '导入 · 证据 JSON',
    summary,
    videos,
    comments,
    voiceGroups,
    keywords,
    suggestedTopics,
  }, options)
}

/** 在未知 JSON 外层包装里找第一组像评论或视频的字典列表（如 Monid 的 output/data 包装）。 */
function findRowList(value: unknown, depth = 0): Record<string, unknown>[] | null {
  if (depth > 4) return null
  if (Array.isArray(value)) {
    const rows = value.map(asObject).filter((row): row is Record<string, unknown> => row !== null)
    const useful = rows.some(row => ['text', 'comment', 'content', '评论', '评论内容'].some(key => typeof row[key] === 'string' && row[key]))
      || rows.some(row => typeof row.title === 'string' && (typeof row.url === 'string' || typeof row.views === 'number' || typeof row.views === 'string'))
    return useful ? rows : null
  }
  const obj = asObject(value)
  if (!obj) return null
  for (const child of Object.values(obj)) {
    const found = findRowList(child, depth + 1)
    if (found) return found
  }
  return null
}

function parseDelimited(text: string): string[][] {
  const delimiter = text.split(/\r?\n/, 1)[0]?.includes('\t') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index += 1 } else quoted = false
      } else cell += char
      continue
    }
    if (char === '"' && !cell) { quoted = true; continue }
    if (char === delimiter) { row.push(cell); cell = ''; continue }
    if (char === '\n') {
      row.push(cell); cell = ''
      if (row.some(item => item.trim())) rows.push(row)
      row = []
      continue
    }
    if (char !== '\r') cell += char
  }
  row.push(cell)
  if (row.some(item => item.trim())) rows.push(row)
  return rows.slice(0, 2001)
}

function packFromCsvText(text: string, options: EvidenceParseOptions): EvidencePack | null {
  const rows = parseDelimited(text.replace(/^\uFEFF/, ''))
  if (rows.length < 2) return null
  const headers = rows[0]!.map(item => item.trim().toLowerCase().replace(/[\s_-]+/g, ''))
  const objects = rows.slice(1).map(cells => {
    const row: Record<string, string> = {}
    headers.forEach((header, index) => { if (header) row[header] = (cells[index] ?? '').trim() })
    return row
  }).filter(row => Object.values(row).some(Boolean))
  if (!objects.length) return null
  return packFromRows(objects, options.fileName?.replace(/\.[^.]+$/, '') || '导入表格', options)
}

const stripMarkdown = (text: string) => text
  .replace(/^\s*(?:[-*+]|\d+[.)、])\s+/, '')
  .replace(/\*\*|__|`|~~/g, '')
  .replace(/^["'「『]|["'」』]$/g, '')
  .trim()

function packFromMarkdown(text: string, options: EvidenceParseOptions): EvidencePack | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let section: 'none' | 'topics' | 'comments' | 'videos' = 'none'
  let subTag = '评论原声'
  const videos: EvidenceVideo[] = []
  const comments: EvidenceComment[] = []
  const topics: EvidenceTopicIdea[] = []
  const groups = new Map<string, EvidenceVoiceGroup>()
  const pushGroup = (tag: string, quote: string) => {
    let group = groups.get(tag)
    if (!group) {
      if (groups.size >= MAX_VOICE_GROUPS) return
      group = {tag, quotes: [], count: 0}
      groups.set(tag, group)
    }
    if (group.quotes.length < 20) {
      ;(group.quotes as string[]).push(quote.slice(0, MAX_TEXT))
      ;(group as {count: number}).count = group.quotes.length
    }
  }
  let title = ''
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1]!.length
      const headingText = stripMarkdown(heading[2]!)
      if (level === 1 && !title) title = headingText
      if (/评论|需求|痛点|观众|voice|原声/i.test(headingText)) {
        section = 'comments'
        subTag = headingText
        if (!groups.has(subTag)) groups.set(subTag, {tag: subTag, quotes: [], count: 0})
      } else if (/选题|话题|title\s*ideas?|topics?/i.test(headingText) && !/评论/.test(headingText)) {
        section = 'topics'
      } else if (/爆款|视频|对标|样本|viral/i.test(headingText)) {
        section = 'videos'
      } else if (level >= 2 && section === 'comments') {
        subTag = headingText
        if (!groups.has(subTag)) groups.set(subTag, {tag: subTag, quotes: [], count: 0})
      }
      continue
    }
    const listMatch = /^(?:[-*+]|\d+[.)、])\s+(.+)$/.exec(line)
    if (section === 'topics' && listMatch) {
      let body = listMatch[1]!.trim()
      let format = ''
      const formatMatch = /[（(]\s*(?:形式|内容形式|format)\s*[:：]?\s*([^）)]+)[）)]/i.exec(body)
      if (formatMatch) {
        format = formatMatch[1]!.trim()
        body = body.replace(formatMatch[0], '').trim()
      }
      let evidence = ''
      const sep = /\s+(?:\||—|--|－)\s+/.exec(body)
      if (sep && sep.index > 0) {
        evidence = stripMarkdown(body.slice(sep.index + sep[0].length))
        body = body.slice(0, sep.index)
      }
      const topicTitle = stripMarkdown(body)
      if (topicTitle) topics.push({title: topicTitle.slice(0, 160), ...(evidence ? {evidence: evidence.slice(0, 400)} : {}), ...(format ? {format: format.slice(0, 80)} : {})})
      continue
    }
    if (section === 'comments') {
      let body = listMatch ? listMatch[1]! : line.startsWith('>') ? line.replace(/^>\s?/, '') : ''
      if (!body) continue
      let likes: number | null = null
      const likeMatch = /[（(]?\s*(?:赞|点赞|👍|likes?)\s*[:：]?\s*(\d[\d,]*)\s*[）)]?/i.exec(body)
      if (likeMatch) likes = numberOrNull(likeMatch[1]!)
      const cleaned = stripMarkdown(body.replace(likeMatch?.[0] ?? '', '').replace(/^(?:评论|需求|痛点|原声)\s*[:：]\s*/, ''))
      if (!cleaned) continue
      comments.push({text: cleaned.slice(0, MAX_TEXT), likes})
      if (subTag) pushGroup(subTag, cleaned)
      continue
    }
    if (section === 'videos') {
      const link = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/.exec(line)
      const urlOnly = /https?:\/\/\S+/.exec(line)?.[0] ?? ''
      const url = link?.[2] ?? urlOnly
      const body = link?.[1] ?? stripMarkdown(line)
      const titleText = stripMarkdown(body.replace(urlOnly, '').replace(/[（(][^）)]*[）)]/g, ' '))
      if (!titleText || !listMatch && !link && !urlOnly) continue
      const views = /(?:播放|播放量|views?)\s*[:：]?\s*([\d.,]+\s*万?)/i.exec(line)?.[1]
      const likes = /(?:点赞|赞|likes?)\s*[:：]?\s*([\d.,]+\s*万?)/i.exec(line)?.[1]
      const video = normalizeVideo({title: titleText, url, views: views ?? null, likes: likes ?? null})
      if (video) videos.push(video)
    }
  }
  if (!videos.length && !comments.length && !topics.length) return null
  const name = title || options.fileName?.replace(/\.[^.]+$/, '') || '导入数据包'
  return buildPack({
    name,
    source: 'import',
    sourceLabel: '导入 · Markdown',
    videos,
    comments,
    voiceGroups: [...groups.values()].filter(group => group.quotes.length > 0),
    suggestedTopics: topics,
  }, options)
}

/** 解析导入的数据包文本：自动识别 JSON / CSV / Markdown；无法识别时抛中文错误。 */
export function parseEvidencePack(input: string, options: EvidenceParseOptions = {}): EvidencePack {
  const text = (input ?? '').replace(/^\uFEFF/, '').trim()
  if (!text) throw Error('请选择数据包文件，或把 insights.json / CSV / Markdown 内容粘贴进来')
  if (text.length > MAX_IMPORT_CHARS) throw Error('数据包超过 2MB：请只导出需要的评论/爆款，或拆成多份导入')
  const fileName = options.fileName ?? ''
  const lowerName = fileName.toLowerCase()
  const looksJson = lowerName.endsWith('.json') || text.startsWith('{') || text.startsWith('[')
  let pack: EvidencePack | null = null
  if (looksJson) {
    let parsed: unknown
    try { parsed = JSON.parse(text) }
    catch { throw Error('JSON 解析失败：请确认导入的是完整的 insights.json 或原始数据 JSON') }
    pack = packFromJsonValue(parsed, options)
    if (!pack) throw Error('JSON 里没有识别到爆款、评论、评论需求分组或原有选题数据')
  } else if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || (text.includes('\n') && /^[^\n]*[,	][^\n]*$/m.test(text.split(/\r?\n/, 1)[0] ?? ''))) {
    pack = packFromCsvText(text, options)
    if (!pack) throw Error('CSV 里没有识别到可导入的数据：至少需要 title 或 text/comment 列')
  } else {
    pack = packFromMarkdown(text, options)
    if (!pack) throw Error('Markdown 里没有识别到选题/评论/爆款段落：请在标题中写明「选题」「评论」「爆款」等关键词')
  }
  if (!pack.videos.length && !pack.comments.length && !pack.voiceGroups.length && !pack.suggestedTopics.length) {
    throw Error('数据包是空的：没有可用的爆款样本、评论或选题')
  }
  return pack
}

/** 把 YouTube 评论采集结果转成统一证据包。 */
export function packFromYouTubeComments(result: YouTubeCommentsResult, options: EvidenceParseOptions = {}): EvidencePack {
  const videos: EvidenceVideo[] = result.videos.slice(0, MAX_VIDEOS).map(video => ({
    platform: 'youtube',
    title: video.title,
    url: video.url,
    channel: video.channelTitle,
    views: video.views,
    likes: video.likes,
    comments: video.comments,
    publishedAt: video.publishedAt,
  }))
  const comments: EvidenceComment[] = result.comments.slice(0, MAX_COMMENTS).map(comment => ({
    text: comment.text.slice(0, MAX_TEXT),
    likes: comment.likes,
    ...(comment.author ? {author: comment.author.slice(0, 80)} : {}),
    ...(comment.videoTitle ? {videoTitle: comment.videoTitle.slice(0, 200)} : {}),
    ...(comment.videoUrl ? {videoUrl: comment.videoUrl} : {}),
    ...(comment.publishedAt ? {publishedAt: comment.publishedAt.slice(0, 40)} : {}),
  }))
  return buildPack({
    name: options.fileName ?? `YouTube 评论 · ${videos.length} 个视频`,
    source: 'youtube-comments',
    sourceLabel: 'YouTube 高赞评论',
    summary: `来自 ${videos.length} 个 YouTube 视频的 ${comments.length} 条高赞评论`,
    videos,
    comments,
    voiceGroups: [],
    warnings: result.warnings,
  }, options)
}

/** 把 B 站公开评论采集结果转成统一证据包（评论进入未解决问题识别）。 */
export function packFromBilibiliComments(result: BilibiliCommentsResult, options: EvidenceParseOptions = {}): EvidencePack {
  const videos: EvidenceVideo[] = result.videos.slice(0, MAX_VIDEOS).map(video => ({
    platform: 'bilibili',
    title: video.title,
    url: video.url,
    channel: video.channelTitle,
    views: video.views,
    likes: video.likes,
    comments: video.comments,
    publishedAt: video.publishedAt,
  }))
  const comments: EvidenceComment[] = result.comments.slice(0, MAX_COMMENTS).map(comment => ({
    text: comment.text.slice(0, MAX_TEXT),
    likes: comment.likes,
    ...(comment.author ? {author: comment.author.slice(0, 80)} : {}),
    ...(comment.videoTitle ? {videoTitle: comment.videoTitle.slice(0, 200)} : {}),
    ...(comment.videoUrl ? {videoUrl: comment.videoUrl} : {}),
    ...(comment.publishedAt ? {publishedAt: comment.publishedAt.slice(0, 40)} : {}),
  }))
  return buildPack({
    name: options.fileName ?? `B 站评论 · ${videos.length} 个作品`,
    source: 'bilibili-comments',
    sourceLabel: 'B 站公开评论',
    summary: `来自 ${videos.length} 个 B 站作品的 ${comments.length} 条公开评论`,
    videos,
    comments,
    voiceGroups: [],
    warnings: result.warnings,
  }, options)
}

/** 把小红书首屏公开评论采集结果转成统一证据包（评论进入未解决问题识别）。 */
export function packFromXhsComments(result: XhsCommentsResult, options: EvidenceParseOptions = {}): EvidencePack {
  const videos: EvidenceVideo[] = result.videos.slice(0, MAX_VIDEOS).map(video => ({
    platform: 'xiaohongshu',
    title: video.title,
    url: video.url,
    channel: video.channelTitle,
    views: video.views,
    likes: video.likes,
    comments: video.comments,
    publishedAt: video.publishedAt,
  }))
  const comments: EvidenceComment[] = result.comments.slice(0, MAX_COMMENTS).map(comment => ({
    text: comment.text.slice(0, MAX_TEXT),
    likes: comment.likes,
    ...(comment.author ? {author: comment.author.slice(0, 80)} : {}),
    ...(comment.videoTitle ? {videoTitle: comment.videoTitle.slice(0, 200)} : {}),
    ...(comment.videoUrl ? {videoUrl: comment.videoUrl} : {}),
    ...(comment.publishedAt ? {publishedAt: comment.publishedAt.slice(0, 40)} : {}),
  }))
  return buildPack({
    name: options.fileName ?? `小红书评论 · ${videos.length} 篇笔记`,
    source: 'xiaohongshu-comments',
    sourceLabel: '小红书首屏评论',
    summary: `来自 ${videos.length} 篇小红书笔记首屏的 ${comments.length} 条公开评论`,
    videos,
    comments,
    voiceGroups: [],
    warnings: result.warnings,
  }, options)
}

/** 多平台直连采集的中文平台名：只用于证据包标题与来源文案。 */
export const MULTI_EVIDENCE_LABELS: Readonly<Record<MultiPlatformEvidenceResult['platform'], string>> = {
  bilibili: 'B 站',
  x: 'X',
  douyin: '抖音',
  xiaohongshu: '小红书',
}

/** 把 B 站 / X / 抖音 / 小红书直连采集结果转成统一证据包（样本进爆款证据，评论原文仍靠导入或 YouTube / Reddit）。 */
export function packFromMultiPlatform(result: MultiPlatformEvidenceResult, options: EvidenceParseOptions = {}): EvidencePack {
  const label = MULTI_EVIDENCE_LABELS[result.platform] ?? result.platform
  const videos: EvidenceVideo[] = result.items.slice(0, MAX_VIDEOS).map(item => ({
    platform: item.platform || result.platform,
    title: item.title || `${label}内容 ${item.id}`,
    url: item.url,
    channel: item.author || label,
    views: item.views,
    likes: item.likes,
    comments: item.comments,
    publishedAt: item.publishedAt,
  }))
  return buildPack({
    name: options.fileName ?? `${label} · ${videos.length} 条链接样本`.slice(0, 120),
    source: 'platform',
    sourceLabel: `直连采集 · ${label}`,
    summary: `来自 ${videos.length} 条${label}公开内容样本`,
    videos,
    comments: [],
    voiceGroups: [],
    warnings: result.warnings,
  }, options)
}

/** 把 Reddit 公开热帖/评论结果转成统一证据包；社区热帖当爆款样本，帖子评论当评论证据。 */
export function packFromReddit(result: RedditEvidenceResult, options: EvidenceParseOptions = {}): EvidencePack {
  const videos: EvidenceVideo[] = result.posts.slice(0, MAX_VIDEOS).map(post => ({
    platform: 'reddit',
    title: post.title || `Reddit 帖子 ${post.id}`,
    url: post.url,
    channel: post.subreddit ? `r/${post.subreddit}` : '',
    views: null,
    likes: post.score,
    comments: post.comments,
    publishedAt: post.createdAt,
  }))
  const comments: EvidenceComment[] = result.comments.slice(0, MAX_COMMENTS).map(comment => ({
    text: comment.text.slice(0, MAX_TEXT),
    likes: comment.score,
    ...(comment.author ? {author: comment.author.slice(0, 80)} : {}),
    ...(comment.postTitle ? {videoTitle: comment.postTitle.slice(0, 200)} : {}),
    ...(comment.postUrl ? {videoUrl: comment.postUrl} : {}),
    ...(comment.createdAt ? {publishedAt: comment.createdAt.slice(0, 40)} : {}),
  }))
  const targets = result.targets.map(target => target.kind === 'subreddit' ? `r/${target.value}` : target.value).join('、')
  return buildPack({
    name: options.fileName ?? `Reddit · ${targets || `${videos.length + comments.length} 条样本`}`.slice(0, 120),
    source: 'reddit',
    sourceLabel: 'Reddit 公开热帖/评论',
    summary: `来自 ${videos.length} 个 Reddit 帖子/社区样本、${comments.length} 条公开评论`,
    videos,
    comments,
    voiceGroups: [],
    warnings: result.warnings,
  }, options)
}

/** 把导入/评论证据包压成智能选题可消费的 TopicInsight；没有可用数据时返回 null。 */
export function insightFromEvidencePack(pack: EvidencePack): TopicInsight | null {
  if (!pack.videos.length && !pack.comments.length && !pack.voiceGroups.length && !pack.keywords.length) return null
  const channels = [...new Set(pack.videos.map(video => video.channel).filter(Boolean))].slice(0, 8)
  const source = `${pack.sourceLabel} · ${pack.name}${pack.videos.length ? ` · ${pack.videos.length} 条爆款` : ''}${pack.comments.length ? ` · ${pack.comments.length} 条评论` : ''}`
  const gaps = detectUnresolvedQuestions(pack.comments)
  return {
    source: source.slice(0, 300),
    channels,
    viral: pack.videos.slice(0, 10).map((video, index) => ({
      videoId: `evidence-${index}-${video.url || video.title}`.slice(0, 120),
      url: video.url,
      title: video.title,
      channelTitle: video.channel || pack.name,
      views: video.views,
      viralMultiple: null,
      bucketLabel: video.platform || '导入样本',
      durationSec: null,
    })),
    keywords: pack.keywords.slice(0, 12),
    bestBucket: null,
    ...(pack.comments.length
      ? {
          comments: pack.comments.slice(0, 20).map(comment => ({
            text: comment.text,
            likes: comment.likes,
            ...(comment.videoTitle ? {videoTitle: comment.videoTitle} : {}),
            ...(comment.videoUrl ? {videoUrl: comment.videoUrl} : {}),
          })),
        }
      : {}),
    ...(pack.voiceGroups.length ? {voiceGroups: pack.voiceGroups.slice(0, 8)} : {}),
    ...(gaps.length ? {gaps} : {}),
  }
}

/** 合并多份依据（YouTube 对标蒸馏 + 导入/评论证据），供选题页同时勾选时使用。 */
export function mergeTopicInsights(...inputs: Array<TopicInsight | null | undefined>): TopicInsight | null {
  const list = inputs.filter((item): item is TopicInsight => item !== null && item !== undefined)
  if (!list.length) return null
  if (list.length === 1) return list[0]!
  const channels = [...new Set(list.flatMap(item => item.channels))].slice(0, 12)
  const viral = list.flatMap(item => item.viral).slice(0, 12)
  const keywordMap = new Map<string, number>()
  for (const item of list) for (const keyword of item.keywords) keywordMap.set(keyword.word, (keywordMap.get(keyword.word) ?? 0) + keyword.count)
  const keywords = [...keywordMap].map(([word, count]) => ({word, count})).sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, 12)
  const bestBucket = list.find(item => item.bestBucket)?.bestBucket ?? null
  const commentMap = new Map<string, NonNullable<TopicInsight['comments']>[number]>()
  for (const item of list) {
    for (const comment of item.comments ?? []) {
      const key = comment.text.replace(/\s+/g, ' ').trim().toLowerCase()
      const current = commentMap.get(key)
      if (!current || (comment.likes ?? -1) > (current.likes ?? -1)) commentMap.set(key, comment)
    }
  }
  const comments = [...commentMap.values()].sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1)).slice(0, 20)
  const groupMap = new Map<string, {tag: string; quotes: string[]; count: number}>()
  for (const item of list) {
    for (const group of item.voiceGroups ?? []) {
      const existing = groupMap.get(group.tag) ?? {tag: group.tag, quotes: [], count: 0}
      for (const quote of group.quotes) if (!existing.quotes.includes(quote) && existing.quotes.length < 20) existing.quotes.push(quote)
      existing.count = Math.max(existing.count, group.count, existing.quotes.length)
      groupMap.set(group.tag, existing)
    }
  }
  const voiceGroups = [...groupMap.values()].slice(0, 10)
  const gapMap = new Map<string, TopicInsightGap>()
  for (const item of list) {
    for (const gap of item.gaps ?? []) {
      const key = gap.question.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
      const current = gapMap.get(key)
      if (!current || (gap.likes ?? -1) > (current.likes ?? -1)) gapMap.set(key, gap)
    }
  }
  const gaps = [...gapMap.values()].sort((a, b) => (b.likes ?? -1) - (a.likes ?? -1)).slice(0, 10)
  return {
    source: list.map(item => item.source).join(' + ').slice(0, 300),
    channels,
    viral,
    keywords,
    bestBucket,
    ...(comments.length ? {comments} : {}),
    ...(voiceGroups.length ? {voiceGroups} : {}),
    ...(gaps.length ? {gaps} : {}),
  }
}
