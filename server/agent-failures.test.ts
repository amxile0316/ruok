import test from 'node:test';import assert from 'node:assert/strict';
import {agentFailure,agentFailureFromStatus,agentFailureCodeFromCliOutput,agentFailureFromCliOutput,terminalAgentFailure} from './agent-failures.ts';
import {classifyAgentFailure} from './general/acp.ts';
const SECRET='sk-live-fixture-must-never-leak';

test('CLI 输出映射到与 API 同一套 code：未登录/密钥无效/套餐不含/余额不足/限流/超时/命令不存在/格式',()=>{
 const cases:[string,string][]=[
  ['error: not logged in. Please run the login command first','credentials'],
  [`invalid_api_key: ${SECRET}`,'credentials'],
  ['Your subscription does not include this model','model-plan'],
  ['insufficient_quota: this account is out of credit','quota'],
  ['预扣费额度失败, 用户剩余额度: ＄0.000066, 需要预扣费额度: ＄0.017606','quota'],
  ['用户剩余额度: $0','quota'],
  ['429 Too Many Requests (rate_limit_exceeded)','rate-limit'],
  ['Selected model is at capacity, please retry later','busy'],
  ['request timed out after 600s','timeout'],
  ['spawn kimi ENOENT','command-missing'],
  ['unexpected token < in JSON at position 0','format'],
  ['something nobody has seen before','other'],
 ];
 for(const [text,code] of cases)assert.equal(agentFailureCodeFromCliOutput(text),code,text);
});

test('CLI 与 API 同一 code 使用同一句中文，且原文与密钥不外传',()=>{
 // 凭据与余额两类在两边必须一字不差，前端不用各写一套文案。
 assert.deepEqual(agentFailureFromCliOutput('not logged in'),agentFailureFromStatus(401));
 assert.deepEqual(agentFailureFromCliOutput('insufficient quota'),agentFailureFromStatus(402));
 assert.equal(agentFailureFromStatus(403).code,'permission');
 assert.equal(agentFailureFromStatus(404).code,'format');
 assert.equal(agentFailureFromStatus(429).code,'rate-limit');
 assert.equal(agentFailureFromStatus(503).code,'other');
 assert.match(agentFailureFromStatus(503).message,/HTTP 503/);
 for(const text of ['invalid_api_key: '+SECRET,'not logged in','balance exhausted','spawn codex ENOENT','timed out']){
  const failure=agentFailureFromCliOutput(text);
  assert.ok(!failure.message.includes(SECRET),'失败文案不能带密钥');
  assert.ok(!failure.message.includes(text),'失败文案不能回显原始输出');
  assert.equal(typeof failure.message,'string');
 }
 assert.equal(agentFailure('command-missing').code,'command-missing');assert.match(agentFailure('command-missing').message,/命令行/);
});

test('运行时的失败分类沿用同一套 code，摘录脱敏且原文不进入用户文案',()=>{ const credentials=classifyAgentFailure(`auth_required invalid_api_key ${SECRET}`);
 assert.equal(credentials.kind,'credentials');assert.equal(credentials.message,agentFailure('credentials').message);
 assert.ok(!credentials.message.includes(SECRET));assert.ok(credentials.excerpt.length>0);
 assert.equal(classifyAgentFailure('request timed out').kind,'timeout');
 assert.equal(classifyAgentFailure('spawn codex ENOENT').kind,'command-missing');
 assert.equal(classifyAgentFailure('broken').kind,'other');
 assert.equal(classifyAgentFailure(new Error('Your plan does not include this model')).kind,'model-plan');
});

test('快速失败只认确定性错误：启动期普通 WARN 不能误判，真余额/凭据错误必须立刻返回',()=>{
 // Codex 启动时的插件同步 WARN 含 "authentication required"，但它不是本轮失败原因。
 const noisy='WARN codex_core_plugins::manager: remote installed plugin bundle sync failed error=chatgpt authentication required for remote plugin catalog; api key auth is not supported';
 assert.equal(terminalAgentFailure(noisy),undefined);
 assert.equal(terminalAgentFailure('INFO reply ready'),undefined);
 assert.equal(terminalAgentFailure(''),undefined);

 const quota=terminalAgentFailure('ERROR: unexpected status 403 Forbidden: 预扣费额度失败, 用户剩余额度: ＄0.000066, 需要预扣费额度: ＄0.017606');
 assert.ok(quota);
 assert.match(quota.message,/余额不足/);
 assert.ok(!quota.message.includes('预扣费'),'原始输出不能回显');

 const auth=terminalAgentFailure('ERROR: unexpected status 401 Unauthorized: invalid_api_key');
 assert.ok(auth);
 assert.match(auth.message,/凭据/);
});