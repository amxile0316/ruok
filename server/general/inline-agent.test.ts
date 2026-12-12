import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {saveAgentConnection,testUnifiedConnection,type ConnectionDependencies} from '../agent-connections.ts';
import {runInlineAgent,type InlineAgentResult} from './inline-agent.ts';
import type {GeneralLayers} from '../../src/general/general-contract.ts';

const KEY='fixture-inline-agent-key-1234';
const at=new Date('2026-01-01T00:00:00.000Z').toISOString();

/** 一版有分轨的工程：一条字幕（t1）+ 一段素材（f1），整片 6 秒。 */
function layersFixture():GeneralLayers {
 return {
  format:'opentake.general.layers',version:1,width:1920,height:1080,fps:30,duration:6,
  segments:[{id:'seg-1',name:'开场',start:0,end:6,transition:'cut'}],ending:'cut',finish:'clean',base:'versions/v1/work',
  timeline:{duration:6,fps:30,playhead:0,tracks:[
   {id:'g-text',name:'文字',kind:'subtitle',order:1,locked:false,hidden:false,muted:false,hiddenInEditor:false,automation:[],clips:[{id:'t1',trackId:'g-text',name:'旧字幕',start:0.5,duration:2,sourceStart:0,volume:1,fadeIn:0,fadeOut:0,text:'旧字幕',params:{role:'caption',preset:'',place:'bottom',reveal:'fade'}}]},
   {id:'g-footage',name:'素材',kind:'video',order:2,locked:false,hidden:false,muted:false,hiddenInEditor:false,automation:[],clips:[{id:'f1',trackId:'g-footage',name:'素材',start:0,duration:3,sourceStart:0,volume:1,fadeIn:0,fadeOut:0,params:{media:'a.mp4',speed:1,reverse:false,fit:'cover',focus:[.5,.5],sound:true}}]},
  ]},
 };
}
type Fixture={dir:string;projectId:string;layersFile:string;editedFile:string;marker:string;original:string;deps:ConnectionDependencies};
async function fixture(work:(value:Fixture)=>Promise<void>){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'inline-agent-')),oldSettings=process.env.LINKREADER_SYSTEM_SETTINGS_FILE,oldConnections=process.env.LINKREADER_CONNECTION_SETTINGS_FILE;
 const projects=path.join(dir,'projects');
 fs.mkdirSync(projects,{recursive:true});
 process.env.LINKREADER_SYSTEM_SETTINGS_FILE=path.join(dir,'system-settings.json');
 process.env.LINKREADER_CONNECTION_SETTINGS_FILE=path.join(dir,'connections.json');
 fs.writeFileSync(process.env.LINKREADER_SYSTEM_SETTINGS_FILE,JSON.stringify({version:1,revision:0,libraries:[projects],cacheRoots:[],backupRoots:[],preferences:{
  paths:{projects,cache:'',exports:'',backups:path.join(dir,'backups')},export:{preset:'quick',container:'mp4',quality:'fast',resolution:'original',revealWhenDone:false},backup:{automatic:false,intervalMinutes:15,keep:5},reserveGB:0,
 }}));
 const projectDir=path.join(projects,'工程A'),versionDir=path.join(projectDir,'versions','v1'),projectId=crypto.randomUUID();
 fs.mkdirSync(versionDir,{recursive:true});
 fs.writeFileSync(path.join(projectDir,'general-project.json'),JSON.stringify({kind:'general',id:projectId,name:'测试片',styleId:'free',createdAt:at,updatedAt:at,current:1,
  settings:{aspect:'16:9',length:30},inputs:{kind:'topic',media:[],text:'',note:''},messages:[],
  versions:[{n:1,createdAt:at,duration:6,videoUrl:'',posterUrl:'',segments:[],layersUrl:'versions/v1/layers.json'}]}));
 const layersFile=path.join(versionDir,'layers.json'),original=JSON.stringify(layersFixture(),null,1);
 fs.writeFileSync(layersFile,original);
 const keys=new Map<string,string>();
 const deps:ConnectionDependencies={store:{async read(id){return keys.get(id)??''},async write(id,key){keys.set(id,key)},async remove(id){keys.delete(id)}},detect:async()=>undefined,fetcher:async(input)=>String(input).endsWith('/models')?Response.json({data:[{id:'fixture-model',is_default:true}]}):Response.json({choices:[{message:{content:'好'}}]})};
 try{
  // 真跑一次连通检查，才会是「已接通的 API 密钥」
  await saveAgentConnection('kimi',{mode:'api',apiKey:KEY,model:'fixture-model'},deps);
  assert.equal((await testUnifiedConnection('kimi',deps)).ok,true);
  await work({dir,projectId,layersFile,editedFile:path.join(versionDir,'edited.json'),marker:path.join(versionDir,'inline-agent.json'),original,deps});
 } finally {
  if(oldSettings===undefined)delete process.env.LINKREADER_SYSTEM_SETTINGS_FILE;else process.env.LINKREADER_SYSTEM_SETTINGS_FILE=oldSettings;
  if(oldConnections===undefined)delete process.env.LINKREADER_CONNECTION_SETTINGS_FILE;else process.env.LINKREADER_CONNECTION_SETTINGS_FILE=oldConnections;
  fs.rmSync(dir,{recursive:true,force:true});
 }
}
const usage={prompt_tokens:10,completion_tokens:3};
/** 假模型的一轮回答：调一个工具。 */
const call=(name:string,args:unknown,id:string)=>({choices:[{message:{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]},finish_reason:'tool_calls'}],usage});
/** 假模型的一轮回答：只说话，收工。 */
const say=(content:string)=>({choices:[{message:{role:'assistant',content},finish_reason:'stop'}],usage});
/** 按顺序回放回答（最后一条会重复），并记下每次请求体，看模型到底收到了什么。 */
function model(turns:unknown[]){
 const requests:Record<string,unknown>[]=[];let index=0;
 const fetcher:typeof fetch=async(_input,init)=>{
  requests.push(JSON.parse(String(init?.body??'{}')) as Record<string,unknown>);
  const turn=turns[Math.min(index,turns.length-1)];
  index+=1;
  return Response.json(turn);
 };
 return {fetcher,requests};
}
const textOf=(layers:GeneralLayers)=>layers.timeline.tracks.find(track=>track.id==='g-text')?.clips[0];

