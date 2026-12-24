import type {IncomingMessage,ServerResponse} from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {bodyJson,sendJson} from './http.ts';
import {resolveAgent,runAgent} from './agent-runtime.ts';
import {runConnectionText,type ConnectionDependencies} from './agent-connections.ts';
import {topicModelStatus} from './topics-ai.ts';
import {checkPropagation,propagationIssueLines,type PropagationCopy,type PropagationReport} from '../src/publish/propagation.ts';
import type {AccountProfile} from '../src/operations/model.ts';

const require = createRequire(import.meta.url);

const PLATFORMS = {
  xiaohongshu: { name: '小红书', limit: 20, tags: ['创作日常', '效率工具', '视频剪辑'], cta: '先把素材留好，再决定怎么剪。', rule: '第一人称、口语、真诚分享；标题不超过 20 字；正文 200–600 字，可用短段落；话题 5–8 个，不加无关热词。' },
  douyin: { name: '抖音', limit: 30, tags: ['剪辑技巧', '效率', '干货'], cta: '收藏这条，下次直接照做。', rule: '开头 1 句就是钩子；短句、强节奏；标题不超过 30 字；正文不超过 300 字；话题 3–5 个。' },
  shipinhao: { name: '视频号', limit: 24, tags: ['内容创作', '工作方法'], cta: '把方法用起来，比看完更重要。', rule: '稳重、价值点清晰；标题不超过 24 字；正文 100–300 字；话题 2–4 个。' },
  bilibili: { name: 'B 站', limit: 40, tags: ['剪辑', '效率工具', '经验分享'], cta: '细节都在片子里，欢迎按章节看。', rule: '信息密度高、有观点；标题不超过 40 字；正文可列 2–4 个要点；话题 3–6 个。' },
  youtube: { name: 'YouTube', limit: 60, tags: ['editing', 'workflow', 'productivity'], cta: 'Watch the full walkthrough for the details.', rule: '标题关键词前置，不超过 60 字；简介 2–4 句；话题 3–5 个。' },
  x: { name: 'X', limit: 70, tags: ['editing', 'workflow'], cta: 'Notes in the thread.', rule: '正文不超过 280 字；一句一个意思；话题 1–3 个。' },
} as const;

