import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {harnessDir} from './test-support/harness.ts';
import {getConnectionConfig,saveAgentConnection,testUnifiedConnection,runConnectionText,connectionRequestEffort,type ConnectionDependencies} from './agent-connections.ts';
import {AGENT_CONNECTION_IDS,CONNECTION_DEFINITIONS,CONNECTION_IDS,connectionDefinition,defaultConnection,type ConnectionId,type ConnectionView} from '../shared/agent-connections.ts';
import {defaultAgentSettings} from '../src/studio/agent-settings.ts';
const KEY='fixture-key-not-real-12345678';
const chatAnswer=()=>Response.json({choices:[{message:{content:'好'}}]});
/** 每个用例一套独立目录：接入配置与 Agent 设置都写到临时目录，绝不碰真实配置。 */
async function fixture(work:(deps:ConnectionDependencies,dir:string)=>Promise<void>){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'opentake-doubao-'));
 const previousConnections=process.env.LINKREADER_CONNECTION_SETTINGS_FILE,previousSettings=process.env.LINKREADER_AGENT_SETTINGS_FILE;
 process.env.LINKREADER_CONNECTION_SETTINGS_FILE=path.join(dir,'connections.json');process.env.LINKREADER_AGENT_SETTINGS_FILE=path.join(dir,'settings.json');
 const keys=new Map<string,string>();
 const deps:ConnectionDependencies={store:{async read(id){return keys.get(id)||''},async write(id,key){keys.set(id,key)},async remove(id){keys.delete(id)}},detect:async()=>undefined};
 try{await work(deps,dir)}finally{
  if(previousConnections===undefined)delete process.env.LINKREADER_CONNECTION_SETTINGS_FILE;else process.env.LINKREADER_CONNECTION_SETTINGS_FILE=previousConnections;
  if(previousSettings===undefined)delete process.env.LINKREADER_AGENT_SETTINGS_FILE;else process.env.LINKREADER_AGENT_SETTINGS_FILE=previousSettings;
  fs.rmSync(dir,{recursive:true,force:true});
 }
}
const declaredModels=()=>connectionDefinition('doubao').defaultModels??[];

test('豆包 · 火山方舟注册为 agent：只有 API 密钥、chat 协议、官方主机与默认模型清单',()=>{
 const definition=connectionDefinition('doubao');
 assert.equal(definition.id,'doubao');
 assert.equal(definition.name,'豆包 · 火山方舟');
 assert.equal(definition.kind,'agent');
 assert.equal(definition.protocol,'chat');
 assert.equal(definition.baseUrl,'https://ark.cn-beijing.volces.com/api/v3');
 assert.deepEqual(definition.hosts,['ark.cn-beijing.volces.com']);
 assert.deepEqual(definition.cliNames,[],'官方没有命令行');
 assert.equal(definition.heavySupported,false);
 assert.match(definition.cliReason||'',/没有提供命令行/);
 assert.match(definition.page,/volcengine\.com/);
 assert.ok((CONNECTION_IDS as readonly string[]).includes('doubao'));
 assert.ok((AGENT_CONNECTION_IDS as readonly string[]).includes('doubao'));
 assert.equal(CONNECTION_DEFINITIONS.filter(item=>item.id==='doubao').length,1);
 // 没有命令行就默认落在 API 密钥这一种接法上。
 assert.equal(defaultConnection('doubao').mode,'api');
 assert.ok(declaredModels().length>=3);
 assert.equal(declaredModels().filter(item=>item.isDefault).length,1);
});

test('豆包：/models 404 时回落到默认清单，来源标注为默认清单且不整体失败',()=>fixture(async deps=>{
 const requests:{path:string;body?:any}[]=[];
 deps.fetcher=async(input,init)=>{
  const url=new URL(String(input));requests.push({path:url.pathname,body:init?.body?JSON.parse(String(init.body)):undefined});
  if(url.pathname.endsWith('/models'))return new Response('',{status:404});
  if(url.pathname.endsWith('/chat/completions'))return chatAnswer();
  throw Error(`不许发别的请求：${url.pathname}`);
 };
 await saveAgentConnection('doubao',{mode:'api',apiKey:KEY},deps);
 const tested=await testUnifiedConnection('doubao',deps);
 assert.equal(tested.ok,true);
 assert.deepEqual(requests.map(item=>item.path),['/api/v3/models','/api/v3/chat/completions']);
 assert.deepEqual(getConnectionConfig('doubao').models.map(model=>model.id),declaredModels().map(model=>model.id));
 assert.match(tested.message,/一次最小请求/);
 assert.match(tested.message,/模型清单来源：默认清单/);
 assert.equal(tested.probe?.model,declaredModels().find(model=>model.isDefault)?.id);
 assert.deepEqual(requests[1].body,{model:declaredModels().find(model=>model.isDefault)?.id,max_tokens:16,messages:[{role:'user',content:'Hi'}]});
}));

