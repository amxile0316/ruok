import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {atomicJsonSync} from '../file-ops.ts';
import {getConnectionConfig,runConnectionToolTurn,type ConnectionDependencies} from '../agent-connections.ts';
import {CONNECTION_IDS,connectionDefinition,type ConnectionId} from '../../shared/agent-connections.ts';
import type {GeneralProject} from '../../src/general/general-contract.ts';
import {findGeneral} from './store.ts';
import {layersToFilm,readGeneralLayers,saveEdited} from './layers.ts';
/**
 * 内置智能体第一版：用已接通的 API 密钥（chat 协议）让模型直接改工程。
 * 载入当前版本的 timeline 并转成 film 结构，所有修改只落在内存副本上，全部步骤成功后才一次性写回。
 * 模型自述的字数不可信：字数一律由这里按实际文字统计并校验。
 */
const MAX_STEPS=6;
const MIN_CLIP=0.3;
const chars=(text:string)=>Array.from(text).length;
const round=(value:number)=>Math.round(value*1000)/1000;
const clipName=(text:string)=>text.replace(/[{}]/g,'').split('\n')[0];
const TOOLS=[
 {type:'function',function:{name:'read_timeline',description:'读当前时间线：场次（segments）与文字条（text），含 id、起止时间与字数',parameters:{type:'object',properties:{},required:[],additionalProperties:false}}},
 {type:'function',function:{name:'update_text',description:'改写一条文字的文字内容；时间与样式保持不变',parameters:{type:'object',properties:{id:{type:'string',description:'文字条的 id（来自 read_timeline 的 text）'},text:{type:'string',description:'新的文字，段落用换行分开'}},required:['id','text'],additionalProperties:false}}},
 {type:'function',function:{name:'adjust_clip',description:'调整一个片段的起止时间（秒）',parameters:{type:'object',properties:{id:{type:'string',description:'片段 id'},start:{type:'number',description:'新的开始时间（秒）'},end:{type:'number',description:'新的结束时间（秒）'}},required:['id'],additionalProperties:false}}},
];
const toolCallSchema=z.object({id:z.string().optional(),type:z.string().optional(),function:z.object({name:z.string(),arguments:z.string().optional()}).optional()});
export type InlineAgentStep={step:number;tool:string;args:unknown;ok:boolean;error?:string};
export type InlineAgentUsage={prompt_tokens:number;completion_tokens:number};
export type InlineAgentResult={summary:string;changed:string[];steps:InlineAgentStep[];usage:InlineAgentUsage;revisionBefore:number;revisionAfter:number};
export type InlineAgentDependencies=ConnectionDependencies&{agent?:ConnectionId};
/** 这一版能不能改：有分轨的版本才会被页面当成可编辑时间线。 */
function editableVersion(project:GeneralProject){
 const versions=project.versions.filter(item=>item.layersUrl);
 const version=versions.find(item=>item.n===project.current)??versions.at(-1);
 if(!version)throw Object.assign(Error('这个工程还没有可以编辑的分轨，请先出片'),{status:409});
 return version;
}
const readyChat=(id:ConnectionId)=>{const config=getConnectionConfig(id);return connectionDefinition(id).kind==='agent'&&connectionDefinition(id).protocol==='chat'&&config.enabled&&config.mode==='api'&&config.connected;};
/** 引擎没有指定接入时，用第一条已接通的 chat 协议接入。 */
function agentOf(project:GeneralProject,deps:InlineAgentDependencies){
 const id=deps.agent??project.agent?.agent??CONNECTION_IDS.find(readyChat);
 if(!id)throw Object.assign(Error('请先在设置里接通一个 API 密钥（第一版内置智能体只支持 chat 协议）'),{status:412});
 return id;
}
const markerOf=(dir:string,n:number)=>path.join(dir,'versions',`v${n}`,'inline-agent.json');
function readRevision(file:string){
 try{const value=JSON.parse(fs.readFileSync(file,'utf8')) as {revision?:unknown};return typeof value.revision==='number'&&Number.isSafeInteger(value.revision)&&value.revision>=0?value.revision:0}catch{return 0}
}
function systemPrompt(maxChars?:number){
 return [
  '你在改一个视频工程的时间线。先用 read_timeline 拿到真实的 id，再 update_text 改文字或 adjust_clip 改时间，不要猜 id。',
  maxChars===undefined?'字数以工具统计为准，不要自己数。':`每条文字最多 ${maxChars} 个字；超了工具会拒绝并说明超了几个字，删够再提交。字数以工具统计为准，不要自己数。`,
  '改完用一两句中文说明改了什么。',
 ].join('\n');
}
/**
 * 跑一轮内置智能体：模型调工具改内存里的 timeline，全部步骤成功后才写回这一版的 edited.json。
 * 任何一步失败或 6 步还没收敛都不写盘，磁盘保持原样。
 */