/** 没有接通智能体时的本地兜底：从原素材里摘句，按平台限制收口。 */
export function localCopy(source: string, platform: PublishPlatform) {
  const style = PLATFORMS[platform];
  const lines = source.replace(/\r\n/g, '\n').split(/\n+/).map(line => line.trim()).filter(Boolean)
  const sentences = lines.flatMap(line => line.split(/(?<=[。！？!?；;])/)).map(line => line.trim()).filter(Boolean)
  const strip = (text: string) => text.replace(/[。！？!?；;，,、\s]+$/, '')
  const title = strip(sentences[0] || lines[0] || '一条新片').slice(0, style.limit)
  const points = sentences.slice(1, 4).map(strip).filter(Boolean)
  const hashtags = [...source.matchAll(/#([^\s#]{1,20})/g)].map(match => match[1])
  const body = [points.length ? points.map(point => `· ${point}`).join('\n') : strip(sentences[0] || ''), style.cta].filter(Boolean).join('\n\n')
  return { title, body, tags: (hashtags.length ? hashtags : style.tags).slice(0, 8), hook: strip(sentences[0] || title) }
}

export type PublishPlatform = keyof typeof PLATFORMS;

const PROFILE_TEXT_FIELDS = [
  { key: 'displayName', label: '昵称/显示名', limit: 120 },
  { key: 'positioning', label: '定位', limit: 1200 },
  { key: 'targetAudience', label: '目标受众', limit: 1200 },
  { key: 'languageStyle', label: '语言风格', limit: 1200 },
] as const;
const PROFILE_LIST_FIELDS = [
  { key: 'contentPillars', label: '内容支柱', limit: 1200 },
  { key: 'compliancePreferences', label: '合规偏好', limit: 1200 },
] as const;
const PROFILE_IGNORED_FIELDS = new Set(['id', 'platform', 'timestamp', 'createdAt', 'updatedAt']);
const PROFILE_KNOWN_FIELDS = new Set<string>([
  ...PROFILE_TEXT_FIELDS.map(field => field.key),
  ...PROFILE_LIST_FIELDS.map(field => field.key),
  ...PROFILE_IGNORED_FIELDS,
  'memory', // 画像记忆是运营复盘的内部字段，不注入文案生成 prompt，这里仅放行不报错
]);

export type PublishProfile = Partial<Pick<AccountProfile,
  (typeof PROFILE_TEXT_FIELDS)[number]['key'] | (typeof PROFILE_LIST_FIELDS)[number]['key']
>>;
export type PublishProfileValidation =
  | { ok: true; profile: PublishProfile }
  | { ok: false; error: string };

/** 只保留可公开给文案智能体的画像上下文，拒绝未知字段以免凭据混入。 */
export function validatePublishProfile(value: unknown): PublishProfileValidation {
  if (value === undefined) return { ok: true, profile: {} };
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: '账号画像必须是对象' };
  }
  const input = value as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!PROFILE_KNOWN_FIELDS.has(key)) return { ok: false, error: `账号画像包含未知字段：${key}` };
  }
  for (const key of PROFILE_IGNORED_FIELDS) {
    if (!(key in input)) continue;
    const metadata = input[key];
    if (typeof metadata !== 'string') return { ok: false, error: `账号画像的${key}必须是字符串` };
    if (metadata.trim().length > 1200) return { ok: false, error: `账号画像的${key}不能超过 1200 字` };
  }

  const profile: PublishProfile = {};
  for (const field of PROFILE_TEXT_FIELDS) {
    if (!(field.key in input)) continue;
    const raw = input[field.key];
    if (typeof raw !== 'string') return { ok: false, error: `账号画像的${field.label}必须是字符串` };
    const text = raw.trim();
    if (!text) continue;
    if (text.length > field.limit) return { ok: false, error: `账号画像的${field.label}不能超过 ${field.limit} 字` };
    profile[field.key] = text;
  }
  for (const field of PROFILE_LIST_FIELDS) {
    if (!(field.key in input)) continue;
    const raw = input[field.key];
    if (!Array.isArray(raw) || raw.some(item => typeof item !== 'string')) {
      return { ok: false, error: `账号画像的${field.label}必须是字符串数组` };
    }
    const items = raw.map(item => item.trim()).filter(Boolean);
    if (items.reduce((length, item) => length + item.length, 0) > field.limit) {
      return { ok: false, error: `账号画像的${field.label}总长度不能超过 ${field.limit} 字` };
    }
    if (items.length) profile[field.key] = items;
  }
  return { ok: true, profile };
}

function profileLinesOf(profile: PublishProfile): string[] {
  const lines: string[] = [];
  for (const field of PROFILE_TEXT_FIELDS) {
    const value = profile[field.key]?.trim();
    if (value) lines.push(`${field.label}：${value}`);
  }
  for (const field of PROFILE_LIST_FIELDS) {
    const values = profile[field.key]?.map(item => item.trim()).filter(Boolean);
    if (values?.length) lines.push(`${field.label}：${values.join('、')}`);
  }
  return lines;
}

export function buildPublishPrompt({ source, platform, tone = '', profile = {} }: {
  source: string;
  platform: PublishPlatform;
  tone?: string;
  profile?: PublishProfile;
}) {
  const style = PLATFORMS[platform];
  const profileLines = profileLinesOf(profile);

  return [
    `你是中文内容编辑。根据下面的素材，为「${style.name}」写一条发布文案。`,
    `平台要求：${style.rule}`,
    tone.trim() ? `语气偏好：${tone.trim()}。` : '',
    profileLines.length ? ['账号画像（仅用于表达与受众适配，不能作为事实来源）：', ...profileLines].join('\n') : '',
    '规则：只使用素材里的事实，不编造数据、亲历或评价；不要提“本视频”“本期节目”；不要输出代码块或解释，只返回符合 JSON Schema 的 JSON。',
    SELF_CHECK,
    '写完自查一遍，把仍会让人一眼看出是机器写的 0–3 处写进 review：逐字摘出原文片段、一句话说问题、一句话给最小改法。没有就返回空数组，不要为凑数硬找。',
    '素材：',
    source.slice(0, 6000),
  ].filter(Boolean).join('\n');
}

