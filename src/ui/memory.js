/* Offline reading library; all drafts and filters survive renderer suspension. */
(() => {
 'use strict';
 const storageKey='planner.memory.view.v1';
 const empty=()=>({mode:'list',id:null,query:'',tag:null,ratingFilter:'all',drafts:{},tocCollapsed:{},readScroll:{}});
 let model=empty(),context,busy=false,disposeReading=()=>{};
 function dispose(){disposeReading();disposeReading=()=>{};}
 function restore(){try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&typeof saved==='object')model={...empty(),...saved,drafts:saved.drafts||{}};}catch{}}
 restore();
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const persist=()=>{try{sessionStorage.setItem(storageKey,JSON.stringify(model));}catch{}};
 const entries=()=>context.state.knowledge||[];
 const current=()=>entries().find(k=>k.id===model.id);
 const key=tag=>tag.toLocaleLowerCase();
 function parseTags(value){const seen=new Set();return String(value||'').split(/[,，\n]/).map(x=>x.trim()).filter(x=>{if(!x||seen.has(key(x)))return false;seen.add(key(x));return true;});}
 function catalog(){const map=new Map();for(const k of entries())for(const tag of k.tags||[]){const id=key(tag),item=map.get(id)||{label:tag,count:0};item.count++;map.set(id,item);}return [...map.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,'zh-CN'));}
 function chips(tags,clickable=true){return (tags||[]).map(tag=>clickable?`<button type="button" class="memory-tag" data-memory-tag="${esc(tag)}">${esc(tag)}</button>`:`<span class="memory-tag">${esc(tag)}</span>`).join('');}
 const ratingRanges=[
  {key:'all',label:'全部星级',min:0,max:5},
  {key:'low',label:'0.5–2 星',min:0.5,max:2},
  {key:'mid',label:'2.5–3.5 星',min:2.5,max:3.5},
  {key:'high',label:'4–5 星',min:4,max:5},
  {key:'none',label:'未自评',min:0,max:0}
 ];
 function ratingStars(note){
  const steps=(note.rating||0)*2,stars=[];
  for(let star=1;star<=5;star++){
   const right=star*2,left=right-1;
   const inputs=[left,right].map(step=>`<input class="memory-half" type="radio" name="rating-${note.id}" id="memory-rating-${note.id}-${step}" data-rate="${note.id}" value="${step/2}" aria-label="${step/2} 星" ${steps===step?'checked':''}>`).join('');
   const fill=steps>=right?'full':steps===left?'half':'empty';
   stars.push(`<span class="memory-star"><span class="star-mark ${fill}" aria-hidden="true">★</span>${inputs}</span>`);
  }
  return `<div class="memory-stars" role="radiogroup" aria-label="${esc(note.title)}的熟练度">${stars.join('')}</div>`;
 }
 function outline(headings){
  const levels=[];
  const links=headings.map((h,index)=>{
   while(levels.length&&levels.at(-1).level>=h.level)levels.pop();
   const depth=levels.length,parent=levels.at(-1)?.id||'';levels.push(h);
   const branch=headings[index+1]?.level>h.level?'<button type="button" class="memory-branch" aria-expanded="true" aria-label="收起 '+esc(h.text)+' 的子目录"><span aria-hidden="true"></span></button>':'';
   return `<li class="memory-toc-depth-${depth}" data-heading="${esc(h.id)}" data-parent="${esc(parent)}">${branch}<a href="#${esc(h.id)}">${esc(h.text)}</a></li>`;
  }).join('');
  return `<nav class="memory-toc" id="memory-toc" aria-label="正文目录"><div class="memory-toc-head"><div><h3>目录</h3><span>${headings.length} 个标题</span></div><button data-memory-toc-close aria-label="收起正文目录" title="收起目录">收起</button></div>${links?`<ol>${links}</ol>`:'<p>在正文中添加 #、## 等标题后，这里会自动生成目录。</p>'}</nav>`;
 }
 function scrollToReading(target){
  if(!target)return;
  const scroller=context.container.querySelector('.memory-reading-scroll');
  scroller.scrollTop+=target.getBoundingClientRect().top-scroller.getBoundingClientRect().top-16;
  target.focus({preventScroll:true});
 }
 function excerpt(content){return String(content).replace(/```[\s\S]*?```/g,' [代码] ').replace(/!\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[#*_>`~|]/g,'').replace(/\s+/g,' ').trim().slice(0,110)||'还没有正文，点开后可以继续补充。';}
 function navigate(mode,id=model.id){model.mode=mode;model.id=id;persist();context.container.closest('#content').scrollTop=0;draw();}
 function draft(){const id=model.id||'new';if(!model.drafts[id]){const k=current();model.drafts[id]={title:k?.title||'',content:k?.content||'',tags:(k?.tags||[]).join('，'),toc:k?.toc===true};persist();}if(model.drafts[id].tags===undefined)model.drafts[id].tags=(current()?.tags||[]).join('，');if(model.drafts[id].toc===undefined)model.drafts[id].toc=current()?.toc===true;return model.drafts[id];}
 async function act(fn){if(busy)return;busy=true;try{await fn();}catch(e){context.toast(e.message);const error=context.container.querySelector('.memory-error');if(error)error.textContent=e.message;}finally{busy=false;context.container.querySelectorAll('[data-memory-save]').forEach(b=>b.disabled=false);}}
 function filterTag(tag){model.tag=tag;navigate('list',null);}
 function draw(){
  dispose();
  const {container}=context,k=current(),tags=catalog();
  if(model.mode==='read'&&!k){model.mode='list';model.id=null;persist();}
  container.classList.add('memory-view');container.dataset.mode=model.mode;document.body.dataset.memoryMode=model.mode;
  const scroller=container.closest('#content'),scrollTop=scroller?.scrollTop||0,active=document.activeElement;
  const focusKey=container.contains(active)?active.id:null,position=focusKey&&typeof active.selectionStart==='number'?[active.selectionStart,active.selectionEnd]:null,inputScroll=focusKey?active.scrollTop:0;
  if(model.mode==='list'){
   const query=(model.query||'').trim().toLocaleLowerCase();
   const range=ratingRanges.find(item=>item.key===model.ratingFilter)||ratingRanges[0];
   const list=entries().filter(k=>(k.rating??0)>=range.min&&(k.rating??0)<=range.max).filter(k=>model.tag===null||(model.tag===''?!(k.tags||[]).length:(k.tags||[]).some(t=>key(t)===key(model.tag)))).filter(k=>(k.title+'\n'+k.content+'\n'+(k.tags||[]).join(' ')).toLocaleLowerCase().includes(query)).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id));
   const filters=[{label:'全部',count:entries().length,value:null},{label:'未分类',count:entries().filter(k=>!(k.tags||[]).length).length,value:''},...tags.map(t=>({...t,value:t.label}))];
   if(model.tag&&!tags.some(t=>key(t.label)===key(model.tag)))filters.push({label:model.tag,count:0,value:model.tag});
   const filtered=!!query||model.tag!==null||range.key!=='all';
   container.innerHTML=`<section class="memory-toolbar"><div><p class="memory-count"><b>${entries().length}</b> 篇笔记 <span>／ ${tags.length} 个标签</span></p></div><button class="primary" data-memory-new>＋ 新建记背</button></section><label class="memory-search-label" for="memory-search">搜索知识点</label><input id="memory-search" class="memory-search" type="search" placeholder="搜索标题、正文或标签…" value="${esc(model.query)}"><div class="memory-filters"><div class="memory-filter-bar" role="group" aria-label="按标签筛选">${filters.map((t,i)=>`<button class="memory-filter ${model.tag===t.value||(model.tag&&t.value&&key(model.tag)===key(t.value))?'selected':''}" aria-pressed="${model.tag===t.value||(!!model.tag&&!!t.value&&key(model.tag)===key(t.value))}" data-memory-filter="${i}">${esc(t.label)} <span>${t.count}</span></button>`).join('')}</div><select id="memory-rating-filter" aria-label="按熟练度筛选">${ratingRanges.map(item=>`<option value="${item.key}" ${item===range?'selected':''}>${item.label}</option>`).join('')}</select></div><div class="memory-results"><span>${model.tag===null?'全部笔记':model.tag===''?'尚未添加标签':esc(model.tag)} · ${list.length} 篇</span>${filtered?'<button data-memory-clear>清除筛选</button>':'<span>置顶优先 · 最近更新</span>'}</div><div class="memory-list">${list.length?list.map(k=>`<article class="memory-entry"><button class="memory-entry-open" data-memory-open="${k.id}"><span class="memory-entry-copy"><strong>${k.pinned?'<span class="memory-pin">置顶</span>':''}${esc(k.title)}</strong><span class="memory-excerpt">${esc(excerpt(k.content))}</span></span><span class="memory-arrow" aria-hidden="true">↗</span></button><div class="memory-entry-bottom"><div class="memory-tags">${(k.tags||[]).length?chips(k.tags):'<span class="memory-untagged">未分类</span>'}<time>${new Date(k.updatedAt).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})} 更新</time></div>${ratingStars(k)}</div></article>`).join(''):`<div class="memory-empty"><h2>${filtered?'这里还没有匹配的笔记':'还没有记背笔记'}</h2><p>${filtered?'试试其他关键词，或清除筛选查看全部。':'新建笔记，可添加标签分类。'}</p><button ${filtered?'data-memory-clear':'data-memory-new'}>${filtered?'查看全部笔记':'写下第一篇'}</button></div>`}</div>`;
   container.querySelectorAll('[data-memory-filter]').forEach(b=>b.onclick=()=>filterTag(filters[Number(b.dataset.memoryFilter)].value));
   const ratingFilter=container.querySelector('#memory-rating-filter');
   ratingFilter.onchange=()=>{model.ratingFilter=ratingFilter.value;navigate('list',null);};
   container.onchange=async event=>{
    const input=event.target;
    if(!input.matches('.memory-half'))return;
    try{
     await context.api('knowledge:rate',{id:input.dataset.rate,rating:Number(input.value)});
     await context.refresh();
    }catch(error){
     if(container.isConnected&&model.mode==='list')draw();
     context.toast(error.message);
    }
   };
  }else if(model.mode==='read'){
   const doc=window.MemoryMarkdown.renderDocument(k.content,{sourceMap:true});
   container.innerHTML=`<div class="memory-actions"><button data-memory-back>← 标题列表</button><div>${k.toc?'<button data-memory-toc-toggle aria-controls="memory-toc" aria-expanded="false">目录</button>':''}<button data-memory-pin>${k.pinned?'取消置顶':'置顶'}</button><button data-memory-edit>编辑</button><button class="memory-delete" data-memory-delete>删除</button></div></div><div class="memory-reading-layout"><div class="memory-reading-scroll" tabindex="0" role="region" aria-label="记背正文"><article class="memory-reading"><header class="memory-reading-header">${k.pinned?'<span class="memory-pin">置顶</span>':''}<h2 tabindex="-1" id="memory-reading-title">${esc(k.title)}</h2><div class="memory-tags">${(k.tags||[]).length?chips(k.tags):'<span class="memory-untagged">未分类 · 编辑时添加标签</span>'}</div><p class="memory-reading-meta">${new Date(k.updatedAt).toLocaleString('zh-CN')} 更新</p></header><div class="memory-body">${k.content?doc.html:'<span class="memory-muted">还没有正文，点击「编辑」补充内容。</span>'}</div></article></div>${k.toc?outline(doc.headings):''}</div>`;
  }else{
   const d=draft();container.innerHTML=`<div class="memory-actions"><button data-memory-back>← 返回${k?'阅读':'列表'}</button><span class="memory-muted">${k?'编辑笔记':'新的知识点'}</span></div><form class="memory-editor"><label for="memory-title">标题 <small>最多 200 字</small></label><input id="memory-title" placeholder="给这个知识点一个清楚的名字" value="${esc(d.title)}" required><label for="memory-tags">标签 <small>最多 12 个，每个 24 字</small></label><input id="memory-tags" placeholder="例如：C++，网络编程，待复习" value="${esc(d.tags)}" aria-describedby="memory-tags-hint"><p class="memory-input-hint" id="memory-tags-hint">用逗号分隔。一个知识点可以属于多个主题。</p>${tags.length?`<div class="memory-tag-suggestions"><span>选用已有标签</span>${tags.slice(0,20).map(t=>`<button type="button" class="memory-tag" data-memory-suggest="${esc(t.label)}">＋ ${esc(t.label)}</button>`).join('')}</div>`:''}<label class="memory-toc-option" for="memory-toc-enabled"><input type="checkbox" id="memory-toc-enabled" ${d.toc?'checked':''} aria-describedby="memory-toc-hint">生成标题目录</label><p class="memory-toc-hint" id="memory-toc-hint">根据正文标题自动生成，阅读时点击跳转。</p><label for="memory-content">正文 <small>支持 Markdown · 最多 50,000 字</small></label><div class="memory-image-tools"><button type="button" data-memory-image>＋ 插入图片</button><span>也可在正文粘贴截图、拖入图片 · 单张 10 MB</span></div><textarea id="memory-content" placeholder="# 核心概念&#10;&#10;用 **加粗** 标记重点，用 - 整理要点…"></textarea><p class="memory-draft-hint">草稿在本次运行中保留，点击保存后可在下次启动时继续阅读。</p><p class="memory-error" role="alert"></p><div class="memory-editor-footer"><button type="button" data-memory-back>返回并保留草稿</button><button class="primary" data-memory-save type="submit" ${busy?'disabled':''}>保存</button></div></form>`;
  }
  container.onclick=e=>{const link=e.target.closest('.memory-body a,.memory-toc a');if(link){
   e.preventDefault();const href=link.getAttribute('href')||'';
   if(href.startsWith('#')){
    let id;try{id=decodeURIComponent(href.slice(1));}catch{context.toast('目录位置无效，请重新打开笔记');return;}
    const target=document.getElementById(id);
    if(target&&container.querySelector('.memory-body')?.contains(target))scrollToReading(target);
    else context.toast('找不到对应标题，请检查链接');
   }else act(()=>context.api('openLink',{url:href}));
  }};
  if(model.mode==='read')disposeReading=window.MemoryOutline.attach(container,k.id,model,persist);
  container.querySelectorAll('[data-memory-new]').forEach(b=>b.onclick=()=>{navigate('edit',null);container.querySelector('#memory-title')?.focus();});
  container.querySelectorAll('[data-memory-open]').forEach(b=>b.onclick=()=>{navigate('read',b.dataset.memoryOpen);container.querySelector('#memory-reading-title')?.focus();});
  container.querySelectorAll('[data-memory-back]').forEach(b=>b.onclick=()=>navigate(model.mode==='edit'&&current()?'read':'list'));
  container.querySelectorAll('[data-memory-tag]').forEach(b=>b.onclick=()=>filterTag(b.dataset.memoryTag));
  container.querySelectorAll('[data-memory-suggest]').forEach(b=>b.onclick=()=>{draft().tags=parseTags(draft().tags+'，'+b.dataset.memorySuggest).join('，');persist();const input=container.querySelector('#memory-tags');input.value=draft().tags;input.focus();});
  const search=container.querySelector('#memory-search');if(search)search.oninput=()=>{model.query=search.value;persist();draw();};
  container.querySelectorAll('[data-memory-clear]').forEach(b=>b.onclick=()=>{model.query='';model.tag=null;model.ratingFilter='all';persist();draw();container.querySelector('#memory-search')?.focus();});
  const edit=container.querySelector('[data-memory-edit]');if(edit)edit.onclick=()=>{
   const source=k.content.replace(/\r\n?/g,'\n');
   const offset=window.MemoryOutline.readingOffset(container,source);
   navigate('edit');window.MemoryOutline.focusSource(container.querySelector('#memory-content'),source,offset);
  };
  const pin=container.querySelector('[data-memory-pin]');if(pin)pin.onclick=()=>act(async()=>{await context.api('knowledge:update',{id:k.id,patch:{pinned:!k.pinned}});await context.refresh();context.toast(k.pinned?'已取消置顶':'已置顶');});
  const remove=container.querySelector('[data-memory-delete]');if(remove)remove.onclick=()=>act(async()=>{if(await context.api('knowledge:delete',{id:k.id})===false)return;delete model.drafts[k.id];delete model.tocBranches?.[k.id];delete model.tocCollapsed[k.id];delete model.readScroll[k.id];model.mode='list';model.id=null;persist();await context.refresh();context.toast('已删除记背');});
  for(const name of ['title','content','tags']){const input=container.querySelector('#memory-'+name);if(input)input.oninput=()=>{draft()[name]=input.value;persist();};}
  const tocOption=container.querySelector('#memory-toc-enabled');if(tocOption)tocOption.onchange=()=>{draft().toc=tocOption.checked;persist();};
  const form=container.querySelector('form');if(form){form.onsubmit=e=>{e.preventDefault();if(e.isComposing)return;act(async()=>{const d=draft(),tags=parseTags(d.tags);if(!d.title.trim()||[...d.title.trim()].length>200)throw Error('标题需要 1–200 个字符');if([...d.content].length>50000)throw Error('正文不能超过 50,000 字');if(tags.length>12||tags.some(t=>[...t].length>24))throw Error('最多 12 个标签，每个标签最多 24 字');container.querySelector('[data-memory-save]').disabled=true;const oldKey=model.id||'new',patch={title:d.title,content:d.content,tags,toc:d.toc};const item=await context.api(model.id?'knowledge:update':'knowledge:add',model.id?{id:model.id,patch}:patch);delete model.drafts[oldKey];model.id=item.id;model.mode='read';persist();await context.refresh();context.toast('记背已保存');});};form.onkeydown=e=>{if(e.key==='Enter'&&(e.isComposing||e.keyCode===229))e.preventDefault();};}
  const editor=container.querySelector('#memory-content'),choose=container.querySelector('[data-memory-image]');
  if(editor){
   // HTML parsing strips a leading newline from textarea contents.
   editor.value=draft().content;
   const insert=source=>act(async()=>{
    const d=draft(),id=model.id,start=editor.selectionStart,end=editor.selectionEnd,original=d.content;
    choose.disabled=true;editor.readOnly=true;
    try{const urls=await source();if(!urls.length)return;const text='\n'+urls.map(url=>'![图片]('+url+')').join('\n')+'\n';
     if([...original].length+[...text].length>50000)throw Error('插图后正文超过 50,000 字，请先精简内容');
     // Keep the captured draft even if a background refresh replaced the editor.
     if(d.content===original)d.content=original.slice(0,start)+text+original.slice(end);else d.content+='\n'+text;
     persist();if(model.mode==='edit'&&model.id===id){draw();const next=container.querySelector('#memory-content');next.focus();next.setSelectionRange(start+text.length,start+text.length);}context.toast('图片已插入，记得保存笔记');
    }finally{choose.disabled=false;editor.readOnly=false;}
   });
   const files=items=>insert(async()=>{if(items.length>12)throw Error('一次最多插入 12 张图片');for(const f of items)if(f.size>10*1024*1024)throw Error('单张图片不能超过 10 MB');const urls=[];for(const file of items)urls.push(await context.api('image:add',{bytes:new Uint8Array(await file.arrayBuffer())}));return urls;});
   choose.onclick=()=>insert(()=>context.api('image:choose'));
   editor.onpaste=e=>{const images=[...(e.clipboardData?.items||[])].filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean);if(images.length){e.preventDefault();files(images);}};
   editor.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();editor.classList.add('image-drop');}};
   editor.ondragleave=()=>editor.classList.remove('image-drop');
   editor.ondrop=e=>{e.preventDefault();editor.classList.remove('image-drop');const items=[...e.dataTransfer.files];if(items.length)files(items);};
  }
  if(focusKey){const target=container.querySelector('#'+focusKey)||(focusKey.startsWith('memory-rating-')?container.querySelector('#memory-rating-filter'):null);target?.focus({preventScroll:true});if(position&&target?.setSelectionRange)target.setSelectionRange(...position);if(target)target.scrollTop=inputScroll;}
  if(scroller)scroller.scrollTop=scrollTop;
 }
 window.MemoryView={dispose,resetAfterRestore(){dispose();model=empty();persist();},restoreSession:restore,render(options){context=options;draw();},focusNew(){navigate('edit',null);context.container.querySelector('#memory-title')?.focus();},focusSearch(){navigate('list');context.container.querySelector('#memory-search')?.focus();}};
})();
