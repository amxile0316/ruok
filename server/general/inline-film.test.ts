import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {saveAgentConnection,testUnifiedConnection,type ConnectionDependencies} from '../agent-connections.ts';
import {runInlineFilm,type InlineFilmDependencies} from './inline-film.ts';
import {checkPage,pageHtml,pagePath,type PageSpec} from './film-templates.ts';
import type {GeneralLayers} from '../../src/general/general-contract.ts';

const KEY='fixture-inline-film-key-1234';
const at=new Date('2026-01-01T00:00:00.000Z').toISOString();
/** 一份合法的 film.json：两段、两个整屏页面、一条字幕。 */
const film=(over:Record<string,unknown>={})=>({
 version:2,width:1920,height:1080,fps:30,duration:10,ending:'cut',finish:'none',
 segments:[{id:'s1',name:'开场',start:0,end:5,transition:'cut'},{id:'s2',name:'要点',start:5,end:10,transition:'cut'}],
 picture:[{id:'p1',start:0,end:5,template:{kind:'headline',title:'AI 剪辑来了'}},{id:'p2',start:5,end:10,template:{kind:'title-sub',title:'三个变化',subtitle:'一句话就能出片'}}],
 text:[{id:'t1',start:0.4,end:4.4,text:'这一行是字幕',role:'caption',preset:'简洁',place:'bottom',reveal:'fade'}],
 footage:[],voice:[],music:[],sfx:[],...over,
});
const usage={prompt_tokens:11,completion_tokens:7};
const say=(content:string)=>({choices:[{message:{role:'assistant',content},finish_reason:'stop'}],usage});
/** 造一帧灰度图：背景近黑、块里近白，和出片页面同一套明暗。 */
const frame=(width:number,height:number,blocks:{top:number;bottom:number;left:number;right:number}[])=>{const pixels=Buffer.alloc(width*height,20);for(const block of blocks)for(let y=block.top;y<=block.bottom;y+=1)for(let x=block.left;x<=block.right;x+=1)pixels[y*width+x]=240;return {width,height,pixels};};
/** 按顺序回放回答（最后一条会重复），并记下每次请求体。 */
function model(turns:unknown[]){
 const requests:Record<string,unknown>[]=[];
 let index=0;
 const fetcher:typeof fetch=async(_input,init)=>{
  requests.push(JSON.parse(String(init?.body??'{}')) as Record<string,unknown>);
  const turn=turns[Math.min(index,turns.length-1)];
  index+=1;
  return Response.json(turn);
 };
 return {fetcher,requests};
}
type Fixture={dir:string;projectId:string;work:string;projectFile:string;original:string;deps:InlineFilmDependencies};
async function fixture(run:(value:Fixture)=>Promise<void>){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'inline-film-test-'));
 const oldSettings=process.env.LINKREADER_SYSTEM_SETTINGS_FILE,oldConnections=process.env.LINKREADER_CONNECTION_SETTINGS_FILE;
 const projects=path.join(dir,'projects');
 fs.mkdirSync(projects,{recursive:true});
 process.env.LINKREADER_SYSTEM_SETTINGS_FILE=path.join(dir,'system-settings.json');
 process.env.LINKREADER_CONNECTION_SETTINGS_FILE=path.join(dir,'connections.json');
 fs.writeFileSync(process.env.LINKREADER_SYSTEM_SETTINGS_FILE,JSON.stringify({version:1,revision:0,libraries:[projects],cacheRoots:[],backupRoots:[],preferences:{
  paths:{projects,cache:'',exports:'',backups:path.join(dir,'backups')},export:{preset:'quick',container:'mp4',quality:'fast',resolution:'original',revealWhenDone:false},backup:{automatic:false,intervalMinutes:15,keep:5},reserveGB:0,
 }}));
 const projectDir=path.join(projects,'工程A'),projectId=crypto.randomUUID(),work=path.join(projectDir,'work');
 fs.mkdirSync(work,{recursive:true});
 const projectFile=path.join(projectDir,'general-project.json');
 const original=JSON.stringify({kind:'general',id:projectId,name:'内置出片',styleId:'free',createdAt:at,updatedAt:at,
  settings:{aspect:'16:9',length:30},inputs:{kind:'topic',media:[],text:'',note:''},messages:[],versions:[]});
 fs.writeFileSync(projectFile,original);
 const keys=new Map<string,string>();
 const deps:InlineFilmDependencies={store:{async read(id){return keys.get(id)??''},async write(id,key){keys.set(id,key)},async remove(id){keys.delete(id)}},detect:async()=>undefined,
  fetcher:async input=>String(input).endsWith('/models')?Response.json({data:[{id:'fixture-model',is_default:true}]}):Response.json(say('好')),
  // 抽帧走注入：用例不碰真 ffmpeg，画面给一块干净的大字
  frames:async()=>frame(360,360,[{top:100,bottom:160,left:60,right:300}]),
  render:async({work:folder})=>{const file=path.join(folder,'out.mp4');fs.writeFileSync(file,'stub');return file}};
 try{
  await saveAgentConnection('kimi',{mode:'api',apiKey:KEY,model:'fixture-model'},deps);
  assert.equal((await testUnifiedConnection('kimi',deps)).ok,true);
  await run({dir:projectDir,projectId,work,projectFile,original,deps});
 } finally {
  if(oldSettings===undefined)delete process.env.LINKREADER_SYSTEM_SETTINGS_FILE;else process.env.LINKREADER_SYSTEM_SETTINGS_FILE=oldSettings;
  if(oldConnections===undefined)delete process.env.LINKREADER_CONNECTION_SETTINGS_FILE;else process.env.LINKREADER_CONNECTION_SETTINGS_FILE=oldConnections;
  fs.rmSync(dir,{recursive:true,force:true});
 }
}
const readProject=(file:string)=>JSON.parse(fs.readFileSync(file,'utf8')) as {current?:number;versions:{n:number;duration:number;videoUrl:string;posterUrl:string;layersUrl?:string}[]};