/**
 * 写作自检：治“读起来像机器写的”，不是一张禁用词表。
 * 这几条是改稿方法论（最小改动、信息守恒、不制造参差、结构不动），
 * 放这里既指导生成，也作为 review 的判据。
 */
const SELF_CHECK = [
  '写作自检（写完逐条过一遍，不合格就改；不要为了“像人写的”刻意把句子改长改短）：',
  '① 不要成串对偶句式（一句话里反复“不是A，而是B”）；② 破折号和分号每段最多一个，不用它们堆节奏；',
  '③ 不用空泛比喻和形容词叠词充数；④ 段落结构跟着素材走，不为节奏拆段、合段或加小标题；',
  '⑤ 每句话里的实词都要能在素材里找到出处。',
].join('\n');

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'body', 'tags', 'hook', 'review'],
  properties: {
    title: { type: 'string', description: '平台风格的标题，单行' },
    body: { type: 'string', description: '正文，可含换行' },
    tags: { type: 'array', items: { type: 'string' }, description: '不带 # 的话题标签' },
    hook: { type: 'string', description: '一句可放在视频开头的钩子文案' },
    review: {
      type: 'array',
      description: 'AI 味体检：最多 3 处仍像机器写的地方；没有就给空数组',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['excerpt', 'issue', 'fix'],
        properties: {
          excerpt: { type: 'string', description: '原文中出问题的片段，逐字摘录' },
          issue: { type: 'string', description: '问题是什么，一句话' },
          fix: { type: 'string', description: '按最小改动怎么改，一句话' },
        },
      },
    },
  },
};

export type CopyIssue = { excerpt: string; issue: string; fix: string };

/** 只保留 0–3 条有原文出处的意见：没有片段就没有依据，宁可少报。 */
export function parseIssues(value: unknown): CopyIssue[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 3).flatMap(item => {
    const row = (item ?? {}) as Record<string, unknown>;
    const excerpt = typeof row.excerpt === 'string' ? row.excerpt.trim() : '';
    const issue = typeof row.issue === 'string' ? row.issue.trim() : '';
    const fix = typeof row.fix === 'string' ? row.fix.trim() : '';
    return excerpt && issue ? [{ excerpt, issue, fix }] : [];
  });
}

/**
 * 改写提示：只动体检点到的地方。标题与钩子不参与重写——它们是内容本身的
 * 资产，机器改一次就可能换掉意思。
 */
export function buildRevisePrompt({ source, platform, tone = '', profile = {}, copy, issues }: {
  source: string;
  platform: PublishPlatform;
  tone?: string;
  profile?: PublishProfile;
  copy: { title: string; body: string; tags: string[]; hook: string };
  issues: CopyIssue[];
}) {
  const style = PLATFORMS[platform];
  const lines = issues.map((item, index) => `${index + 1}. 片段「${item.excerpt}」→ 问题：${item.issue}${item.fix ? ` → 改法：${item.fix}` : ''}`);
  return [
    `你是中文内容编辑。下面这份「${style.name}」文案已经写好，只按体检意见做最小改动。`,
    `平台要求：${style.rule}`,
    tone.trim() ? `语气偏好：${tone.trim()}。` : '',
    '体检意见：',
    lines.join('\n') || '（没有意见，保持原样）',
    '改写规则：一次命中只改必需的部分；每个实词都要能在素材或原稿里指出出处，不新增事实；不改结构、不拆段合段、不加小标题；',
    '不为“像人写的”改变句长；标题和开场钩子保持原样，除非体检意见点名了它们；',
    SELF_CHECK,
    '改完复查一遍，把仍未解决的 0–3 处写进 review（可以返回空数组），并按同样的 JSON Schema 输出完整稿。',
    '素材：',
    source.slice(0, 6000),
    '当前文案：',
    `标题：${copy.title}`,
    `正文：${copy.body}`,
    `话题：${copy.tags.join('、')}`,
    `钩子：${copy.hook}`,
  ].filter(Boolean).join('\n');
}

