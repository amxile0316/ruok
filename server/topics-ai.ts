// Added by the RUOK fork on 2026-12-19: 智能选题接入 RUOK 已有的模型连接（API 密钥接入）。
import { z } from 'zod';
import { CONNECTION_IDS, connectionDefinition, type ConnectionId } from '../shared/agent-connections.ts';
import {
  effectiveConnectionModel,
  getConnectionConfig,
  runConnectionText,
  type ConnectionDependencies,
} from './agent-connections.ts';
import {
  TOPIC_ANGLES,
  TOPIC_PLATFORMS,
  pickEvidence,
  suggestedTopicFormat,
  topicDuration,
  type HookVariant,
  type Topic,
  type TopicAngle,
  type TopicInsight,
  type TopicPlatform,
} from '../src/topics/topic-generator.ts';
import { HOOK_FORMULAS } from '../src/topics/hook-formulas.ts';
import { engagementPlan, type EngagementPlan } from '../src/topics/engagement.ts';
import { REMIX_PARTS, REMIX_STRATEGIES } from '../src/topics/viral-remix.ts';

const TEXT_PROTOCOLS = new Set(['chat', 'responses', 'anthropic']);
const TOPIC_COUNT = 10;

export type TopicModelCandidate = {
  connectionId: ConnectionId;
  name: string;
  model: string;
};

export type TopicModelStatus = {
  available: boolean;
  connectionId?: ConnectionId;
  name?: string;
  model?: string;
  reason?: string;
  candidates?: TopicModelCandidate[];
};

/** 列出所有可用的纯文字模型接入：启用、API 模式、连接测试已通过，并且已经选定模型。 */
function collectTopicModelCandidates() {
  const candidates: TopicModelCandidate[] = [];
  let connectedWithoutModel = false;
  for (const id of CONNECTION_IDS) {
    const definition = connectionDefinition(id);
    if (definition.kind !== 'agent' || !TEXT_PROTOCOLS.has(definition.protocol)) continue;
    const config = getConnectionConfig(id);
    if (!config.enabled || config.mode !== 'api' || !config.connected) continue;
    const model = effectiveConnectionModel(id);
    if (!model || model === 'default') {
      connectedWithoutModel = true;
      continue;
    }
    candidates.push({ connectionId: id, name: definition.name, model });
  }
  return { candidates, connectedWithoutModel };
}

export function topicModelCandidates(): TopicModelCandidate[] {
  return collectTopicModelCandidates().candidates;
}

/** 指定优先接入时，只使用那一家；没指定就按固定顺序取第一条可用的。 */
export function topicModelStatus(preferredId?: string): TopicModelStatus {
  const { candidates, connectedWithoutModel } = collectTopicModelCandidates();
  if (preferredId) {
    const picked = candidates.find(item => item.connectionId === preferredId);
    if (picked) return { available: true, ...picked };
    const known = CONNECTION_IDS.includes(preferredId as ConnectionId)
      ? connectionDefinition(preferredId as ConnectionId).name
      : '';
    return {
      available: false,
      reason: known
        ? `模型接入「${known}」还没接通或还没有选好模型，请到设置 → 接入检查`
        : '所选模型接入不存在，请重新选择模型来源',
    };
  }
  if (candidates.length) return { available: true, ...candidates[0] };
  return {
    available: false,
    reason: connectedWithoutModel
      ? '已接通模型接入但还没有选择模型，请到设置 → 接入里选择模型'
      : '还没有接通可用的模型 API（在设置 → 接入里填 API 密钥并测试连接）',
  };
}

const viralSchema = z.object({
  videoId: z.string().max(120),
  url: z.string().max(600),
  title: z.string().max(600),
  channelTitle: z.string().max(200),
  views: z.number().nullable(),
  viralMultiple: z.number().nullable(),
  bucketLabel: z.string().max(100),
  durationSec: z.number().nullable(),
});

