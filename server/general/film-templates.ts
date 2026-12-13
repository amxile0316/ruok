/** 内置出片的页面版式：页面只画大字、副题、要点；字幕由 film.json 的 text 轨渲染，页面里绝不写字幕。 */
export type PageKind='headline'|'title-sub'|'bullets';
export type PageSpec={kind:PageKind;title:string;subtitle?:string;bullets?:string[];accent?:string};
export const PAGE_KINDS:PageKind[]=['headline','title-sub','bullets'];
const ACCENT=/^#[0-9a-f]{6}$/i;
const chars=(value:string)=>Array.from(value).length;
const esc=(value:string)=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] as string));
/** 页面在 work/ 里的路径，页面 id 就是画面片段的 id。 */
export const pagePath=(id:string)=>`shots/${id}.html`;

/** 模板参数的问题（中文）；空数组表示可以生成页面。 */
export function checkPage(spec:Partial<PageSpec>|undefined,label='画面页'):string[]{
 if(!spec||typeof spec!=='object'||Array.isArray(spec))return [`${label} 缺少 template（页面参数：kind、title 等）`];
 const problems:string[]=[];
 if(!PAGE_KINDS.includes(spec.kind as PageKind))problems.push(`${label} 的 template.kind 只能是：${PAGE_KINDS.join(' / ')}`);
 const title=typeof spec.title==='string'?spec.title.trim():'';
 if(!title)problems.push(`${label} 的 template.title 是空的`);
 else if(chars(title)>40)problems.push(`${label} 的 template.title 最多 40 个字，现在 ${chars(title)} 个`);
 if(spec.subtitle!==undefined){
  if(typeof spec.subtitle!=='string')problems.push(`${label} 的 template.subtitle 要是文字`);
  else if(chars(spec.subtitle.trim())>40)problems.push(`${label} 的 template.subtitle 最多 40 个字`);
 }
 if(spec.kind==='title-sub'&&!String(spec.subtitle??'').trim())problems.push(`${label} 是 title-sub 版式，要写 template.subtitle`);
 if(spec.kind==='bullets'){
  const bullets=spec.bullets;
  if(!Array.isArray(bullets)||bullets.length<2||bullets.length>4)problems.push(`${label} 是 bullets 版式，template.bullets 要写 2–4 条`);
  else bullets.forEach((item,index)=>{if(typeof item!=='string'||!item.trim())problems.push(`${label} 的第 ${index+1} 条 template.bullets 是空的`);else if(chars(item.trim())>40)problems.push(`${label} 的第 ${index+1} 条 template.bullets 最多 40 个字`)});
 }
 if(spec.accent!==undefined&&(typeof spec.accent!=='string'||!ACCENT.test(spec.accent)))problems.push(`${label} 的 template.accent 要写成 #rrggbb`);
 return problems;
}

const CSS=`html,body{margin:0;width:100%;height:100%;background:var(--bg);overflow:hidden}
body{font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;color:var(--fg)}
#stage{position:absolute;inset:0;box-sizing:border-box;padding:9vmin 8vmin;display:flex;overflow:hidden}
.rule{background:var(--accent);border-radius:1vmin;transform-origin:center}
[data-edit]{will-change:transform,opacity}`;