test('内置出片：一次合法输出就渲染并交付，版本目录与 layersUrl 正确',async()=>{
 await fixture(async value=>{
  const {fetcher,requests}=model([say(JSON.stringify(film()))]);
  value.deps.fetcher=fetcher;
  let rendered='';
  value.deps.render=async({work})=>{rendered=work;const file=path.join(work,'out.mp4');fs.writeFileSync(file,'stub');return file};
  const result=await runInlineFilm({projectId:value.projectId,prompt:'做一条 10 秒的 AI 剪辑开场'},value.deps);
  assert.equal(result.retries,0);
  assert.equal(result.version,1);
  assert.equal(result.duration,10);
  assert.deepEqual(result.segments.map(item=>[item.id,item.start,item.end]),[['s1',0,5],['s2',5,10]]);
  assert.deepEqual(result.usage,{prompt_tokens:11,completion_tokens:7});
  assert.equal(rendered,value.work,'渲染看到的是工程的 work 目录');
  // work/ 里真的写好了 film.json 和两个页面
  const written=JSON.parse(fs.readFileSync(path.join(value.work,'film.json'),'utf8')) as {version:number;picture:{page:string;layer:string}[]};
  assert.equal(written.version,2);
  assert.deepEqual(written.picture.map(item=>[item.page,item.layer]),[['shots/p1.html','full'],['shots/p2.html','full']]);
  assert.match(fs.readFileSync(path.join(value.work,'shots','p1.html'),'utf8'),/window\.shot/);
  // 交付快照：versions/v1/work + versions/v1/layers.json + versions/v1.mp4
  assert.equal(fs.existsSync(path.join(value.dir,'versions','v1.mp4')),true);
  assert.equal(fs.existsSync(path.join(value.dir,'versions','v1','work','film.json')),true);
  assert.equal(fs.existsSync(path.join(value.dir,'versions','v1','work','shots','p1.html')),true);
  const layers=JSON.parse(fs.readFileSync(path.join(value.dir,'versions','v1','layers.json'),'utf8')) as GeneralLayers;
  assert.equal(layers.base,'versions/v1/work');
  assert.deepEqual(layers.timeline.tracks.find(track=>track.id==='g-page')?.clips.map(clip=>clip.params.page),['shots/p1.html','shots/p2.html']);
  const project=readProject(value.projectFile);
  assert.equal(project.current,1);
  assert.equal(project.versions.length,1);
  assert.match(project.versions[0].layersUrl!,/\/versions\/v1\/layers\.json\?v=\d+$/);
  assert.match(project.versions[0].videoUrl,/\/versions\/v1\.mp4\?v=\d+$/);
  assert.equal(result.revisionBefore,0);
  assert.equal(result.revisionAfter,1);
  // 视觉自检：干净画面不出问题，结论跟着版本一起落盘
  assert.ok(result.check.frames>=3,'抽 3–5 帧');
  assert.deepEqual(result.check.issues,[]);
  assert.equal(result.check.skipped,undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(value.dir,'versions','v1','visual-check.json'),'utf8')),result.check);
  assert.equal(requests.length,1);
  const sent=requests[0].messages as {role:string;content:string}[];
  assert.equal(sent[0].role,'system');
  assert.match(sent[0].content,/只输出一个 JSON 对象/);
  assert.ok(requests.every(request=>!('temperature' in request)),'不传 temperature');
 });
});

test('内置出片：枚举写错就把中文报错回喂，第二次合法后成功，retries 记 1',async()=>{
 await fixture(async value=>{
  const broken=film({text:[{id:'t1',start:0.4,end:4.4,text:'这一行是字幕',role:'caption',preset:'花哨',place:'bottom',reveal:'fade'}]});
  const {fetcher,requests}=model([say(JSON.stringify(broken)),say(JSON.stringify(film()))]);
  value.deps.fetcher=fetcher;
  const result=await runInlineFilm({projectId:value.projectId,prompt:'做一条 10 秒的片子'},value.deps);
  assert.equal(result.retries,1);
  assert.equal(requests.length,2);
  const retry=(requests[1].messages as {role:string;content:string}[]).filter(message=>message.role==='user');
  assert.equal(retry.length,2);
  assert.match(retry[1].content,/preset/,'回喂的是中文报错原文');
  assert.match(retry[1].content,/简洁/);
  assert.equal(readProject(value.projectFile).versions.length,1);
 });
});

