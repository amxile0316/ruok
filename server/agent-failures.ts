/** CLI 与 API 共用的一套失败分类。
 * 只返回固定的 code 与中文说明：CLI 的原始 stderr/stdout、账号信息和密钥一律不外传，
 * 两边同一个 code 使用同一句话，前端不需要各自维护文案。
 */
import type {GeneralAgentErrorKind} from '../src/general/general-contract.ts';

export type AgentFailureCode = GeneralAgentErrorKind;
export type AgentFailureResult = { code: AgentFailureCode; message: string };

const MESSAGES: Record<AgentFailureCode, string> = {
  credentials: '智能体缺少有效登录凭据，请重新登录或补充 API 密钥',
  permission: '没有这个接口或模型的权限，请检查套餐与服务权限',
  'model-plan': '当前订阅不包含所选模型，请在工程中改选可用模型，或到服务商调整套餐。',
  quota: '账户余额不足，请到服务商后台检查',
  'rate-limit': '请求过于频繁，请稍后再试',
  busy: '这个模型现在繁忙，可以稍后重试或换个模型/智能体',
  timeout: '连接超时或网络不可用，请检查地址、代理和网络',
  'command-missing': '本机没有找到这个命令行程序，请先安装后再试',
  format: '接口格式不兼容，请核对地址及该 Agent 要求的接口格式',
  'no-response': '这个智能体没有回应，请稍后重试',
  other: '智能体本轮未完成，请查看运行记录并重试。',
};

export function agentFailure(code: AgentFailureCode): AgentFailureResult { return { code, message: MESSAGES[code] }; }

/** HTTP 状态到统一分类；404/405/415/422 都按接口格式处理，其余按服务不可用。 */
export function agentFailureFromStatus(status: number): AgentFailureResult {
  if (status === 401) return agentFailure('credentials');
  if (status === 402) return agentFailure('quota');
  if (status === 403) return agentFailure('permission');
  if ([404, 405, 415, 422].includes(status)) return agentFailure('format');
  if (status === 429) return agentFailure('rate-limit');
  return { code: 'other', message: `服务连接失败（HTTP ${status}），请检查接口地址和服务状态` };
}

// 顺序即优先级：额度、套餐、凭据、繁忙、限流先判，再判超时、命令缺失与格式，最后才是「本轮未完成」。
const CLI_PATTERNS: readonly (readonly [AgentFailureCode, RegExp])[] = [
  // Modified by the RUOK fork on 2026-12-24: 补上中转常见的「预扣费额度失败/剩余额度 0」这类中文余额错误。
  ['quota', /insufficient[ _-]?quota|quota.{0,25}(?:exhaust|exceed)|(?:credit|balance).{0,25}(?:insufficient|exhaust|deplet)|(?:额度|余额).{0,12}(?:不足|耗尽|用完)|预扣费额度失败|(?:剩余|可用)额度.{0,8}[：:]\s*[＄$￥]?0|payment_required|\b402\b/i],
  ['model-plan', /(?:subscription|plan).{0,50}(?:not include|does not include|not support|not cover)|(?:model).{0,40}(?:not available.{0,20}(?:plan|subscription))|(?:订阅|套餐).{0,20}(?:不含|不包含|不支持|无权)|model_not_allowed/i],
  ['credentials', /auth_required|authentication[_ ]required|missing.{0,15}(?:key|credential|token)|invalid[_ ](?:api[_ ]?key|credential)|(?:缺少|未配置|无效|过期).{0,12}(?:密钥|凭据)|(?:密钥|凭据).{0,12}(?:缺失|未配置|过期)|not (?:logged in|authenticated)|(?:还没|未)登录|\b401\b/i],
  ['busy', /at[ _-]+capacity|overload(?:ed)?|(?:模型|服务).{0,12}(?:繁忙|忙碌)|(?:繁忙|忙碌).{0,12}模型/i],
  ['rate-limit', /\b429\b|rate[_ -]?limit|too many requests|请求过于频繁/i],
  ['timeout', /timed? ?out|etimeout|超时/i],
  ['command-missing', /\benoent\b|command not found|not recognized as an internal|不是内部或外部命令|no such command/i],
  ['format', /not valid json|unexpected token|不是\s?json|invalid response|返回结构/i],
];

/** CLI 的 stderr/stdout 只用来分类，原文不返回；命中不了任何已知模式时归为 other。 */
export function agentFailureCodeFromCliOutput(text: string): AgentFailureCode {
  const value = text || '';
  for (const [code, pattern] of CLI_PATTERNS) if (pattern.test(value)) return code;
  return 'other';
}

export function agentFailureFromCliOutput(text: string): AgentFailureResult { return agentFailure(agentFailureCodeFromCliOutput(text)); }

/** 只收窄到「重试也没用、必须立刻停」的错误。
 * Modified by the RUOK fork on 2026-12-24: 不能直接用 agentFailureCodeFromCliOutput 做快速失败判定——
 * CLI 启动阶段的普通 WARN（例如插件目录同步失败里的 "authentication required"）会把整轮执行误判成凭据错误，
 * 而真正的 403 余额错误往往在几十毫秒后才到达。 */
const TERMINAL_CLI_OUTPUT: readonly RegExp[] = [
  /预扣费额度失败/,
  /insufficient[ _-]?quota/i,
  /(?:额度|余额).{0,12}(?:不足|耗尽|用完)/,
  /payment_required/i,
  /\bunexpected status 40[123]\b/i,
  /invalid[_ ]api[_ ]?key/i,
  /auth_required/i,
];

export function terminalAgentFailure(text: string): Error | undefined {
  const value = text || '';
  if (!TERMINAL_CLI_OUTPUT.some(pattern => pattern.test(value))) return undefined;
  const failure = agentFailureFromCliOutput(value);
  return failure.code === 'other' ? undefined : Error(failure.message);
}