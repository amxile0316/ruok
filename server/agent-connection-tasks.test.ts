import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {getConnectionConfig,saveAgentConnection,testUnifiedConnection,testTransientConnection,runConnectionText,connectionTaskChoice,connectionRequestEffort,type ConnectionDependencies} from './agent-connections.ts';
import {defaultConnection,type ConnectionId} from '../shared/agent-connections.ts';
import {defaultAgentSettings} from '../src/studio/agent-settings.ts';
const KEY='fixture-key-not-real-12345678';
/** 假服务按协议回答模型列表与那一次最小请求，模型统一叫 fixture-model。 */
const answer=(input:unknown,init?:{method?:string})=>{
 const url=String(input);
 if(url.endsWith('/models'))return Response.json({data:[{id:'fixture-model'}]});
 if(/\/responses$/.test(url))return Response.json({id:'resp_fixture',object:'response',status:'completed',output:[{type:'message',content:[{type:'output_text',text:'好'}]}]});
 if(/\/messages$/.test(url))return Response.json({content:[{type:'text',text:'好'}]});
 if(/chat\/completions$/.test(url))return Response.json({choices:[{message:{content:'好'}}]});
 return Response.json(init?.method==='GET'?{data:[{id:'fixture-model'}]}:{choices:[{message:{content:'好'}}]});
};
async function fixture(work:(deps:ConnectionDependencies,dir:string)=>Promise<void>){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'opentake-connection-tasks-'));
 const previousSettings=process.env.LINKREADER_AGENT_SETTINGS_FILE,previousConnections=process.env.LINKREADER_CONNECTION_SETTINGS_FILE;
 process.env.LINKREADER_AGENT_SETTINGS_FILE=path.join(dir,'settings.json');process.env.LINKREADER_CONNECTION_SETTINGS_FILE=path.join(dir,'connections.json');
 const keys=new Map<string,string>();const deps:ConnectionDependencies={store:{async read(id){return keys.get(id)||''},async write(id,key){keys.set(id,key)},async remove(id){keys.delete(id)}},detect:async()=>undefined,fetcher:async(input,init)=>answer(input,init)};
 try{await work(deps,dir)}finally{
  if(previousSettings===undefined)delete process.env.LINKREADER_AGENT_SETTINGS_FILE;else process.env.LINKREADER_AGENT_SETTINGS_FILE=previousSettings;
  if(previousConnections===undefined)delete process.env.LINKREADER_CONNECTION_SETTINGS_FILE;else process.env.LINKREADER_CONNECTION_SETTINGS_FILE=previousConnections;
  fs.rmSync(dir,{recursive:true,force:true});
 }
}
/** 先真跑一次接通，把模型列表读进来，任务级选择才有可选项。 */
async function connected(id:ConnectionId,deps:ConnectionDependencies){await saveAgentConnection(id,{mode:'api',enabled:true,apiKey:KEY,baseUrl:'https://relay.example/v1'},deps);assert.equal((await testUnifiedConnection(id,deps)).ok,true,`${id} 应该接通`);}

test('任务级模型与推理强度：只接受已读到的模型和四档强度，合并保存且换地址后作废',async()=>fixture(async deps=>{
 await connected('codex',deps);
 const saved=await saveAgentConnection('codex',{tasks:{captionTranslation:{model:'fixture-model',effort:'high'}}},deps);
 assert.deepEqual(getConnectionConfig('codex').tasks,{captionTranslation:{model:'fixture-model',effort:'high'}});
 assert.deepEqual(connectionTaskChoice('codex','captionTranslation'),{model:'fixture-model',effort:'high'});
 assert.equal(connectionTaskChoice('codex','screenEditing'),undefined);
 assert.deepEqual(saved.tasks,{captionTranslation:{model:'fixture-model',effort:'high'}});
 // 第二个任务进来时不能把前一个冲掉。
 await saveAgentConnection('codex',{tasks:{generalEditing:{model:'default',effort:'minimal'}}},deps);
 assert.deepEqual(Object.keys(getConnectionConfig('codex').tasks!).sort(),['captionTranslation','generalEditing']);
 await assert.rejects(saveAgentConnection('codex',{tasks:{captionTranslation:{model:'never-listed',effort:'high'}}},deps),/不在 Codex 已读到的模型列表里/);
 await assert.rejects(saveAgentConnection('codex',{tasks:{captionTranslation:{model:'fixture-model',effort:'xhigh'}}},deps),/推理强度只支持/);
 await assert.rejects(saveAgentConnection('codex',{tasks:{noSuchTask:{model:'fixture-model',effort:'low'}}},deps),/未知任务/);
 assert.deepEqual(Object.keys(getConnectionConfig('codex').tasks!).sort(),['captionTranslation','generalEditing']);
 // 换接口地址就要重新读模型，旧模型的任务级选择不能留下点不动的条目。
 await saveAgentConnection('codex',{baseUrl:'https://second.example/v1'},deps);
 assert.equal(getConnectionConfig('codex').tasks,undefined);
 assert.equal(getConnectionConfig('codex').models.length,0);
}));