const insightSchema = z.object({
  source: z.string().max(300),
  channels: z.array(z.string().max(200)).max(50),
  viral: z.array(viralSchema).max(50),
  keywords: z.array(z.object({ word: z.string().max(120), count: z.number() })).max(20),
  bestBucket: z.object({ label: z.string().max(120), medianViews: z.number().nullable(), count: z.number() }).nullable(),
  comments: z.array(z.object({
    text: z.string().max(1200),
    likes: z.number().nullable(),
    videoTitle: z.string().max(300).optional(),
    videoUrl: z.string().max(600).optional(),
  })).max(20).optional(),
  voiceGroups: z.array(z.object({
    tag: z.string().max(80),
    quotes: z.array(z.string().max(1200)).max(10),
    count: z.number(),
  })).max(10).optional(),
  gaps: z.array(z.object({
    question: z.string().max(1200),
    likes: z.number().nullable(),
    videoTitle: z.string().max(300).optional(),
    videoUrl: z.string().max(600).optional(),
  })).max(10).optional(),
  titleFormulas: z.array(z.object({
    label: z.string().max(60),
    count: z.number(),
    example: z.string().max(300),
  })).max(10).optional(),
});

const platformSchema = z.enum(['xiaohongshu', 'douyin', 'shipinhao', 'bilibili']);
const angleSchema = z.enum(['checklist', 'review', 'contrarian', 'pitfall', 'tutorial', 'cross-niche', 'reissue']);

const inputSchema = z.object({
  keyword: z.string().max(200).optional().default(''),
  platform: platformSchema,
  angle: angleSchema,
  insight: insightSchema.nullish(),
  focusVideoId: z.string().max(120).optional(),
  connectionId: z.string().max(60).optional(),
  seed: z.number().optional(),
});

export type TopicAiDependencies = ConnectionDependencies & {
  /** 测试注入替身；不传走 runConnectionText。 */
  runText?: typeof runConnectionText;
};

const compactViews = (value: number | null) => (value === null ? '—' : value >= 10000 ? `${(value / 10000).toFixed(1)} 万` : String(value));

