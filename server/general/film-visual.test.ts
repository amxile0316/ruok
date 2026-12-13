import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeFrame,sampleTimes,visualCheck,type FilmFrame} from './film-visual.ts';
import type {Film2} from './layers.ts';

/** 造一帧灰度图：背景 20（近黑），块里是 240（近白），和出片页面同一套明暗。 */
function frame(width:number,height:number,blocks:{top:number;bottom:number;left:number;right:number}[]):FilmFrame{
 const pixels=Buffer.alloc(width*height,20);
 for(const block of blocks)for(let y=block.top;y<=block.bottom;y+=1)for(let x=block.left;x<=block.right;x+=1)pixels[y*width+x]=240;
 return {width,height,pixels};
}
const band=(top:number,bottom:number,left=60,right=300)=>({top,bottom,left,right});
/** 360×360 的画面里，字幕底边落在 360-0.098*360≈325 这一行。 */
const CAPTION_EDGE=325;

test('视觉自检：大字与字幕分得开、都在安全区内时不出问题',()=>{
 const issues=analyzeFrame(frame(360,360,[band(100,160),band(300,CAPTION_EDGE)]),2.5,['bottom']);
 assert.deepEqual(issues,[]);
});

test('视觉自检：字幕离上面的文字只剩 1 像素判成挤在一起',()=>{
 const issues=analyzeFrame(frame(360,360,[band(240,295),band(297,CAPTION_EDGE)]),2.5,['bottom']);
 assert.equal(issues.length,1);
 assert.equal(issues[0].kind,'tight');
 assert.equal(issues[0].time,2.5);
 assert.match(issues[0].detail,/挤在一起/);
});

test('视觉自检：字幕和上面的大字连成一片时判成压住了',()=>{
 const issues=analyzeFrame(frame(360,360,[band(180,CAPTION_EDGE)]),2.5,['bottom']);
 assert.equal(issues.length,1);
 assert.equal(issues[0].kind,'overlap');
 assert.match(issues[0].detail,/连成一片/);
});

test('视觉自检：没有字幕的位置就不猜，长条文字不算压住',()=>{
 assert.deepEqual(analyzeFrame(frame(360,360,[band(180,CAPTION_EDGE)]),2.5),[]);
});

test('视觉自检：文字贴到画面边上判成可能出画',()=>{
 const left=analyzeFrame(frame(360,360,[{top:100,bottom:160,left:0,right:300}]),1);
 assert.equal(left[0].kind,'edge');
 assert.match(left[0].detail,/左右/);
 const bottom=analyzeFrame(frame(360,360,[{top:349,bottom:359,left:60,right:300}]),1);
 assert.equal(bottom[0].kind,'edge');
 assert.match(bottom[0].detail,/上下/);
});

test('视觉自检：几乎全黑的一帧判成空白，像素数据不全也不抛错',()=>{
 const blank=analyzeFrame({width:360,height:360,pixels:Buffer.alloc(360*360,20)},3);
 assert.equal(blank.length,1);
 assert.equal(blank[0].kind,'blank');
 assert.match(blank[0].detail,/几乎只有背景/);
 const broken=analyzeFrame({width:360,height:360,pixels:Buffer.alloc(10,240)},3);
 assert.equal(broken[0].kind,'blank');
 assert.match(broken[0].detail,/不完整/);
});

test('视觉自检：抽帧时间点落在各段画面里，最多 5 帧且不重复',()=>{
 const film={picture:[{start:0,end:5},{start:5,end:10}],duration:10} as unknown as Pick<Film2,'picture'|'duration'>;
 const times=sampleTimes(film);
 assert.ok(times.length>=3&&times.length<=5);
 assert.deepEqual([...times].sort((a,b)=>a-b),times);
 for(const time of times)assert.ok(time>0&&time<10);
 assert.ok(times.filter(time=>time<5).length>=1);
 assert.ok(times.filter(time=>time>=5).length>=1);
 for(let index=1;index<times.length;index+=1)assert.ok(times[index]-times[index-1]>=0.35);
 assert.deepEqual(sampleTimes({picture:[],duration:10} as unknown as Pick<Film2,'picture'|'duration'>),[]);
});

test('视觉自检：抽不出帧时给中文原因，不抛错',async()=>{
 const film={width:1920,height:1080,picture:[{start:0,end:5}],duration:5,text:[]} as unknown as Pick<Film2,'width'|'height'|'picture'|'duration'|'text'>;
 const check=await visualCheck('missing.mp4',film,{sample:async()=>{throw Error('没有 ffmpeg')}});
 assert.equal(check.frames,0);
 assert.deepEqual(check.issues,[]);
 assert.match(check.skipped!,/抽帧失败/);
 assert.match(check.skipped!,/没有 ffmpeg/);
});

test('视觉自检：按这一帧该有的字幕位置逐帧查，缺失的帧记进 skipped',async()=>{
 const film={width:1080,height:1920,duration:10,picture:[{start:0,end:5},{start:5,end:10}],
  text:[{start:0,end:10,place:'bottom'}]} as unknown as Pick<Film2,'width'|'height'|'picture'|'duration'|'text'>;
 const times=sampleTimes(film);
 let seen=0;
 const check=await visualCheck('film.mp4',film,{sample:async(_video,_time,portrait)=>{
  assert.equal(portrait,true,'竖片的宽小于高');
  seen+=1;
  if(seen===1)throw Error('这一帧读不到');
  return frame(360,640,[band(380,605)]);
 }});
 assert.equal(check.frames,times.length-1);
 assert.match(check.skipped!,/1 帧没抽出来/);
 assert.ok(check.issues.length>=1);
 assert.ok(check.issues.every(issue=>issue.kind==='overlap'),'字幕块从 380 长到 627，已经压住大字');
});