test('推理强度只进 OpenAI 兼容请求体：responses 用 reasoning.effort，chat 用 reasoning_effort，Anthropic 不传',async()=>fixture(async deps=>{
 for(const id of ['codex','kimi','claude'] as ConnectionId[])await connected(id,deps);
 const bodies:{url:string;body:any}[]=[];
 deps.fetcher=async(input,init)=>{const url=String(input);if(url.endsWith('/models'))return answer(input,init);bodies.push({url,body:JSON.parse(String(init?.body))});return answer(input,init)};
 await runConnectionText('codex','提示','fixture-model',undefined,deps,'high');
 await runConnectionText('kimi','提示','fixture-model',undefined,deps,'high');
 await runConnectionText('claude','提示','fixture-model',undefined,deps,'high');
 await runConnectionText('codex','提示','fixture-model',undefined,deps,'none');
 await runConnectionText('kimi','提示','fixture-model',undefined,deps,undefined);
 assert.equal(bodies.length,5);
 assert.deepEqual(bodies[0].body.reasoning,{effort:'high'});assert.equal('reasoning_effort' in bodies[0].body,false);
 assert.equal(bodies[1].body.reasoning_effort,'high');assert.equal('reasoning' in bodies[1].body,false);
 assert.equal('reasoning_effort' in bodies[2].body,false);assert.equal('reasoning' in bodies[2].body,false);
 assert.equal('reasoning' in bodies[3].body,false);
 assert.equal('reasoning_effort' in bodies[4].body,false);
 assert.equal(connectionRequestEffort('claude','high'),undefined);
 assert.equal(connectionRequestEffort('kimi','high'),'high');
 assert.equal(connectionRequestEffort('codex','ultra'),undefined);
}));

test('服务端按任务返回生效的模型与强度，Anthropic 与 ACP 命令行如实标注不支持',async()=>fixture(async deps=>{
 const installations=(await import('./agent-installation.ts')).default;const oldDetect=installations.detectAgent;installations.detectAgent=()=>({} as never);
 try{
  await connected('codex',deps);await saveAgentConnection('codex',{tasks:{captionTranslation:{model:'fixture-model',effort:'high'}}},deps);
  const {resolveAgent,cliEffortSupport}=await import('./agent-runtime.ts');
  const settings=defaultAgentSettings();settings.modules.captionTranslation={agent:'codex',model:'default',effort:'minimal'};
  const codexAgent=await resolveAgent('captionTranslation',settings);
  assert.equal(codexAgent.model,'fixture-model');assert.equal(codexAgent.effort,'high');assert.equal(codexAgent.effortUnsupported,undefined);
  // Anthropic 协议不认请求体里的推理强度：如实标注，不静默假成功。
  await connected('claude',deps);
  const claudeAgent=await resolveAgent('captionTranslation',{...settings,modules:{...settings.modules,captionTranslation:{agent:'claude',model:'default',effort:'high'}}});
  assert.equal(claudeAgent.effort,'none');assert.equal(claudeAgent.effortUnsupported,true);
  // ACP 命令行没有该参数；Claude Code 只认固定几档 --effort。
  assert.equal(cliEffortSupport('kimi','high'),false);assert.equal(cliEffortSupport('deepseek','high'),false);
  assert.equal(cliEffortSupport('kimi','none'),true);assert.equal(cliEffortSupport('claude','high'),true);assert.equal(cliEffortSupport('claude','minimal'),false);
 }finally{installations.detectAgent=oldDetect}
}));