test('豆包：模型校验接受远程列表、默认清单与自定义接入点 id，非法 id 被拒',()=>fixture(async deps=>{
 deps.fetcher=async(input,init)=>String(input).endsWith('/models')?Response.json({data:[{id:'ep-20260101-remote'}]}):chatAnswer();
 await saveAgentConnection('doubao',{mode:'api',apiKey:KEY},deps);
 assert.equal((await testUnifiedConnection('doubao',deps)).ok,true);
 assert.deepEqual(getConnectionConfig('doubao').models.map(model=>model.id),['ep-20260101-remote']);
 assert.equal((await saveAgentConnection('doubao',{model:'ep-20260101-remote'},deps)).model,'ep-20260101-remote');
 assert.equal((await saveAgentConnection('doubao',{model:declaredModels()[1].id},deps)).model,declaredModels()[1].id);
 assert.equal((await saveAgentConnection('doubao',{model:'ep-20261212-abcdefg'},deps)).model,'ep-20261212-abcdefg');
 await assert.rejects(saveAgentConnection('doubao',{model:'ep-2024,abc'},deps),/可填模型 id 或接入点 id/);
 await assert.rejects(saveAgentConnection('doubao',{model:'doubao model'},deps));
 assert.equal(getConnectionConfig('doubao').model,'ep-20261212-abcdefg','校验失败的保存不能改坏已存模型');
}));

test('豆包：chat 协议按 reasoning_effort 传推理强度，不传时请求体没有该字段',()=>fixture(async deps=>{
 const bodies:{path:string;body:any}[]=[];
 deps.fetcher=async(input,init)=>{
  const url=new URL(String(input));
  if(url.pathname.endsWith('/models'))return new Response('',{status:404});
  bodies.push({path:url.pathname,body:JSON.parse(String(init?.body))});
  return Response.json({choices:[{message:{content:'答案'}}]});
 };
 await saveAgentConnection('doubao',{mode:'api',apiKey:KEY},deps);
 assert.equal((await testUnifiedConnection('doubao',deps)).ok,true);
 bodies.length=0;
 assert.equal(await runConnectionText('doubao','提示',declaredModels()[1].id,undefined,deps,'high'),'答案');
 assert.equal(await runConnectionText('doubao','提示','default',undefined,deps),'答案');
 assert.equal(bodies.length,2);
 assert.deepEqual(bodies[0].body,{model:declaredModels()[1].id,messages:[{role:'user',content:'提示'}],reasoning_effort:'high'});
 assert.deepEqual(bodies[1].body,{model:declaredModels().find(model=>model.isDefault)?.id,messages:[{role:'user',content:'提示'}]});
 assert.equal(connectionRequestEffort('doubao','high'),'high');
 assert.equal(connectionRequestEffort('doubao','minimal'),'minimal');
 // 四档之外的值不下发，交给运行记录如实标注，而不是硬发一个接口不认的值。
 assert.equal(connectionRequestEffort('doubao','none'),undefined);
 assert.equal(connectionRequestEffort('doubao','xhigh'),undefined);
}));

test('豆包：只填密钥就能做文字轻活，需要本机执行的任务被如实拒绝，强度不支持只标注不报错',()=>fixture(async deps=>{
 deps.fetcher=async input=>String(input).endsWith('/models')?new Response('',{status:404}):chatAnswer();
 await saveAgentConnection('doubao',{mode:'api',apiKey:KEY},deps);
 assert.equal((await testUnifiedConnection('doubao',deps)).ok,true);
 const {resolveAgent}=await import('./agent-runtime.ts');
 const settings=defaultAgentSettings();
 const modules={...settings.modules,captionTranslation:{agent:'doubao' as const,model:'default',effort:'high'},screenEditing:{agent:'doubao' as const,model:'default',effort:'medium'},generalEditing:{agent:'doubao' as const,model:'default',effort:'medium'}};
 const agent=await resolveAgent('captionTranslation',{...settings,modules});
 assert.equal(agent.agent,'doubao');
 assert.equal(agent.method,'api');
 assert.equal(agent.model,declaredModels().find(model=>model.isDefault)?.id,'模型跟随默认清单');
 assert.equal(agent.effort,'high');
 assert.equal(agent.effortUnsupported,undefined);
 const unsupported=await resolveAgent('captionTranslation',{...settings,modules:{...modules,captionTranslation:{agent:'doubao' as const,model:'default',effort:'xhigh'}}});
 assert.equal(unsupported.effort,'none');
 assert.equal(unsupported.effortUnsupported,true,'不支持的强度只标注，不抛错');
 // 需要本机执行的任务（出片、录屏编辑）如实拒绝，不假装 API 密钥能做。
 await assert.rejects(resolveAgent('screenEditing',{...settings,modules}),/待适配/);
 await assert.rejects(resolveAgent('generalEditing',{...settings,modules}),/待适配/);
}));

