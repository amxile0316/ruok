import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {atomicJsonSync} from '../file-ops.ts';
import {getConnectionConfig,runConnectionToolTurn,type ConnectionDependencies} from '../agent-connections.ts';
import {CONNECTION_IDS,connectionDefinition,type ConnectionId} from '../../shared/agent-connections.ts';
import type {GeneralProject,GeneralSegment} from '../../src/general/general-contract.ts';
import {KIT_DIR,ffmpegPath,fontDirs} from './kit-env.ts';
import {visualCheck,type FrameSampler,type VisualCheck} from './film-visual.ts';
import {snapshotLayers,type Film2} from './layers.ts';
import {fileUrl,findGeneral,updateGeneral} from './store.ts';
import {checkPage,pageHtml,pagePath,type PageSpec} from './film-templates.ts';
/**
 * 内置出片第一版：让已接通的 API 密钥（chat 协议）写 film.json，页面由 film-templates 生成，
 * renderAppFilm 渲染画面、kit 的 film mux 混流出片，最后走 layers.ts 的交付快照存成新版本。
 * 模型的输出一律先过 normalizeFilm2；没通过就把中文报错原样回喂重写，仍不通过就报错、工程目录一个字节都不写。
 */
const exec=promisify(execFile);
const ID=/^[A-Za-z0-9-]{1,48}$/;
const MAX_PAGES=4;
const WORKER=fileURLToPath(new URL('./inline-film-render.ts',import.meta.url));
export type InlineFilmUsage={prompt_tokens:number;completion_tokens:number};
export type InlineFilmResult={videoPath:string;duration:number;segments:GeneralSegment[];usage:InlineFilmUsage;retries:number;version:number;revisionBefore:number;revisionAfter:number;check:VisualCheck};
export type InlineFilmDependencies=ConnectionDependencies&{agent?:ConnectionId;render?:(input:{work:string;media:string})=>Promise<string>;frames?:FrameSampler;ffmpeg?:string};
type Aspect={width:number;height:number};

/** 文字样式和整片效果（kit/web/text-presets.json，通用的一套）。 */
function kitPresets(){
 try{const raw=JSON.parse(fs.readFileSync(path.join(KIT_DIR,'web','text-presets.json'),'utf8')) as {presets?:Record<string,unknown>;finishes?:string[]};return {presets:Object.keys(raw.presets??{}),finishes:raw.finishes?.length?raw.finishes:['none']};}
 catch{return {presets:[] as string[],finishes:['none']};}
}
const kitFilm=async()=>await import(pathToFileURL(path.join(KIT_DIR,'lib','film2.mjs')).href) as {normalizeFilm2:(film:unknown,dir:string,mediaDir?:string)=>Film2};

function systemPrompt(aspect:Aspect,style?:string){
 const {presets}=kitPresets();
 return [
  '你在给一条短视频写分镜文件 film.json。只输出一个 JSON 对象：不要解释，不要 markdown 代码块，不要注释。',
  `version 固定 2；width=${aspect.width}、height=${aspect.height}（偶数像素）；fps 固定 30；ending 固定 "cut"；finish 固定 "none"。`,
  'duration：成片秒数，6–20 之间。',
  'segments：2–4 段，首尾相接、没有空隙也不重叠，合起来正好覆盖 0 到 duration。每段是 {id, name, start, end, transition}。transition 只能是 cut / dissolve / fade / dip-black / dip-white，第一段只能是 cut 或 fade。',
  'picture：每段一个整屏页面，字段只有 {id, start, end, template}，start / end 和那一段一致。页面由我们按 template 生成，你不要写 page、layer、uses。',
  'template：{kind, title, subtitle?, bullets?, accent?}。kind 只能是 headline（只有大标题）/ title-sub（标题＋一行副题）/ bullets（标题＋2–4 条要点）。',
  'title 最多 16 字；subtitle 最多 24 字；bullets 2–4 条、每条最多 18 字；accent 可选，写成 "#rrggbb"。',
  '页面只画大字、副题和要点，不要写字幕；标题要短、是结论，不要把字幕原文再抄一遍。',
  `text：字幕，0–6 条，每段最多 2 条。字段是 {id, start, end, text, role, preset, place, reveal}。role 只能是 caption；preset 只能是 ${presets.join(' / ')||'简洁'}；place 只能是 bottom / top / center / lower-left / lower-right / upper-left / upper-right / left / right；reveal 只能是 none / fade / line / word。每条最多 18 字，要完整落在某一段里，同一条轨上不能重叠。`,
  'footage、voice、music、sfx 必须是空数组 []：这一版不剪素材、不配音。',
  'id 只能用字母、数字和短横线，全片唯一。',
  style?`风格要求：${style}`:'',
  `最小合法样例（结构照抄，数值按上面的规则改）：\n${JSON.stringify({version:2,width:aspect.width,height:aspect.height,fps:30,duration:10,ending:'cut',finish:'none',
   segments:[{id:'s1',name:'开场',start:0,end:5,transition:'cut'},{id:'s2',name:'要点',start:5,end:10,transition:'cut'}],
   picture:[{id:'p1',start:0,end:5,template:{kind:'headline',title:'AI 剪辑来了'}},{id:'p2',start:5,end:10,template:{kind:'bullets',title:'三个变化',bullets:['写一句话就能出片','字幕自动对齐','随时改分轨']}}],
   text:[{id:'t1',start:0.5,end:4.5,text:'这一行是字幕',role:'caption',preset:'简洁',place:'bottom',reveal:'fade'}],
   footage:[],voice:[],music:[],sfx:[]})}`,
 ].filter(Boolean).join('\n');
}