function promptOf(input: {
  keyword: string;
  platform: TopicPlatform;
  angle: TopicAngle;
  insight: TopicInsight | null;
  focusVideoId?: string;
}) {
  const platform = TOPIC_PLATFORMS.find(item => item.id === input.platform)!;
  const angle = TOPIC_ANGLES.find(item => item.id === input.angle)!;
  const keyword = input.keyword.trim() || '这个主题';
  const lines: string[] = [
    `你是短视频/图文选题策划。围绕关键词「${keyword}」为「${platform.name}」生成 ${TOPIC_COUNT} 条可以直接开拍的选题，角度是「${angle.name}」（${angle.line}），单条建议时长 ${topicDuration(input.platform)}。`,
  ];
  if (input.insight) {
    const insight = input.insight;
    const comments = insight.comments ?? [];
    const groups = insight.voiceGroups ?? [];
    lines.push('', '可参考的对标数据（来自 YouTube 对标频道公开数据蒸馏、YouTube 高赞评论或导入的爆款/评论证据包，引用时保持数字与原话一致，不要编造）：');
    lines.push(`- 来源：${insight.source}`);
    if (insight.channels.length) lines.push(`- 对标频道/样本：${insight.channels.join('、')}`);
    if (insight.bestBucket && insight.bestBucket.medianViews !== null) {
      lines.push(`- 最佳时长档位：${insight.bestBucket.label}（播放中位数 ${compactViews(insight.bestBucket.medianViews)}，${insight.bestBucket.count} 条）`);
    }
    if (insight.keywords.length) {
      lines.push(`- 标题高频词：${insight.keywords.slice(0, 8).map(item => `${item.word}×${item.count}`).join('、')}`);
    }
    if (insight.viral.length) {
      lines.push('- 爆款榜（按播放从高到低）：');
      for (const video of insight.viral.slice(0, 8)) {
        const multiple = video.viralMultiple !== null ? `，中位数的 ${video.viralMultiple} 倍` : '';
        lines.push(`  · [${video.videoId}]《${video.title}》（${video.channelTitle}，${compactViews(video.views)} 播放${multiple}，${video.bucketLabel}）`);
      }
    }
    const formulas = insight.titleFormulas ?? [];
    if (formulas.length) {
      lines.push('- 对标标题句式库（用来拆解，不要逐字照抄）：');
      for (const formula of formulas) lines.push(`  · ${formula.label} ${formula.count} 条，例：${formula.example}`);
    }
    if (groups.length) {
      lines.push('- 评论需求分组（观众原话，可用来找痛点与选题切口）：');
      for (const group of groups.slice(0, 6)) {
        const quotes = group.quotes.slice(0, 3).map(quote => `「${quote}」`).join('、');
        lines.push(`  · ${group.tag}（${group.count} 条）：${quotes}`);
      }
    }
    if (comments.length) {
      lines.push('- 高赞评论（按点赞从高到低）：');
      for (const comment of comments.slice(0, 10)) {
        const likes = comment.likes !== null ? `${compactViews(comment.likes)} 赞` : '赞数未知';
        const from = comment.videoTitle ? `，来自《${comment.videoTitle}》` : '';
        lines.push(`  · 「${comment.text}」（${likes}${from}）`);
      }
    }
    const gaps = insight.gaps ?? [];
    if (gaps.length) {
      lines.push('- 评论区未解决的问题（提问/求助，优先用它们出选题）：');
      for (const gap of gaps.slice(0, 10)) {
        const likes = gap.likes !== null ? `${compactViews(gap.likes)} 赞` : '赞数未知';
        const from = gap.videoTitle ? `，来自《${gap.videoTitle}》` : '';
        lines.push(`  · 「${gap.question}」（${likes}${from}）`);
      }
      lines.push('- 至少一半选题要直接回应上面的未解决问题：标题直接回应问题，outline 给出可照做的答案，evidence 引用对应问题原话与点赞数。');
    }
    if (input.focusVideoId) {
      lines.push(`- 这次整批选题都要围绕爆款 [${input.focusVideoId}] 的同款思路来做，并在 evidence 里引用它的标题与数据。`);
    }
    lines.push('- 每条选题的 evidence 要写清引用了哪条爆款、哪条评论/评论需求或哪个档位/高频词；没有数据支撑时不要编数字，引用评论原话时不要改意思。');
    if (groups.length || comments.length) {
      lines.push('- 优先把高赞评论里的真实痛点和疑问转成选题：标题回应需求，outline 给出可照做的解法，不要只复述评论。');
    }
  } else {
    lines.push('', '当前没有对标蒸馏或评论证据数据：evidence 留空字符串即可，不要编造任何数据。');
  }
  lines.push(
    '',
    '标题与钩子必须通过「注意力拦截」，开场按这五条心法写：',
    ...HOOK_FORMULAS.map((formula, index) => `${index + 1}. ${formula.name}（${formula.line}）：${formula.rule}`),
    `- 标题写读者此刻的具体卡点、损失或反差（如返工、踩坑、做反），不要写「如何做好…」这类目录式知识点；用具体结果或动作代替空词，并贴合${platform.name}（${platform.note}）。`,
    '- hook 是前 3 秒开场句：第一句直接给结论、结果或反差，不要用「大家好」「今天分享」这类寒暄，也不要在前 3 秒还没交代主题；45 字以内。',
    '- 每条 hookVariants 再给 3–4 条同一条脚本的备选开场，各用不同心法（零铺垫 / 数字 + 痛点 / 好奇缺口），供小流量测点击；不要和 hook 重复。',
    '- 标题与 hook 不能重复，也不要编造对标数据里没有的数字、身份或结果；每条 hook 换一种说法，整批不要套同一个模板。',
    '',
    '复刻爆款先拆四件套，再写自己的：',
    ...REMIX_PARTS.map(part => `- ${part.name}：${part.rule}`),
    '两条可复制的复刻打法：',
    ...REMIX_STRATEGIES.map(strategy => `- ${strategy.name}：${strategy.rule}`),
    '- 借的是四件套骨架，血肉必须长在自己身上：每条至少给一个具体数字、一个真实案例或一段能照做的实操，别只搬结构。',
    '- 每条再给互动设计：gap 写清「故意不写满的两成」（一个开放分歧或待补的槽点），poll 写一个二选一提问（A / B 两个短选项，让人只敲一个字母就能回），不要写「你怎么看」这种没人打字的问题。',
    '',
    '只返回 JSON，不要代码围栏，也不要多余说明。格式：',
    '{"topics":[{"title":"标题","hook":"前 3 秒开场句","hookVariants":["备选开场 1","备选开场 2","备选开场 3"],"gap":"故意留白的讨论缺口","poll":"二选一提问：A … 还是 B …？","outline":["第一步","第二步","第三步"],"evidence":"对标依据","format":"建议内容形式"}]}',
    `要求：正好 ${TOPIC_COUNT} 条；标题贴合${platform.name}（${platform.note}），标题之间不要重复；hook 用一句口语化的前 3 秒钩子，与标题互补不重复；hookVariants 给 3–4 条不同说法的备选开场；gap 一句话写清哪里故意不写满；poll 一句话给出 A / B 二选一；outline 写 3–4 条能照做的步骤，并与 hook 给的理由形成闭环；format 写一句具体内容形式建议（如清单图文、口播、实测对比、教程演示），与平台和角度匹配。`,
  );
  return lines.join('\n');
}