test('POST /:id/test 在 API 模式真发一次最小请求，回报字数/耗时/模型，失败走统一 code',async()=>fixture(async()=>{
 const {handleAgentConnectionsApi}=await import('./agent-connections-api.ts');
 const seen:{url:string;body:any}[]=[];let status=200;
 const provider=http.createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;seen.push({url:req.url!,body:raw?JSON.parse(raw):undefined});res.setHeader('Content-Type','application/json');if(status!==200){res.statusCode=status;return res.end(JSON.stringify({error:{message:'denied'}}))}res.end(JSON.stringify(req.url==='/v1/responses'?{id:'resp_fixture',object:'response',status:'completed',output:[{type:'message',content:[{type:'output_text',text:'你好'}]}]}:{data:[{id:'probe-model'}]}))});
 const app=http.createServer((req,res)=>{void handleAgentConnectionsApi(req,res,req.url!.split('/').filter(Boolean),true)});
 await new Promise<void>(resolve=>provider.listen(0,'127.0.0.1',resolve));await new Promise<void>(resolve=>app.listen(0,'127.0.0.1',resolve));
 try{
  const base=`http://127.0.0.1:${(app.address() as any).port}`,baseUrl=`http://127.0.0.1:${(provider.address() as any).port}/v1`;
  const call=async()=>{const response=await fetch(base+'/agent-connections/codex/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({transient:true,apiKey:KEY,baseUrl})});return (await response.json()).result};
  const ok=await call();assert.equal(ok.ok,true);assert.deepEqual(seen.map(item=>item.url),['/v1/models','/v1/responses']);
  assert.deepEqual(seen[1].body,{model:'probe-model',input:'Hi',max_output_tokens:16,store:false});
  assert.equal(ok.probe.model,'probe-model');assert.equal(ok.probe.chars,2);assert.ok(ok.probe.durationMs>=0);
  assert.match(ok.message,/一次最小请求/);
  status=401;const denied=await call();assert.equal(denied.ok,false);assert.equal(denied.code,'credentials');assert.match(denied.error,/密钥|凭据/);
 }finally{provider.closeAllConnections();app.closeAllConnections();await Promise.all([new Promise<void>(resolve=>provider.close(()=>resolve())),new Promise<void>(resolve=>app.close(()=>resolve()))])}
}));

test('复制诊断的文本：密钥不外泄，接口地址只留协议与主机，用户目录折叠成 ~',async()=>fixture(async(deps)=>{
 const {getAgentDiagnostics}=await import('./agent-management.ts');
 await saveAgentConnection('codex',{mode:'api',apiKey:KEY,baseUrl:'https://relay.example.com/secret-path/v1'},deps);
 const diagnostics=getAgentDiagnostics('codex',{home:'/Users/fixture',configured:'/Users/fixture/bin/codex'});
 assert.equal(typeof diagnostics.text,'string');
 assert.match(diagnostics.text,/https:\/\/relay\.example\.com/);
 assert.match(diagnostics.text,/中转站/);
 assert.ok(!diagnostics.text.includes('secret-path'),'接口地址的路径要脱敏');
 assert.ok(!diagnostics.text.includes('/Users/fixture'));
 assert.match(diagnostics.text,/~\/bin\/codex/);
 assert.match(diagnostics.text,/已保存（内容不显示）/);
 assert.ok(!diagnostics.text.includes(KEY));
 const auto=getAgentDiagnostics('codex',{home:'/Users/fixture',env:{}});
 assert.ok(auto.candidates.every(item=>item.status!=='executable'),'假目录里不能有可执行程序');
 assert.ok(!auto.text.includes(os.homedir()),'真实用户目录不应出现在诊断里');
}));