test('内置出片：分段不连续时一直不过，超过重试上限就抛中文错误，工程目录零写入',async()=>{
 await fixture(async value=>{
  const gap=film({segments:[{id:'s1',name:'开场',start:0,end:5,transition:'cut'},{id:'s2',name:'要点',start:6,end:10,transition:'cut'}]});
  const {fetcher,requests}=model([say(JSON.stringify(gap))]);
  value.deps.fetcher=fetcher;
  await assert.rejects(runInlineFilm({projectId:value.projectId,prompt:'做一条 10 秒的片子'},value.deps),/连续 3 次没通过检查/);
  assert.equal(requests.length,3,'默认重试 2 轮');
  const last=(requests[2].messages as {role:string;content:string}[]).at(-1);
  assert.match(last!.content,/要从 5 秒开始/);
  assert.equal(fs.existsSync(path.join(value.work,'film.json')),false);
  assert.equal(fs.existsSync(path.join(value.work,'shots')),false);
  assert.equal(fs.existsSync(path.join(value.dir,'versions')),false);
  assert.equal(fs.readFileSync(value.projectFile,'utf8'),value.original);
 });
});

test('内置出片：三种版式的页面确定、都设置 window.shot，且不写字幕',()=>{
 const pages:PageSpec[]=[
  {kind:'headline',title:'AI 剪辑来了'},
  {kind:'title-sub',title:'三个变化',subtitle:'一句话就能出片',accent:'#FFD23F'},
  {kind:'bullets',title:'三个变化',bullets:['写一句话就能出片','字幕自动对齐','随时改分轨']},
 ];
 for(const spec of pages){
  const once=pageHtml(spec),twice=pageHtml({...spec});
  assert.equal(once,twice,'同样的参数产出同样的字节');
  assert.match(once,/^<!doctype html>/);
  assert.match(once,/import \{seg,eo\} from '\/_kit\/lib\.js'/);
  assert.match(once,/window\.shot=\{ready:/);
  assert.match(once,/frame\(t\)\{draw\(t\)\}/);
  assert.match(once,/background:var\(--bg\)/);
  assert.match(once,/data-edit="title"/);
  assert.equal(checkPage(spec).length,0);
 }
 assert.match(pageHtml(pages[1]),/data-edit="subtitle"/);
 assert.match(pageHtml(pages[2]),/data-edit="bullet-3"/);
 assert.equal((pageHtml(pages[2]).match(/<li /g)??[]).length,3);
 assert.equal(pagePath('p1'),'shots/p1.html');
 // 字幕只走 text 轨：页面里不该出现字幕的渲染调用
 assert.doesNotMatch(pageHtml(pages[0]),/renderTextLayer/);
 assert.match(checkPage({kind:'bullets',title:'标题',bullets:['一条']}).join(),/2–4 条/);
 assert.match(checkPage({kind:'headline',title:''}).join(),/title 是空的/);
});

test('内置出片：视觉自检判出字幕压到大字，只给结论，照常交付这一版',async()=>{
 await fixture(async value=>{
  value.deps.fetcher=model([say(JSON.stringify(film()))]).fetcher;
  // 字幕底边落在基线 325 上，但这一块从 180 长到 325：字幕和大字连成一片
  value.deps.frames=async()=>frame(360,360,[{top:180,bottom:325,left:60,right:300}]);
  const result=await runInlineFilm({projectId:value.projectId,prompt:'做一条 10 秒的片子'},value.deps);
  assert.ok(result.check.issues.length>=1);
  assert.equal(result.check.issues[0].kind,'overlap');
  assert.match(result.check.issues[0].detail,/连成一片/);
  // 不回滚、不重出：成片与版本都在
  assert.equal(fs.existsSync(path.join(value.dir,'versions','v1.mp4')),true);
  assert.equal(readProject(value.projectFile).versions.length,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(value.dir,'versions','v1','visual-check.json'),'utf8')),result.check);
 });
});

test('内置出片：抽帧失败也只给中文原因，不影响出片',async()=>{
 await fixture(async value=>{
  value.deps.fetcher=model([say(JSON.stringify(film()))]).fetcher;
  value.deps.frames=async()=>{throw Error('没有可用的 ffmpeg')};
  const result=await runInlineFilm({projectId:value.projectId,prompt:'做一条 10 秒的片子'},value.deps);
  assert.equal(result.check.frames,0);
  assert.deepEqual(result.check.issues,[]);
  assert.match(result.check.skipped!,/抽帧失败/);
  assert.match(result.check.skipped!,/没有可用的 ffmpeg/);
  assert.equal(fs.existsSync(path.join(value.dir,'versions','v1.mp4')),true);
  assert.equal(readProject(value.projectFile).versions.length,1);
 });
});