test('内置智能体：先读时间线再改文字，只写回一次',async()=>{
 await fixture(async(value)=>{
  const {fetcher,requests}=model([call('read_timeline',{},'call_1'),call('update_text',{id:'t1',text:'新的开场白'},'call_2'),say('把开场那条字幕改成了新的开场白。')]);
  value.deps.fetcher=fetcher;
  const result=await runInlineAgent({projectId:value.projectId,prompt:'把第一句字幕改成新的开场白'},value.deps);
  assert.equal(result.summary,'把开场那条字幕改成了新的开场白。');
  assert.deepEqual(result.changed,['文字 t1 改成「新的开场白」']);
  assert.equal(result.revisionBefore,0);
  assert.equal(result.revisionAfter,1);
  assert.deepEqual(result.usage,{prompt_tokens:30,completion_tokens:9});
  assert.deepEqual(result.steps.map(step=>[step.step,step.tool,step.ok]),[[1,'read_timeline',true],[2,'update_text',true]]);
  const edited=JSON.parse(fs.readFileSync(value.editedFile,'utf8')) as GeneralLayers;
  assert.equal(textOf(edited)?.text,'新的开场白');
  assert.equal(textOf(edited)?.name,'新的开场白');
  assert.equal(textOf(edited)?.start,0.5,'时间字段保持不变');
  assert.equal((JSON.parse(fs.readFileSync(value.marker,'utf8')) as {revision:number}).revision,1,'revision 只增一次');
  const tool=(requests[1].messages as {role:string;content:string}[]).find(message=>message.role==='tool');
  assert.match(tool!.content,/旧字幕/,'模型真的收到了 read_timeline 的结果');
  assert.ok(requests.every(request=>!('temperature' in request)),'不传 temperature');
 });
});