/** 一种参数一份固定的 HTML：同样的参数两次产出字节相同。 */
export function pageHtml(spec:PageSpec):string{
 const accent=typeof spec.accent==='string'&&ACCENT.test(spec.accent)?spec.accent.toLowerCase():'#ffd23f';
 const title=esc(String(spec.title??'').trim());
 const head=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title><style>:root{--bg:#0b0d10;--fg:#f5f6f7;--dim:#a8b0ba;--accent:${accent}}\n${CSS}</style></head><body>`;
 const page=spec.kind==='title-sub'?titleSub(spec,title):spec.kind==='bullets'?bullets(spec,title):headline(title);
 return `${head}${page.markup}<script type="module">import {seg,eo} from '/_kit/lib.js';
const rule=document.querySelector('[data-part=rule]'),title=document.getElementById('title')${page.extra};
${page.draw}
draw(0);
window.shot={ready:document.fonts.ready.then(()=>undefined),frame(t){draw(t)}};
</script></body></html>`;
}

function headline(title:string){
 return {
  markup:`<div id="stage" style="flex-direction:column;align-items:center;justify-content:center;text-align:center">
<div class="rule" data-part="rule" style="width:9vmin;height:0.8vmin;opacity:0;margin-bottom:5vmin"></div>
<h1 id="title" data-edit="title" style="margin:0;font-size:11vmin;font-weight:800;line-height:1.16;letter-spacing:.02em;max-width:84vmin;opacity:0">${title}</h1>
</div>`,
  extra:'',
  draw:`function draw(t){
 const p=eo(seg(t,0.05,0.8)),q=eo(seg(t,0.2,1.1));
 title.style.opacity=String(p);
 title.style.transform='translateY('+((1-p)*2.6).toFixed(3)+'vmin)';
 rule.style.opacity=String(q);
 rule.style.transform='scaleX('+(0.1+0.9*q).toFixed(3)+')';
}`,
 };
}

function titleSub(spec:PageSpec,title:string){
 const subtitle=esc(String(spec.subtitle??'').trim());
 return {
  markup:`<div id="stage" style="flex-direction:column;align-items:center;justify-content:center;text-align:center">
<h1 id="title" data-edit="title" style="margin:0;font-size:9.4vmin;font-weight:800;line-height:1.2;letter-spacing:.02em;max-width:84vmin;opacity:0">${title}</h1>
<div class="rule" data-part="rule" style="width:7vmin;height:0.7vmin;opacity:0;margin:4vmin 0"></div>
<p id="subtitle" data-edit="subtitle" style="margin:0;font-size:4.2vmin;font-weight:400;line-height:1.5;color:var(--dim);max-width:78vmin;opacity:0">${subtitle}</p>
</div>`,
  extra:`,subtitle=document.getElementById('subtitle')`,
  draw:`function draw(t){
 const p=eo(seg(t,0.05,0.75)),q=eo(seg(t,0.4,1.1)),r=eo(seg(t,0.2,1));
 title.style.opacity=String(p);
 title.style.transform='translateY('+((1-p)*2.4).toFixed(3)+'vmin)';
 rule.style.opacity=String(r);
 rule.style.transform='scaleX('+(0.1+0.9*r).toFixed(3)+')';
 subtitle.style.opacity=String(q);
 subtitle.style.transform='translateY('+((1-q)*1.8).toFixed(3)+'vmin)';
}`,
 };
}

function bullets(spec:PageSpec,title:string){
 const items=(Array.isArray(spec.bullets)?spec.bullets:[]).slice(0,4).map(item=>String(item).trim()).filter(Boolean);
 const size=items.length>=4?4.6:items.length===3?5.2:5.8;
 const rows=items.map((item,index)=>`<li style="display:flex;align-items:flex-start;gap:2.2vmin;opacity:0"><i style="flex:0 0 auto;width:1.3vmin;height:1.3vmin;border-radius:50%;background:var(--accent);margin-top:1.2vmin"></i><span data-edit="bullet-${index+1}" style="font-size:${size}vmin;line-height:1.42;font-weight:500">${esc(item)}</span></li>`).join('\n');
 return {
  markup:`<div id="stage" style="flex-direction:column;align-items:flex-start;justify-content:center;text-align:left">
<h1 id="title" data-edit="title" style="margin:0;font-size:6.4vmin;font-weight:800;line-height:1.2;max-width:84vmin;opacity:0">${title}</h1>
<div class="rule" data-part="rule" style="width:6vmin;height:0.6vmin;opacity:0;margin:3.4vmin 0 4.2vmin"></div>
<ul id="list" style="margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2.8vmin;max-width:84vmin">
${rows}
</ul>
</div>`,
  extra:',items=[...document.querySelectorAll("#list li")]',
  draw:`function draw(t){
 const p=eo(seg(t,0.05,0.7)),q=eo(seg(t,0.2,1));
 title.style.opacity=String(p);
 title.style.transform='translateY('+((1-p)*2.2).toFixed(3)+'vmin)';
 rule.style.opacity=String(q);
 rule.style.transform='scaleX('+(0.1+0.9*q).toFixed(3)+')';
 items.forEach((el,i)=>{
  const k=eo(seg(t,0.28+i*0.16,0.95+i*0.16));
  el.style.opacity=String(k);
  el.style.transform='translateX('+((1-k)*2.2).toFixed(3)+'vmin)';
 });
}`,
 };
}