const readyChat=(id:ConnectionId)=>{const config=getConnectionConfig(id),definition=connectionDefinition(id);return definition.kind==='agent'&&definition.protocol==='chat'&&config.enabled&&config.mode==='api'&&config.connected};
/** 没有指定接入时，用第一条已接通的 chat 协议接入。 */
function agentOf(project:GeneralProject,deps:InlineFilmDependencies):ConnectionId{
 const id=deps.agent??project.agent?.agent??CONNECTION_IDS.find(readyChat);
 if(!id)throw Object.assign(Error('请先在设置里接通一个 API 密钥（内置出片只支持 chat 协议）'),{status:412});
 return id;
}

const stripFence=(text:string)=>text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim();

/**
 * 闸门：先查页面参数、把页面写进临时目录，再用 kit 的 normalizeFilm2 强校验（宽高、分段首尾相接、枚举、同轨重叠…）。
 * 全部在临时目录里做，不碰工程目录；返回的是可以直接写进 work/ 的页面和规范化的 film。
 */
async function prepareFilm(raw:unknown,staging:string,mediaDir:string,aspect:Aspect):Promise<{film:Film2;pages:{id:string;html:string}[]}>{
 const film=(raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{}) as Record<string,unknown>;
 const pictures=Array.isArray(film.picture)?film.picture:[];
 const problems:string[]=[];
 if(!pictures.length)problems.push('picture 至少要有 1 个整屏页面（每段一个）');
 if(pictures.length>MAX_PAGES)problems.push(`picture 最多 ${MAX_PAGES} 个整屏页面`);
 const pages:{id:string;html:string}[]=[];
 const picture=pictures.map((item,index)=>{
  const clip=(item??{}) as Record<string,unknown>,spec=clip.template as Partial<PageSpec>|undefined;
  problems.push(...checkPage(spec,`picture[${index}]`));
  const id=String(clip.id??''),known=ID.test(id);
  if(known&&spec&&typeof spec==='object'&&!Array.isArray(spec)&&checkPage(spec).length===0)pages.push({id,html:pageHtml({...spec,kind:spec.kind as PageSpec['kind'],title:String(spec.title??'')})});
  return {...clip,page:known?pagePath(id):'',layer:'full'};
 });
 if(problems.length)throw Error(`页面参数有问题：\n- ${[...new Set(problems)].join('\n- ')}`);
 fs.mkdirSync(path.join(staging,'shots'),{recursive:true});
 for(const page of pages)fs.writeFileSync(path.join(staging,'shots',`${page.id}.html`),page.html);
 const candidate={...film,version:2,width:Number(film.width??aspect.width),height:Number(film.height??aspect.height),fps:Number(film.fps??30),ending:film.ending??'cut',finish:film.finish??'none',picture};
 const {normalizeFilm2}=await kitFilm();
 const normalized=normalizeFilm2(candidate,staging,mediaDir);
 const {presets,finishes}=kitPresets();
 const wrong:string[]=[];
 for(const item of normalized.text)if(presets.length&&!presets.includes(item.preset))wrong.push(`text「${item.id}」的 preset「${item.preset}」不存在，可用：${presets.join('、')}`);
 if(!finishes.includes(normalized.finish))wrong.push(`finish 只能是：${finishes.join(' / ')}`);
 for(const item of normalized.text)if(Array.from(item.text).length>18)wrong.push(`text「${item.id}」有 ${Array.from(item.text).length} 个字，一条字幕最多 18 字`);
 if(wrong.length)throw Error(`film.json 有问题：\n- ${[...new Set(wrong)].join('\n- ')}`);
 return {film:normalized,pages};
}