const itemSchema = z.object({
  title: z.string(),
  hook: z.string().nullish(),
  hookVariants: z.union([z.array(z.string()), z.string()]).nullish(),
  gap: z.string().nullish(),
  poll: z.string().nullish(),
  outline: z.union([z.array(z.string()), z.string()]).nullish(),
  evidence: z.string().nullish(),
  format: z.string().nullish(),
});
const payloadSchema = z.union([z.object({ topics: z.array(itemSchema) }), z.array(itemSchema)]);

function parsePayload(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(trimmed); } catch { /* 继续从文本里截取 JSON */ }
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const start = trimmed.indexOf(open);
    const end = trimmed.lastIndexOf(close);
    if (start >= 0 && end > start) {
      try { return JSON.parse(trimmed.slice(start, end + 1)); } catch { /* 换另一种括号再试 */ }
    }
  }
  throw Error('模型返回的内容不是有效的选题 JSON（可以把规则生成当兜底）');
}

const clean = (value: string, max: number) => value.trim().slice(0, max);

/** 解析模型返回的 JSON，收口成固定 10 条以内的 Topic；缺依据时用本机同口径补齐。 */
export function topicsFromModelText(
  raw: string,
  input: { keyword: string; platform: TopicPlatform; angle: TopicAngle; insight: TopicInsight | null; focusVideoId?: string; seed?: number },
): Topic[] {
  let parsed: z.infer<typeof payloadSchema>;
  try {
    parsed = payloadSchema.parse(parsePayload(raw));
  } catch (error) {
    if (error instanceof Error && error.message.includes('不是有效的选题 JSON')) throw error;
    throw Error('模型返回的选题字段格式不正确（可以把规则生成当兜底）');
  }
  const items = Array.isArray(parsed) ? parsed : parsed.topics;
  const seed = typeof input.seed === 'number' && Number.isFinite(input.seed) ? Math.round(input.seed) : Date.now();
  const keyword = input.keyword.trim();
  const seen = new Set<string>();
  const topics: Topic[] = [];
  for (const item of items) {
    const title = clean(item.title ?? '', 120);
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const index = topics.length;
    const hook = clean(item.hook ?? '', 200) || '先说结论，再用三步把过程讲清。';
    // 开头赛马：模型给的备选开场去重、去掉与主钩子重复的，最多留 5 条。
    const variantSource = Array.isArray(item.hookVariants)
      ? item.hookVariants
      : typeof item.hookVariants === 'string'
        ? item.hookVariants.split(/\r?\n/)
        : [];
    const hookVariants: HookVariant[] = [];
    for (const line of variantSource) {
      const text = clean(line, 200);
      if (!text || text === hook || hookVariants.some(variant => variant.text === text)) continue;
      hookVariants.push({ text });
      if (hookVariants.length >= 5) break;
    }
    const outlineSource = Array.isArray(item.outline)
      ? item.outline
      : typeof item.outline === 'string'
        ? item.outline.split(/\r?\n/)
        : [];
    const outline = outlineSource.map(line => clean(line, 240)).filter(Boolean).slice(0, 6);
    const fallback = pickEvidence(input.insight, index, keyword, input.focusVideoId);
    const rawEvidence = clean(item.evidence ?? '', 400);
    let url = fallback.url;
    if (input.insight && rawEvidence) {
      // 模型引用了另一条爆款时，把链接换成它提到的那条；没提到就用本机匹配到的原视频
      const hit = input.insight.viral.find(video => rawEvidence.includes(video.title));
      if (hit) url = hit.url;
    }
    const evidence = rawEvidence || fallback.text;
    const format = clean(item.format ?? '', 80) || suggestedTopicFormat(input.platform, input.angle);
    // 互动设计：模型给的讨论缺口与二选一优先，其余按同一套规则文案补齐。
    const plan = engagementPlan({ keyword: keyword || '这个主题', angle: input.angle });
    const modelPoll = clean(item.poll ?? '', 120);
    const modelGap = clean(item.gap ?? '', 200);
    const engagement: EngagementPlan = {
      gap: modelGap || plan.gap,
      poll: modelPoll || plan.poll,
      ...(modelPoll ? {} : { options: plan.options }),
      seedComment: plan.seedComment,
    };
    topics.push({
      id: `ai-${seed}-${index}-${input.platform}-${input.angle}`,
      title,
      hook,
      ...(hookVariants.length ? { hookVariants } : {}),
      outline: outline.length ? outline : [`开场：把「${title}」的结论亮出来`, '主体：拆成三条并列讲清', '结尾：给一个收藏或评论的理由'],
      angle: input.angle,
      platform: input.platform,
      duration: topicDuration(input.platform),
      format,
      engagement,
      ...(evidence ? { evidence } : {}),
      ...(url ? { evidenceUrl: url } : {}),
    });
    if (topics.length >= TOPIC_COUNT) break;
  }
  if (!topics.length) throw Error('模型没有返回可用的选题（可以把规则生成当兜底）');
  return topics;
}

