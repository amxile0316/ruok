import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {getConnectionConfig,effectiveConnectionModel,saveAgentConnection,testUnifiedConnection,type ConnectionDependencies} from './agent-connections.ts';
import {connectionDefinition,defaultConnection,isRelay,normalizeConnectionBaseUrl} from '../shared/agent-connections.ts';

const KEY='fixture-key-not-real-12345678';
const chatAnswer=()=>Response.json({choices:[{message:{content:'好'}}]});
const declaredModels=()=>connectionDefinition('qwen').defaultModels??[];

async function fixture(work:(deps:ConnectionDependencies,dir:string)=>Promise<void>){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ruok-qwen-'));
 const previous=process.env.LINKREADER_CONNECTION_SETTINGS_FILE;
 process.env.LINKREADER_CONNECTION_SETTINGS_FILE=path.join(dir,'connections.json');
 const keys=new Map<string,string>();
 const deps:ConnectionDependencies={store:{async read(id){return keys.get(id)||''},async write(id,key){keys.set(id,key)},async remove(id){keys.delete(id)}},detect:async()=>undefined};
 try{await work(deps,dir)}finally{
  if(previous===undefined)delete process.env.LINKREADER_CONNECTION_SETTINGS_FILE;else process.env.LINKREADER_CONNECTION_SETTINGS_FILE=previous;
  fs.rmSync(dir,{recursive:true,force:true});
 }
}

test('Qwen Code：保留命令行出片，同时支持千问 AI 平台 OpenAI 兼容 API（Token Plan 默认地址与模型清单）',()=>{
 const definition=connectionDefinition('qwen');
 assert.equal(definition.protocol,'chat');
 assert.equal(definition.baseUrl,'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1');
 assert.ok(definition.hosts.includes('token-plan.maas.qianwenaiapi.com'));
 assert.ok(definition.hosts.includes('maas.qianwenaiapi.com'));
 assert.ok(definition.hosts.includes('cn-beijing.maas.qianwenaiapi.com'));
 assert.equal(definition.apiReason,undefined,'API 密钥模式不再是待适配');
 assert.equal(definition.acpVerification,'local');
 assert.equal(defaultConnection('qwen').mode,'cli','默认仍走命令行出片');
 assert.equal(isRelay('qwen',definition.baseUrl),false);
 assert.equal(normalizeConnectionBaseUrl('qwen',definition.baseUrl+'/chat/completions'),definition.baseUrl);
 assert.ok(declaredModels().length>=6);
 assert.equal(declaredModels().filter(item=>item.isDefault).length,1);
 assert.equal(declaredModels().find(item=>item.isDefault)?.id,'qwen4-max');
 assert.ok(declaredModels().some(item=>item.id==='qwen3.8-max'));
});

test('Qwen API 密钥：/models 404 回落默认清单，最小请求用 qwen4-max；命令行 default 不被声明清单改写',()=>fixture(async deps=>{
 const requests:{path:string;body?:any}[]=[];
 deps.fetcher=async(input,init)=>{
  const url=new URL(String(input));requests.push({path:url.pathname,body:init?.body?JSON.parse(String(init.body)):undefined});
  if(url.pathname.endsWith('/models'))return new Response('',{status:404});
  if(url.pathname.endsWith('/chat/completions'))return chatAnswer();
  throw Error(`不许发别的请求：${url.pathname}`);
 };
 await saveAgentConnection('qwen',{mode:'api',apiKey:KEY},deps);
 const tested=await testUnifiedConnection('qwen',deps);
 assert.equal(tested.ok,true);
 assert.deepEqual(requests.map(item=>item.path),['/compatible-mode/v1/models','/compatible-mode/v1/chat/completions']);
 assert.deepEqual(getConnectionConfig('qwen').models.map(model=>model.id),declaredModels().map(model=>model.id));
 assert.equal(tested.probe?.model,'qwen4-max');
 assert.deepEqual(requests[1].body,{model:'qwen4-max',max_tokens:16,messages:[{role:'user',content:'Hi'}]});

 // API 模式 default 回落到声明清单的默认模型
 assert.equal(effectiveConnectionModel('qwen'),'qwen4-max');
 // 命令行模式 default 必须原样保留，交给 Qwen Code ACP 自己选（它的会话模型 id 是 qwen4-max(openai)）
 const file=process.env.LINKREADER_CONNECTION_SETTINGS_FILE!;
 fs.writeFileSync(file,JSON.stringify({qwen:{...defaultConnection('qwen'),mode:'cli',enabled:true,connected:true,model:'default'}}));
 assert.equal(getConnectionConfig('qwen').mode,'cli');
 assert.equal(effectiveConnectionModel('qwen'),'default');
}));