/** 出片在子进程里跑：CW_WORK / CW_MEDIA 必须在 kit 模块被 import 之前设好。 */
function renderFilm(work:string,media:string):Promise<string>{
 const env:NodeJS.ProcessEnv={...process.env,CW_WORK:work,CW_MEDIA:media,CW_FONT_DIRS:fontDirs().join(path.delimiter),...(process.versions.electron?{ELECTRON_RUN_AS_NODE:'1'}:{})};
 delete env.CW_STYLE;delete env.CW_EXPORT;delete env.CW_NETWORK;
 return new Promise<string>((resolve,reject)=>{
  const child=spawn(process.execPath,['--experimental-strip-types',WORKER,work],{cwd:work,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  let out='',err='';
  child.stdout.setEncoding('utf8');child.stdout.on('data',data=>{out=(out+data).slice(-20000)});
  child.stderr.setEncoding('utf8');child.stderr.on('data',data=>{err=(err+data).slice(-8000)});
  child.once('error',reject);
  child.once('close',code=>{
   const line=out.split('\n').filter(item=>item.startsWith('RESULT:')).at(-1);
   if(code===0&&line){try{const video=String((JSON.parse(line.slice(7)) as {video?:unknown}).video);if(video&&fs.existsSync(video))return resolve(video)}catch{/* 落到下面的报错 */}}
   reject(Error(`出片渲染失败：${(err.trim()||out.trim()||`退出码 ${code}`).split('\n').slice(-6).join(' ')}`));
  });
 });
}

async function deliver(dir:string,project:GeneralProject,film:Film2,source:string,version:number){
 const video=path.join(dir,'versions',`v${version}.mp4`);
 fs.mkdirSync(path.dirname(video),{recursive:true});
 // 交付通道的编码规则（非 H.264 重编一次）；读不了就原样拷过去
 try{await (await import('./runner.ts')).deliverVideo(source,video)}catch{fs.copyFileSync(source,video)}
 const poster=path.join(dir,'versions',`v${version}.jpg`);
 const hasPoster=await exec(ffmpegPath(),['-hide_banner','-loglevel','error','-y','-ss',String(Math.max(0,film.duration/3)),'-i',video,'-frames:v','1','-q:v','2',poster]).then(()=>true).catch(()=>false);
 const layersUrl=await snapshotLayers(dir,version,project.inputs.media,video);
 const stamp=Math.round(fs.statSync(video).mtimeMs);
 const segments:GeneralSegment[]=film.segments.map(segment=>({id:segment.id,name:segment.name,start:segment.start,end:segment.end,transition:segment.transition}));
 updateGeneral(project.id,next=>{
  next.versions.push({n:version,createdAt:new Date().toISOString(),duration:film.duration,segments,
   videoUrl:fileUrl(next.id,path.relative(dir,video),stamp),posterUrl:hasPoster?fileUrl(next.id,path.relative(dir,poster),stamp):'',
   ...(layersUrl?{layersUrl:fileUrl(next.id,layersUrl,stamp)}:{})});
  next.current=version;
 });
 return video;
}

/**
 * 视觉自检：成片之后抽帧看画面有没有硬伤（空白、贴边出画、字幕压到大字）。
 * 只提示不阻断：抽不出帧、判出问题都不回滚这一版，自检结论写进结果和 versions/vN/visual-check.json。
 */
async function selfCheck(dir:string,version:number,source:string,film:Film2,deps:InlineFilmDependencies):Promise<VisualCheck>{
 let check:VisualCheck;
 try{check=await visualCheck(source,film,{sample:deps.frames,ffmpeg:deps.ffmpeg});}
 catch(error){return {frames:0,times:[],issues:[],skipped:`视觉自检没跑起来：${error instanceof Error?error.message:String(error)}`};}
 try{atomicJsonSync(path.join(dir,'versions',`v${version}`,'visual-check.json'),check,{indent:1});}catch{/* 存不下自检结论不影响成片 */}
 return check;
}

export async function runInlineFilm(input:{projectId:string;prompt:string;style?:string;maxRetries?:number},deps:InlineFilmDependencies={}):Promise<InlineFilmResult>{
 const prompt=String(input.prompt??'').trim();
 if(!prompt)throw Object.assign(Error('请先说一句要做什么片'),{status:400});
 if(Array.from(prompt).length>2000)throw Object.assign(Error('指令最多 2000 个字'),{status:400});
 const style=String(input.style??'').trim()||undefined;
 if(style&&Array.from(style).length>200)throw Object.assign(Error('风格说明最多 200 个字'),{status:400});
 const maxRetries=Math.max(0,Math.min(4,Math.floor(input.maxRetries??2)));
 const {dir,project}=findGeneral(input.projectId);
 const agent=agentOf(project,deps);
 const aspect:Aspect=project.settings?.aspect==='9:16'?{width:1080,height:1920}:{width:1920,height:1080};
 const media=path.join(dir,'media'),work=path.join(dir,'work');
 const model=project.agent?.model&&project.agent.model!=='default'?project.agent.model:undefined;
 const usage:InlineFilmUsage={prompt_tokens:0,completion_tokens:0};
 const staging=fs.mkdtempSync(path.join(os.tmpdir(),'inline-film-'));
 let prepared:{film:Film2;pages:{id:string;html:string}[]}|undefined,retries=0,lastError='';
 try{
  const messages:unknown[]=[{role:'system',content:systemPrompt(aspect,style)},{role:'user',content:`要做的事：${prompt}\n请只输出 film.json：一个 JSON 对象。`}];
  for(let attempt=0;attempt<=maxRetries&&!prepared;attempt++){
   retries=attempt;
   const turn=await runConnectionToolTurn(agent,messages,[],{model,deps});
   if(turn.usage){usage.prompt_tokens+=turn.usage.prompt_tokens;usage.completion_tokens+=turn.usage.completion_tokens;}
   const reply=(turn.message??{}) as {content?:unknown};
   const text=typeof reply.content==='string'?reply.content:'';
   let raw:unknown;
   if(!text.trim())lastError='回复里没有 film.json 的内容';
   else{
    try{raw=JSON.parse(stripFence(text))}catch(error){lastError=`返回的不是合法 JSON（${error instanceof Error?error.message:String(error)}），只输出一个 JSON 对象`;}
   }
   if(raw!==undefined){
    try{prepared=await prepareFilm(raw,staging,media,aspect)}catch(error){lastError=error instanceof Error?error.message:String(error);}
   }
   if(!prepared&&lastError&&attempt<maxRetries)messages.push({role:'assistant',content:text},{role:'user',content:`上一次的 film.json 没通过检查：\n${lastError}\n请只输出改好的完整 JSON（不要解释）。`});
  }
 }finally{fs.rmSync(staging,{recursive:true,force:true});}
 if(!prepared)throw Object.assign(Error(`模型写的 film.json 连续 ${maxRetries+1} 次没通过检查，这次没有落盘：\n${lastError}`),{status:502});
 const {film,pages}=prepared;
 fs.mkdirSync(path.join(work,'shots'),{recursive:true});
 for(const page of pages)fs.writeFileSync(path.join(work,'shots',`${page.id}.html`),page.html);
 atomicJsonSync(path.join(work,'film.json'),film,{indent:1});
 const source=deps.render?await deps.render({work,media}):await renderFilm(work,media);
 const version=project.versions.reduce((max,item)=>Math.max(max,item.n),0)+1;
 const videoPath=await deliver(dir,project,film,source,version);
 const check=await selfCheck(dir,version,source,film,deps);
 return {videoPath,duration:film.duration,segments:film.segments.map(({id,name,start,end})=>({id,name,start,end})),usage,retries,version,
  revisionBefore:project.current??0,revisionAfter:version,check};
}