test('豆包：任务级模型与推理强度沿用 ConnectionConfig.tasks，默认清单里的模型也能存',()=>fixture(async deps=>{
 deps.fetcher=async input=>String(input).endsWith('/models')?new Response('',{status:404}):chatAnswer();
 await saveAgentConnection('doubao',{mode:'api',apiKey:KEY},deps);
 assert.equal((await testUnifiedConnection('doubao',deps)).ok,true);
 const chosen=declaredModels()[2].id;
 await saveAgentConnection('doubao',{tasks:{captionTranslation:{model:chosen,effort:'low'}}},deps);
 assert.deepEqual(getConnectionConfig('doubao').tasks,{captionTranslation:{model:chosen,effort:'low'}});
 const {resolveAgent}=await import('./agent-runtime.ts');
 const settings=defaultAgentSettings();
 const agent=await resolveAgent('captionTranslation',{...settings,modules:{...settings.modules,captionTranslation:{agent:'doubao' as const,model:'default',effort:'high'}}});
 assert.equal(agent.model,chosen,'接入设置里这一行优先于模块默认');
 assert.equal(agent.effort,'low');
}));

const root=fileURLToPath(new URL('../',import.meta.url));
const dialogStub=`export const Dialog=({open,children})=>open?<div role="dialog">{children}</div>:null;export const DialogContent=({children})=><div>{children}</div>;export const DialogTitle=({children})=><h2>{children}</h2>;export const DialogDescription=({children})=><p>{children}</p>;`;
test('豆包接入卡只保留 API 密钥：不渲染命令行选项，模型下拉给出默认清单并可手填接入点 id',async()=>{
 const dir=harnessDir('doubao-connection-ui-');
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost',pretendToBeVisual:true});
 const saved=new Map<string,PropertyDescriptor|undefined>();
 for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,Event:dom.window.Event,CustomEvent:dom.window.CustomEvent,requestAnimationFrame:(fn:()=>void)=>{fn();return 1},IS_REACT_ACT_ENVIRONMENT:true})){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true})}
 let app:any,h:any;
 try{
  const outfile=path.join(dir,'harness.mjs');
  await build({stdin:{contents:`import React,{act} from 'react';import{createRoot}from'react-dom/client';import{ConnectionEditor}from'./src/studio/components/ConnectionSettings';export{React,act,createRoot,ConnectionEditor};`,resolveDir:root,loader:'tsx'},outfile,jsx:'automatic',bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},logLevel:'silent',plugins:[{name:'dialog',setup(plugin){plugin.onResolve({filter:/components\/ui\/dialog$/},()=>({path:'dialog',namespace:'fixture'}));plugin.onLoad({filter:/.*/,namespace:'fixture'},()=>({resolveDir:root,loader:'tsx',contents:dialogStub}))}}]});
  const h2=await import(pathToFileURL(outfile).href);
  h=h2;
  const view=(id:ConnectionId,patch:Partial<ConnectionView>={}):ConnectionView=>({...defaultConnection(id),...connectionDefinition(id),revision:0,cliInstalled:false,connected:false,relay:false,state:'unconfigured',hasKey:false,models:[],cliPath:'',...patch});
  app=h2.createRoot(document.getElementById('root'));
  const render=async(connection:ConnectionView)=>{await h2.act(async()=>{app.render(h2.React.createElement(h2.ConnectionEditor,{connection,onChanged:()=>{}}))})};
  await render(view('doubao',{hasKey:true}));
  const labels=()=>[...document.querySelectorAll('button')].map(button=>button.textContent||'');
  assert.ok(!labels().includes('命令行 · 账号登录'),'没有命令行的接入不再显示命令行选项');
  assert.ok(labels().includes('API 密钥'));
  assert.match(document.body.textContent||'',/火山方舟控制台/);
  assert.ok(document.getElementById('connection-doubao-key'),'只填密钥就够了');
  const select=document.getElementById('connection-doubao-model') as HTMLSelectElement|null;
  assert.ok(select,'模型下拉用默认清单兜底');
  assert.deepEqual([...select!.options].slice(1).map(option=>option.value),declaredModels().map(model=>model.id));
  assert.ok(document.getElementById('connection-doubao-model-custom'),'还能手填模型或接入点 id');
  // 有命令行的接入仍然保留两种接法，别把这条收紧推给它们。
  await render(view('kimi'));
  assert.ok(labels().includes('命令行 · 账号登录'));
 }finally{
  if(app&&h){await h.act(async()=>{app.unmount()});app=null;await new Promise(resolve=>setTimeout(resolve,0))}
  dom.window.close();
  for(const [key,value] of saved){if(value)Object.defineProperty(globalThis,key,value);else delete (globalThis as Record<string,unknown>)[key]}
  fs.rmSync(dir,{recursive:true,force:true});
 }
});