export async function runInlineAgent(input:{projectId:string;prompt:string;maxChars?:number},deps:InlineAgentDependencies={}):Promise<InlineAgentResult>{
 const prompt=String(input.prompt??'').trim();
 if(!prompt)throw Object.assign(Error('请先说一句要改什么'),{status:400});
 const maxChars=input.maxChars===undefined?undefined:Math.floor(input.maxChars);
 const {dir,project}=findGeneral(input.projectId);
 const id=agentOf(project,deps);
 const version=editableVersion(project);
 const {layers}=readGeneralLayers(project.id,version.n);
 // 模型看到的 film 结构；文字与时间的改动都写在这个内存副本和 layers 上，磁盘不动
 const film=layersToFilm(layers);
 const clips=new Map(layers.timeline.tracks.flatMap(track=>track.clips.map(clip=>[clip.id,clip] as const)));
 const total=round(layers.timeline.duration);
 const marker=markerOf(dir,version.n),revisionBefore=readRevision(marker);
 const model=project.agent?.model&&project.agent.model!=='default'?project.agent.model:undefined;
 const steps:InlineAgentStep[]=[],changed:string[]=[],usage:InlineAgentUsage={prompt_tokens:0,completion_tokens:0};
 const messages:unknown[]=[{role:'system',content:systemPrompt(maxChars)},{role:'user',content:prompt}];
 let summary='',finished=false;
 const view=()=>({segments:film.segments.map(item=>({id:item.id,start:round(item.start),end:round(item.end),name:item.name})),text:film.text.map(item=>({id:item.id,start:round(item.start),end:round(item.end),text:item.text,chars:chars(item.text)}))});
 const updateText=(args:{id:string;text:string})=>{
  const item=film.text.find(entry=>entry.id===args.id),clip=clips.get(args.id);
  if(!item||!clip)return {args,result:{ok:false,error:`没有 id 为 ${args.id} 的文字条；先用 read_timeline 取 id`}};
  const text=args.text.trim();
  if(!text)return {args,result:{ok:false,error:'文字不能为空'}};
  if(/[\u0000-\u0009\u000b-\u001f\u007f]/.test(text))return {args,result:{ok:false,error:'文字里不能有换行以外的控制字符'}};
  const count=chars(text);
  if(maxChars!==undefined&&count>maxChars)return {args,result:{ok:false,error:`这条文字实际 ${count} 个字，超过上限 ${maxChars} 字，请再删 ${count-maxChars} 个字后重试`}};
  item.text=text;clip.text=text;clip.name=clipName(text);
  return {args,result:{ok:true,id:clip.id,chars:count},changed:`文字 ${clip.id} 改成「${clip.name}」`};
 };
 const adjustClip=(args:{id:string;start?:number;end?:number})=>{
  const clip=clips.get(args.id);
  if(!clip)return {args,result:{ok:false,error:`没有 id 为 ${args.id} 的片段；先用 read_timeline 取 id`}};
  if(args.start===undefined&&args.end===undefined)return {args,result:{ok:false,error:'start 和 end 至少给一个'}};
  const from=args.start===undefined?clip.start:args.start,to=args.end===undefined?clip.start+clip.duration:args.end;
  if(!Number.isFinite(from)||!Number.isFinite(to))return {args,result:{ok:false,error:'start 和 end 必须是秒数'}};
  const start=round(from),end=round(to),length=round(end-start);
  if(length<MIN_CLIP)return {args,result:{ok:false,error:`片段最短 ${MIN_CLIP} 秒，现在 start=${start}、end=${end} 只有 ${length} 秒`}};
  if(start<0||end>total)return {args,result:{ok:false,error:`时间要在整片 0–${total} 秒内，现在 start=${start}、end=${end}`}};
  clip.start=start;clip.duration=length;
  const item=[...film.picture,...film.footage,...film.text].find(entry=>entry.id===clip.id);
  if(item){item.start=start;item.end=end;}
  return {args,result:{ok:true,id:clip.id,start,end},changed:`片段 ${clip.id} 改成 ${start}–${end} 秒`};
 };
 const runTool=(name:string,raw:string|undefined):{args:unknown;result:Record<string,unknown>;changed?:string}=>{
  let args:unknown={};
  if(raw){try{args=JSON.parse(raw)}catch{return {args:raw,result:{ok:false,error:'参数不是合法 JSON'}}}}
  if(name==='read_timeline')return {args,result:{ok:true,...view()}};
  if(name==='update_text'){
   const parsed=z.object({id:z.string(),text:z.string()}).safeParse(args);
   return parsed.success?updateText(parsed.data):{args,result:{ok:false,error:'参数不对：需要 {"id":"文字条的 id","text":"新的文字"}'}};
  }
  if(name==='adjust_clip'){
   const parsed=z.object({id:z.string(),start:z.number().optional(),end:z.number().optional()}).safeParse(args);
   return parsed.success?adjustClip(parsed.data):{args,result:{ok:false,error:'参数不对：需要 {"id":"片段 id","start":秒,"end":秒}'}};
  }
  return {args,result:{ok:false,error:`没有这个工具：${name||'(空)'}`}};
 };
 for(let step=1;step<=MAX_STEPS;step++){
  const turn=await runConnectionToolTurn(id,messages,TOOLS,{model,deps});
  if(turn.usage){usage.prompt_tokens+=turn.usage.prompt_tokens;usage.completion_tokens+=turn.usage.completion_tokens;}
  const reply=z.object({content:z.string().nullish(),tool_calls:z.array(toolCallSchema).nullish()}).parse(turn.message??{});
  const calls=reply.tool_calls??[];
  messages.push({role:'assistant',content:reply.content??'',...(calls.length?{tool_calls:calls}:{})});
  if(!calls.length){summary=(reply.content??'').trim()||'模型改完了，没有给出说明';finished=true;break;}
  for(const call of calls){
   const name=call.function?.name??'';
   const applied=runTool(name,call.function?.arguments);
   const ok=applied.result.ok===true;
   if(applied.changed)changed.push(applied.changed);
   steps.push({step,tool:name,args:applied.args,ok,...(ok?{}:{error:String(applied.result.error??'工具调用失败')})});
   messages.push({role:'tool',tool_call_id:call.id??`call_${step}_${steps.length}`,content:JSON.stringify(applied.result)});
  }
 }
 if(!finished)throw Error(`模型改了 ${MAX_STEPS} 步还没给出结论，这次没有写回工程`);
 if(!changed.length)return {summary,changed,steps,usage,revisionBefore,revisionAfter:revisionBefore};
 saveEdited(project.id,version.n,layers);
 const revisionAfter=revisionBefore+1;
 atomicJsonSync(marker,{revision:revisionAfter,at:new Date().toISOString()},{indent:1});
 return {summary,changed,steps,usage,revisionBefore,revisionAfter};
}