/** 四级传播体检改写提示：按本机规则定位的短板定向修稿，事实仍只来自素材和原稿。 */
export function buildPropagationRewritePrompt({ source, platform, tone = '', profile = {}, copy, report }: {
  source: string;
  platform: PublishPlatform;
  tone?: string;
  profile?: PublishProfile;
  copy: PropagationCopy;
  report: PropagationReport;
}) {
  const style = PLATFORMS[platform];
  const profileLines = profileLinesOf(profile);
  return [
    `你是中文内容编辑。下面这份「${style.name}」文案已经生成，请按「四级传播体检」的未通过项做定向改写。`,
    `平台要求：${style.rule}`,
    tone.trim() ? `语气偏好：${tone.trim()}。` : '',
    profileLines.length ? ['账号画像（仅用于表达与受众适配，不能作为事实来源）：', ...profileLines].join('\n') : '',
    '四级传播原则：',
    '- 注意力拦截：标题写读者此刻的具体卡点、损失或反差，不写目录式知识点；钩子给预期价值凭证（反直觉冲突、损失预警、异常数据或信息缺口），不寒暄。',
    '- 认知承接：开头直接给结论或第一层解释；短句短段，每段一个重点；给可照做的动作、步骤或数字。',
    '- 社会扩散：结尾留一个低门槛的二选一或立场问题，并给一个收藏或转发给他人的具体理由。',
    '- 媒介适配：遵守平台字数、语气和话题数量要求，同一套意思换成本平台的说法。',
    '体检未通过项（优先全部修复）：',
    propagationIssueLines(report).join('\n') || '（无）',
    '改写规则：只使用素材和当前文案里已有的事实、数字与经历，不新增数据、亲历、承诺或评价；优先修未通过项，其余能不改就不改；可以改写标题和钩子，但保留原意，不做标题党；保持原话题数量级；不要输出解释。',
    '只返回 JSON，不要代码围栏：{"title":"标题","body":"正文","tags":["话题"],"hook":"开场钩子"}',
    '素材：',
    source.slice(0, 6000),
    '当前文案：',
    `标题：${copy.title}`,
    `正文：${copy.body}`,
    `话题：${copy.tags.join('、')}`,
    `钩子：${copy.hook}`,
  ].filter(Boolean).join('\n');
}

function parseAnswer(text: string) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned) as Record<string, unknown>;
  } catch {
    throw new Error('模型返回的不是有效的文案 JSON');
  }
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  const body = typeof value.body === 'string' ? value.body.trim() : '';
  const tags = Array.isArray(value.tags) ? value.tags.map(tag => String(tag).replace(/^#/, '').trim()).filter(Boolean) : [];
  const hook = typeof value.hook === 'string' ? value.hook.trim() : '';
  if (!title || !body) throw new Error('智能体没有给出可用的标题和正文');
  return { title, body, tags, hook, review: parseIssues(value.review) };
}

/**
 * 文案发布：把成片标题或文稿交给用户已经接通的本机智能体，按平台风格生成
 * 标题 / 正文 / 话题。不接第三方发布接口，结果只回给界面，由用户复制或导出。
 */
/**
 * 发布包素材：由桌面窗口弹出原生文件选择，只返回路径、文件名、大小与（视频的）时长。
 * 不读文件内容、不复制、不上传；浏览器预览没有桌面窗口时可用 path 直接传绝对路径。
 */
const ASSET_KINDS = {video: 'media', cover: 'image'} as const;
type AssetKind = keyof typeof ASSET_KINDS;

function probeDuration(file: string): number | undefined {
  try {
    const {ffprobePath} = require('../desktop/media-tools.cjs') as {ffprobePath: () => string};
    const probe = ffprobePath();
    if (!probe) return undefined;
    const stdout = execFileSync(probe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], {encoding: 'utf8', timeout: 8000});
    const seconds = Number.parseFloat(stdout.trim());
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) / 1000 : undefined;
  } catch { return undefined }
}