test('内置智能体：由代码统计字数，超限拒绝并写明还差几个字，模型重试后成功',async()=>{
 await fixture(async(value)=>{
  const {fetcher}=model([call('update_text',{id:'t1',text:'一二三四五六七八九十'},'call_1'),call('update_text',{id:'t1',text:'短句'},'call_2'),say('已经缩到 5 个字以内。')]);
  value.deps.fetcher=fetcher;
  const result=await runInlineAgent({projectId:value.projectId,prompt:'把字幕缩短到 5 个字以内',maxChars:5},value.deps);
  assert.equal(result.steps[0].ok,false);
  assert.match(result.steps[0].error!,/10 个字/);
  assert.match(result.steps[0].error!,/再删 5 个字/);
  assert.equal(result.steps[1].ok,true);
  assert.deepEqual(result.changed,['文字 t1 改成「短句」']);
  assert.equal(textOf(JSON.parse(fs.readFileSync(value.editedFile,'utf8')) as GeneralLayers)?.text,'短句');
  assert.equal(result.revisionAfter,1);
 });
});

test('内置智能体：非法 id 与越界时间被拒，磁盘一个字节都不变',async()=>{
 await fixture(async(value)=>{
  const {fetcher}=model([call('update_text',{id:'nope',text:'乱改'},'call_1'),call('adjust_clip',{id:'t1',start:5,end:9},'call_2'),say('这两处都改不了。')]);
  value.deps.fetcher=fetcher;
  const result=await runInlineAgent({projectId:value.projectId,prompt:'改一下第一句和它的时间'},value.deps);
  assert.deepEqual(result.changed,[]);
  assert.deepEqual(result.steps.map(step=>step.ok),[false,false]);
  assert.match(result.steps[0].error!,/没有 id 为 nope/);
  assert.match(result.steps[1].error!,/0–6 秒/);
  assert.equal(result.revisionBefore,0);
  assert.equal(result.revisionAfter,0);
  assert.equal(fs.existsSync(value.editedFile),false);
  assert.equal(fs.existsSync(value.marker),false);
  assert.equal(fs.readFileSync(value.layersFile,'utf8'),value.original);
 });
});

test('内置智能体：超过 6 步还没收敛就放弃，不写盘',async()=>{
 await fixture(async(value)=>{
  const {fetcher}=model([call('read_timeline',{},'call_1')]);
  value.deps.fetcher=fetcher;
  await assert.rejects(runInlineAgent({projectId:value.projectId,prompt:'一直读时间线'},value.deps),/6 步还没给出结论/);
  assert.equal(fs.existsSync(value.editedFile),false);
  assert.equal(fs.readFileSync(value.layersFile,'utf8'),value.original);
 });
});

test('内置智能体：非 chat 协议（Codex 的 responses）直接拒绝',async()=>{
 await fixture(async(value)=>{
  await assert.rejects(runInlineAgent({projectId:value.projectId,prompt:'改一下'},{...value.deps,agent:'codex'}),/第一版内置智能体只支持 chat 协议接入/);
  assert.equal(fs.existsSync(value.editedFile),false);
 });
});

test('内置智能体：没有接通 API 密钥时提示先接通，不动工程',async()=>{
 await fixture(async(value)=>{
  value.deps.store={async read(){return ''},async write(){},async remove(){}};
  await assert.rejects(runInlineAgent({projectId:value.projectId,prompt:'改一下'},{...value.deps,agent:'minimax'}),/请先接通 API 密钥/);
  assert.equal(fs.existsSync(value.editedFile),false);
 });
});

test('内置智能体：模型的结尾没有说明时给出兜底文案',async()=>{
 await fixture(async(value)=>{
  const {fetcher}=model([call('adjust_clip',{id:'t1',start:1},'call_1'),{choices:[{message:{role:'assistant',content:''},finish_reason:'stop'}],usage}]);
  value.deps.fetcher=fetcher;
  const result=await runInlineAgent({projectId:value.projectId,prompt:'把第一句往后挪半秒'},value.deps);
  assert.equal(result.summary,'模型改完了，没有给出说明');
  assert.deepEqual(result.changed,['片段 t1 改成 1–2.5 秒']);
  assert.equal(result.revisionAfter,1);
 });
});

const resultShape=(result:InlineAgentResult)=>[result.summary,result.changed.length,result.steps.length,result.revisionBefore,result.revisionAfter];
test('内置智能体：返回结构稳定',async()=>{
 await fixture(async(value)=>{
  const {fetcher}=model([say('什么都没改。')]);
  value.deps.fetcher=fetcher;
  const result=await runInlineAgent({projectId:value.projectId,prompt:'看看就好'},value.deps);
  assert.deepEqual(resultShape(result),['什么都没改。',0,0,0,0]);
  assert.deepEqual(result.usage,{prompt_tokens:10,completion_tokens:3});
 });
});