export type TopicAiInput = {
  keyword?: unknown;
  platform?: unknown;
  angle?: unknown;
  insight?: unknown;
  focusVideoId?: unknown;
  connectionId?: unknown;
  seed?: unknown;
};

export async function generateTopicsWithAi(
  input: TopicAiInput,
  deps: TopicAiDependencies = {},
): Promise<{ topics: Topic[]; connection: { id: string; name: string; model: string } }> {
  const checked = inputSchema.safeParse({
    ...input,
    ...(typeof input.keyword === 'string' ? { keyword: input.keyword } : {}),
    ...(typeof input.focusVideoId === 'string' && input.focusVideoId.trim() ? { focusVideoId: input.focusVideoId.trim() } : {}),
    ...(typeof input.seed === 'number' ? { seed: input.seed } : {}),
    insight: input.insight ?? null,
  });
  if (!checked.success) throw Error('选题参数不正确：需要关键词、平台和角度，对标/评论依据格式要完整');
  const parsed = checked.data;
  const preferred = typeof parsed.connectionId === 'string' && parsed.connectionId.trim() ? parsed.connectionId.trim() : undefined;
  const status = topicModelStatus(preferred);
  if (!status.available || !status.connectionId) throw Error(status.reason ?? '还没有接通可用的模型 API');
  const prompt = promptOf({
    keyword: parsed.keyword,
    platform: parsed.platform,
    angle: parsed.angle,
    insight: parsed.insight ?? null,
    ...(parsed.focusVideoId ? { focusVideoId: parsed.focusVideoId } : {}),
  });
  const runText = deps.runText ?? runConnectionText;
  const raw = await runText(status.connectionId, prompt, status.model, undefined, deps);
  const topics = topicsFromModelText(raw, {
    keyword: parsed.keyword,
    platform: parsed.platform,
    angle: parsed.angle,
    insight: parsed.insight ?? null,
    ...(parsed.focusVideoId ? { focusVideoId: parsed.focusVideoId } : {}),
    ...(parsed.seed !== undefined ? { seed: parsed.seed } : {}),
  });
  return {
    topics,
    connection: { id: status.connectionId, name: status.name ?? status.connectionId, model: status.model ?? '' },
  };
}