async function handleAsset(res: ServerResponse, kind: AssetKind, manualPath: string | undefined, check: boolean) {
  if (check) {
    if (!manualPath || !path.isAbsolute(manualPath)) return sendJson(res, 400, {ok: false, error: '请提供绝对路径'});
    return sendJson(res, 200, {ok: true, exists: fs.existsSync(manualPath) && fs.statSync(manualPath).isFile()});
  }
  let selected = manualPath;
  if (!selected) {
    try {
      const {requestFileDialog} = require('../desktop/file-dialogs.cjs') as {requestFileDialog: (kind: string) => Promise<string | null>};
      selected = await requestFileDialog(ASSET_KINDS[kind]) ?? undefined;
    } catch (error) {
      return sendJson(res, 400, {ok: false, error: error instanceof Error ? error.message : '无法打开文件选择窗口'});
    }
  }
  if (!selected) return sendJson(res, 200, {ok: true, asset: null});
  if (!path.isAbsolute(selected)) return sendJson(res, 400, {ok: false, error: '请提供绝对路径'});
  let stat: fs.Stats;
  try { stat = fs.statSync(selected); } catch { return sendJson(res, 400, {ok: false, error: '找不到这个文件，可能已被移动或删除'}) }
  if (!stat.isFile()) return sendJson(res, 400, {ok: false, error: '选择的不是文件'});
  const durationSec = kind === 'video' ? probeDuration(selected) : undefined;
  return sendJson(res, 200, {ok: true, asset: {path: selected, name: path.basename(selected), bytes: stat.size, ...(durationSec !== undefined ? {durationSec} : {})}});
}

export type PublishRewriteDependencies = ConnectionDependencies & {
  runText?: typeof runConnectionText;
};

/** 四级传播体检后的一键改写：用已接通的大模型按未通过项修稿，不自动发布。 */
export async function rewritePropagationCopy(
  input: unknown,
  deps: PublishRewriteDependencies = {},
): Promise<{copy: {title: string; body: string; tags: string[]; hook: string; review: CopyIssue[]}; platform: PublishPlatform; platformName: string; connection: {id: string; name: string; model: string}}> {
  const body = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const platform = (typeof body.platform === 'string' ? body.platform : 'xiaohongshu') as PublishPlatform;
  const style = PLATFORMS[platform];
  if (!style) throw Error('还不支持这个平台');
  const rawCopy = body.copy;
  if (!rawCopy || typeof rawCopy !== 'object' || Array.isArray(rawCopy)) throw Error('先填写需要改写的文案');
  const fields = rawCopy as Record<string, unknown>;
  const copy: PropagationCopy = {
    title: typeof fields.title === 'string' ? fields.title.trim() : '',
    body: typeof fields.body === 'string' ? fields.body.trim() : '',
    hook: typeof fields.hook === 'string' ? fields.hook.trim() : '',
    tags: Array.isArray(fields.tags) ? fields.tags.map(tag => String(tag).replace(/^#/, '').trim()).filter(Boolean) : [],
  };
  if (!copy.title || !copy.body) throw Error('标题和正文都填写后再做传播体检改写');
  const checkedProfile = validatePublishProfile(body.profile);
  if (!checkedProfile.ok) throw Error(checkedProfile.error);
  const tone = typeof body.tone === 'string' ? body.tone : '';
  const source = typeof body.source === 'string' && body.source.trim() ? body.source.trim() : copy.body;
  const report = checkPropagation(copy, platform);
  if (!report.issues.length) throw Error('当前稿已通过四级传播体检，没有需要改的短板');
  const preferred = typeof body.connectionId === 'string' && body.connectionId.trim() ? body.connectionId.trim() : undefined;
  const status = topicModelStatus(preferred);
  if (!status.available || !status.connectionId) throw Error(status.reason ?? '还没有接通可用的模型 API（在设置 → 接入里填 API 密钥并测试连接）');
  const prompt = buildPropagationRewritePrompt({
    source,
    platform,
    tone,
    profile: checkedProfile.profile,
    copy,
    report,
  });
  const runText = deps.runText ?? runConnectionText;
  const raw = await runText(status.connectionId, prompt, status.model, undefined, deps);
  return {
    copy: parseAnswer(raw),
    platform,
    platformName: style.name,
    connection: { id: status.connectionId, name: status.name ?? status.connectionId, model: status.model ?? '' },
  };
}

export async function handlePublishApi(req: IncomingMessage, res: ServerResponse, deps: PublishRewriteDependencies = {}) {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/asset' && req.method === 'POST') {
    try {
      const body = await bodyJson(req) as {kind?: unknown; path?: unknown; check?: unknown};
      const kind = typeof body.kind === 'string' && body.kind in ASSET_KINDS ? body.kind as AssetKind : undefined;
      if (!kind) return sendJson(res, 400, {ok: false, error: '素材类型只支持 video 或 cover'});
      const manualPath = typeof body.path === 'string' && body.path.trim() ? body.path.trim() : undefined;
      return await handleAsset(res, kind, manualPath, body.check === true);
    } catch (error) {
      return sendJson(res, 500, {ok: false, error: error instanceof Error ? error.message : String(error)});
    }
  }
  if (url.pathname === '/rewrite') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: '传播体检改写只支持 POST' });
    try {
      return sendJson(res, 200, { ok: true, result: await rewritePropagationCopy(await bodyJson(req), deps) });
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (url.pathname !== '/generate' || req.method !== 'POST') {
    return sendJson(res, 404, { ok: false, error: '文案发布没有这个接口' });
  }
  let work = '';
  try {
    const body = await bodyJson(req) as { source?: unknown; platform?: unknown; tone?: unknown; profile?: unknown; revise?: unknown };
    const source = typeof body.source === 'string' ? body.source.trim() : '';
    const platform = (typeof body.platform === 'string' ? body.platform : 'xiaohongshu') as PublishPlatform;
    if (!source) return sendJson(res, 400, { ok: false, error: '先粘贴成片标题、口播稿或要点' });
    const style = PLATFORMS[platform];
    if (!style) return sendJson(res, 400, { ok: false, error: '还不支持这个平台' });
    const checkedProfile = validatePublishProfile(body.profile);
    if (!checkedProfile.ok) return sendJson(res, 400, { ok: false, error: checkedProfile.error });
    const tone = typeof body.tone === 'string' ? body.tone : '';

    work = fs.mkdtempSync(path.join(os.tmpdir(), 'ruok-publish-'));
    const schemaFile = path.join(work, 'schema.json');
    const output = path.join(work, 'answer.json');
    fs.writeFileSync(schemaFile, JSON.stringify(schema));

    // revise：带着上一稿和体检意见再跑一次，只改点到的地方。
    const prior = (body.revise ?? null) as {title?:unknown;body?:unknown;tags?:unknown;hook?:unknown;review?:unknown} | null;
    const priorCopy = prior && typeof prior.title === 'string' && typeof prior.body === 'string'
      ? {title: prior.title, body: prior.body, tags: Array.isArray(prior.tags) ? prior.tags.map(tag => String(tag)) : [], hook: typeof prior.hook === 'string' ? prior.hook : ''}
      : null;
    const prompt = priorCopy
      ? buildRevisePrompt({source, platform, tone, profile: checkedProfile.profile, copy: priorCopy, issues: parseIssues(prior?.review)})
      : buildPublishPrompt({ source, platform, tone, profile: checkedProfile.profile });

    try {
      const agent = await resolveAgent('publishCopy');
      // Modified by the RUOK fork on 2026-12-24: runAgent 要求首参是 exec，缺了它每次生成都会被守卫拦下、静默退回本地兜底。
      const result = await runAgent(agent, ['exec', '--output-schema', schemaFile, '--output-last-message', output, prompt], { timeout: 180_000, env: process.env });
      const raw = fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : result.stdout;
      return sendJson(res, 200, { ok: true, result: { ...parseAnswer(raw), platform, platformName: style.name } });
    } catch (agentError) {
      // 没接通智能体时也给出可编辑的本地稿，并把原因一并显示，不让页面停在空状态。
      return sendJson(res, 200, {
        ok: true,
        result: { ...localCopy(source, platform), platform, platformName: style.name, local: true, warning: agentError instanceof Error ? agentError.message : String(agentError) },
      });
    }
  } catch (error) {
    return sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
  } finally {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  }
}
