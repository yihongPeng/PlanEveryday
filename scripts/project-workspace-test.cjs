// Headless only: real local UI + isolated Store, with main-style change broadcasts.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright'),{Store}=require('../src/store.cjs');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/project-workspace');
fs.mkdirSync(out,{recursive:true});process.env.TEMP=process.env.TMP=path.join(out,'temp');fs.mkdirSync(process.env.TEMP,{recursive:true});
const data=fs.mkdtempSync(path.join(out,'data-')),store=new Store(path.join(data,'planner.sqlite'));
const project=store.addProject({title:'测试：学习一个新工具'}),other=store.addProject({title:'另一个项目'});
const stage=store.addStage({projectId:project.id,title:'基础阶段',startDate:'2027-01-04',endDate:'2027-01-10'});
const existing=store.addTask({title:'原有未归项目任务'});
for(let i=0;i<24;i++)store.addTask({title:`任务 ${i+1} · 清楚记录一件要做的事`,projectId:project.id,stageId:stage.id});
let browser,page,savedSession=null,failNext=null;const errors=[],checks=[];
async function open(width=460,height=680){
 page=await browser.newPage({viewport:{width,height}});page.on('pageerror',e=>errors.push(e.message));
 await page.exposeFunction('testInvoke',async(action,payload)=>{try{
  if(failNext===action){failNext=null;throw Error('模拟写入失败，输入仍然保留');}
  let result;
  if(action==='snapshot')result={...store.snapshot(),version:'0.5.5',session:savedSession};
  else if(action==='session:restored')savedSession=null;
  else if(action==='add')result=store.addTask(payload);
  else if(action==='update')result=store.updateTask(payload.id,payload.patch);
  else if(action==='assignTasks'){const {ids,...assignment}=payload;result=store.assignTasks(ids,assignment);}
  else if(action==='addProject'||action==='addStage'||action==='scheduleStageRange'||action==='undoStageSchedule'||action==='scheduleTaskRange'||action==='undoTaskRange')result=store[action](payload);
  else if(action==='updateProject'||action==='updateStage')result=store[action](payload.id,payload.patch);
  else if(action==='deleteProject'||action==='deleteStage')result=store[action](payload.id);
  else if(action==='maximize')result=true;
  else throw Error('Unexpected test action '+action);
  return {ok:true,data:result};
 }catch(e){return {ok:false,error:e.message};}});
 await page.addInitScript(()=>{let changed;const mutation=new Set(['add','update','addProject','updateProject','deleteProject','addStage','updateStage','deleteStage','assignTasks','scheduleStageRange','undoStageSchedule','scheduleTaskRange','undoTaskRange']);window.planner={invoke:async(a,d)=>{const result=await window.testInvoke(a,d);if(result.ok&&mutation.has(a))queueMicrotask(()=>changed?.());return result;},onChange:fn=>changed=fn,onUpdate(){},onOpenTask(){}};});
 await page.goto(pathToFileURL(path.join(process.env.PLANEVERYDAY_UI_ROOT||root,'src/ui/index.html')).href);
 await page.waitForFunction(()=>!!document.body.dataset.page);await tick();
 await page.evaluate(()=>{const render=window.ProjectGantt.render;window.ProjectGantt={...window.ProjectGantt,render:options=>{window.workspaceGanttOptions=options;return render(options);}};});
}
async function tick(){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));}
function localDay(offset=0){const value=new Date();value.setDate(value.getDate()+offset);return `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;}
function readableRange(start,end){const text=value=>`${+value.slice(5,7)}月${+value.slice(8,10)}日`;return start===end?text(start):`${text(start)}—${text(end)}`;}
async function navigate(id=project.id){await page.locator('[data-view="projects"]:visible').first().click();if(await page.locator('[data-project-back]').count())await page.locator('[data-project-back]').click();await page.locator(`[data-project-open="${id}"]`).click();}
async function saveDialog(){await page.locator('[data-project-dialog-save]').click();await page.locator('#project-dialog').waitFor({state:'detached'});await tick();}
async function visibleGanttChecks(width,height,suffix=''){await page.setViewportSize({width,height});await tick();const sizes=await page.evaluate(()=>{const chart=document.querySelector('.gantt-viewport').getBoundingClientRect(),editor=document.querySelector('.gantt-inspector').getBoundingClientRect(),host=document.querySelector('.project-gantt-host').getBoundingClientRect(),nav=document.querySelector('.mobile-nav').getBoundingClientRect(),feedback=document.querySelector('.gantt-feedback');return {chartHeight:chart.height,chartBottom:chart.bottom,editorBottom:editor.bottom,feedbackBottom:feedback.hidden?0:feedback.getBoundingClientRect().bottom,hostBottom:host.bottom,navTop:nav.top,overflow:document.documentElement.scrollWidth>innerWidth};});assert(!sizes.overflow,JSON.stringify(sizes));assert(sizes.chartHeight>=120,`Usable chart at ${width}×${height}: ${JSON.stringify(sizes)}`);assert(sizes.chartBottom<=sizes.hostBottom&&sizes.editorBottom<=sizes.hostBottom&&sizes.feedbackBottom<=sizes.hostBottom,`Chart, dates and feedback must remain inside their usable area: ${JSON.stringify(sizes)}`);assert(sizes.hostBottom<=height-(width<760?56:0),JSON.stringify(sizes));await page.screenshot({path:path.join(out,`gantt-${width}${suffix}.png`)});}
(async()=>{try{
 browser=await chromium.launch({channel:'msedge',headless:true});await open();await navigate();
 await page.locator('[data-sheet-tools]').click();await page.locator('[data-project-assign]').click();assert.match(await page.locator('.project-assign-option').filter({hasText:existing.title}).textContent(),/未归项目/);
 await page.locator(`[data-project-assign-select="${existing.id}"]`).focus();await page.keyboard.press('Space');assert.equal(await page.evaluate(()=>document.activeElement.dataset.projectAssignSelect),existing.id,'Keyboard selection must keep focus on the selected task');await saveDialog();assert.equal(store.snapshot().tasks.find(t=>t.id===existing.id).projectId,project.id);assert.equal(store.snapshot().tasks.length,25);checks.push('existing unassigned task is correctly labeled and linked without copying; keyboard focus stays on selection');
 assert.equal(await page.locator('[data-project-select]').count(),0,'Selection boxes are opt-in');await page.locator('[data-project-multi]').click();const firstSelect=page.locator('[data-project-select]').first();const selectedId=await firstSelect.getAttribute('data-project-select');await firstSelect.focus();await page.keyboard.press('Space');assert.equal(await page.evaluate(()=>document.activeElement.dataset.projectSelect),selectedId);await page.locator('[data-project-multi]').click();assert.equal(await page.locator('[data-project-select]').count(),0);
 await page.locator('[data-sheet-tools]').click();await page.locator(`[data-sheet-add="${stage.id}"]`).click();for(const title of ['连续新增一','连续新增二']){await page.locator('#project-task-title').fill(title);await page.locator('#project-task-title').press('Enter');await page.waitForFunction(()=>document.querySelector('#project-task-title').value==='');}
 for(const t of store.snapshot().tasks.filter(t=>t.title.startsWith('连续新增')))assert.equal(t.stageId,stage.id),assert.equal(t.plannedDate,localDay());
 assert.equal(await page.evaluate(()=>document.activeElement.id),'project-task-title');
 failNext='add';await page.locator('#project-task-title').fill('失败后保留输入');await page.locator('#project-task-title').press('Enter');await page.waitForFunction(()=>document.querySelector('.sheet-error').textContent.includes('模拟写入失败'));assert.equal(await page.locator('#project-task-title').inputValue(),'失败后保留输入');checks.push('continuous add defaults to today, retains phase/focus and preserves failed input');
 await page.locator('[data-stage-new]').click();await page.locator('#sheet-new-stage').fill('尚未保存的阶段');savedSession=await page.evaluate(()=>window.captureSessionState());await page.close();await open();assert.equal(await page.locator('#sheet-new-stage').inputValue(),'尚未保存的阶段');await page.locator('#sheet-new-stage').press('Enter');await page.locator('#project-task-title').waitFor();assert(store.snapshot().stages.some(x=>x.title==='尚未保存的阶段'));checks.push('form drafts and selected project restore across renderer replacement');
 await page.locator('[data-project-edit]').click();await page.locator('#project-outcome').fill('仍未保存的项目成果');await page.locator('[data-project-dialog-close]').first().click();await page.locator('[data-project-edit]').click();assert.equal(await page.locator('#project-outcome').inputValue(),'仍未保存的项目成果');await page.locator('[data-project-dialog-close]').first().click();
 for(const [width,height] of [[360,480],[460,680],[1280,850]])await visibleGanttChecks(width,height);checks.push('full app task workspace remains bounded and usable at three sizes');
 await page.locator('.gantt-viewport').evaluate(el=>el.scrollTop=300);await tick();const before=await page.locator('.gantt-viewport').evaluate(el=>el.scrollTop);await page.locator('[data-project-back]').click();await page.locator(`[data-project-open="${other.id}"]`).click();assert.equal(await page.locator('.gantt-viewport').evaluate(el=>el.scrollTop),0);await page.locator('[data-project-back]').click();await page.locator(`[data-project-open="${project.id}"]`).click();assert.equal(await page.locator('.gantt-viewport').evaluate(el=>el.scrollTop),before);checks.push('each project preserves its own task scroll position');
 await page.locator(`[data-stage-edit="${stage.id}"]`).click();await page.locator(`[data-stage-schedule="${stage.id}"]`).first().click();assert.equal(await page.locator('#project-shift-tasks,.project-schedule-preview').count(),0);
 await page.locator('#project-schedule-start').fill('2027-01-06');await page.locator('#project-schedule-end').fill('2027-01-12');store.updateTask(store.snapshot().tasks.find(t=>t.stageId===stage.id).id,{notes:'任务改动不阻塞阶段改期'});const unchangedTasks=store.snapshot().tasks;await saveDialog();assert.equal(store.snapshot().stages.find(s=>s.id===stage.id).startDate,'2027-01-06');assert.deepEqual(store.snapshot().tasks,unchangedTasks);await page.locator('#toast button').click();await tick();assert.equal(store.snapshot().stages.find(s=>s.id===stage.id).startDate,'2027-01-04');checks.push('manual stage dates save once without preview and undo leaves every task field intact');
 await page.locator('.gantt-viewport').waitFor();const toggle=page.locator('.project-gantt [data-stage-toggle]').first();if(await toggle.count()){await toggle.click();await tick();assert(await page.locator('.gantt-viewport').isVisible());}checks.push('Gantt events are not intercepted by project task groups');
 assert.equal(await page.evaluate(()=>typeof window.workspaceGanttOptions.onTaskSchedule),'function','Project workspace must persist task ranges from the Gantt callback');
 const rangeTask=store.addTask({title:'跨日任务：结束日超出阶段',projectId:project.id,stageId:stage.id,plannedDate:'2027-01-08',plannedEndDate:'2027-01-12',reminderAt:new Date(Date.now()+86400000*10).toISOString()});
 store.updateProject(project.id,{targetDate:'2027-01-11'});await page.evaluate(()=>refresh());
 assert.match(await page.locator('.project-plan-range').textContent(),/1月12日/);assert.equal(await page.locator('.project-range-note').textContent(),'当前安排晚于目标日');
 await page.locator('[data-stage-toggle][aria-expanded="false"]').first().click();assert.equal(await page.locator(`[data-task-id="${rangeTask.id}"].is-outlier`).count(),1,'A task ending after its phase must show an outside-range warning');
 const assignRange=store.addTask({title:'可归入的跨日任务',plannedDate:'2027-02-02',plannedEndDate:'2027-02-05'});await page.evaluate(()=>refresh());await page.locator('[data-sheet-tools]').click();await page.locator('[data-project-assign]').click();assert.match(await page.locator('.project-assign-option').filter({hasText:assignRange.title}).textContent(),/2月2日—2月5日/);await page.locator('[data-project-dialog-close]').first().click();checks.push('project bounds, target date, phase warning and assignment show both task endpoints');
 await page.locator('[data-sheet-tools]').click();const focusPhase=store.addStage({projectId:project.id,title:'重点保持检查',startDate:localDay(-3),endDate:localDay(5)}),focusTask=store.addTask({title:'重点保持',projectId:project.id,stageId:focusPhase.id,plannedDate:localDay(),plannedEndDate:localDay(2)});store.toggleFocus(focusTask.id);await page.evaluate(()=>refresh());await page.locator(`[data-stage-edit="${focusPhase.id}"]`).click();await page.locator(`[data-stage-schedule="${focusPhase.id}"]`).click();await page.locator('#project-schedule-start').fill(localDay(5));await page.locator('#project-schedule-end').fill(localDay(8));const focusBefore=store.snapshot().tasks;await saveDialog();assert.deepEqual(store.snapshot().tasks,focusBefore);await page.locator('#toast button').click();await tick();assert.deepEqual(store.snapshot().tasks,focusBefore);checks.push('moving the phase away from today leaves task range and daily focus intact');
 await tick();
 const savedPhase=store.snapshot().stages.find(x=>x.id===stage.id),phaseProposal={id:stage.id,startDate:'2027-01-05',endDate:'2027-01-11',expected:{startDate:savedPhase.startDate,endDate:savedPhase.endDate,updatedAt:savedPhase.updatedAt}},tasksBeforeDrag=store.snapshot().tasks;
 await page.evaluate(p=>window.workspaceGanttOptions.onSchedule(p),phaseProposal);await tick();assert.equal(await page.locator('#project-dialog').count(),0);assert.equal(store.snapshot().stages.find(x=>x.id===stage.id).startDate,'2027-01-05');assert.deepEqual(store.snapshot().tasks,tasksBeforeDrag);await page.locator('#toast button').click();await tick();assert.equal(store.snapshot().stages.find(x=>x.id===stage.id).startDate,'2027-01-04');
 failNext='scheduleStageRange';const phaseBeforeFailure=store.snapshot();const phaseFailure=await page.evaluate(async p=>{try{await window.workspaceGanttOptions.onSchedule(p);return '';}catch(e){return e.message;}},{...phaseProposal,expected:{...phaseProposal.expected,updatedAt:store.snapshot().stages.find(x=>x.id===stage.id).updatedAt}});assert.match(phaseFailure,/模拟写入失败/);assert.deepEqual(store.snapshot(),phaseBeforeFailure);checks.push('stage callback saves directly without dialog, undoes and reports failed writes without changing tasks');
 const proposal={id:rangeTask.id,startDate:'2027-01-09',endDate:'2027-01-13',expected:{plannedDate:rangeTask.plannedDate,plannedEndDate:rangeTask.plannedEndDate,updatedAt:rangeTask.updatedAt}};
 await page.evaluate(proposal=>window.workspaceGanttOptions.onTaskSchedule(proposal),proposal);await tick();assert.equal(store.snapshot().tasks.find(t=>t.id===rangeTask.id).plannedEndDate,'2027-01-13');assert.equal(await page.locator('#project-dialog').count(),0,'Ordinary task scheduling must not open a confirmation dialog');assert.match(await page.locator('#toast').textContent(),/提醒不变/);assert.match(await page.locator('#toast').textContent(),/超出阶段范围/);await page.locator('#toast button').click();await tick();assert.equal(store.snapshot().tasks.find(t=>t.id===rangeTask.id).plannedEndDate,'2027-01-12');assert.equal(store.snapshot().tasks.find(t=>t.id===rangeTask.id).reminderAt,rangeTask.reminderAt);
 const unchanged=JSON.stringify(store.snapshot());failNext='scheduleTaskRange';const failure=await page.evaluate(async proposal=>{try{await window.workspaceGanttOptions.onTaskSchedule(proposal);return '';}catch(error){return error.message;}},{...proposal,expected:{...proposal.expected,updatedAt:store.snapshot().tasks.find(t=>t.id===rangeTask.id).updatedAt}});assert.match(failure,/模拟写入失败/);assert.equal(JSON.stringify(store.snapshot()),unchanged);checks.push('task callback persists both dates without confirmation, preserves reminder, undoes and rejects failed writes atomically');
 while(await page.locator('.project-gantt [data-stage-toggle][aria-expanded="false"]').count())await page.locator('.project-gantt [data-stage-toggle][aria-expanded="false"]').first().click();
 await page.locator(`[data-task-id="${rangeTask.id}"] .gantt-task-bar .gantt-bar-move`).click();await page.locator('.gantt-inspector [name="startDate"]').fill('2027-01-10');await page.locator('.gantt-inspector [name="endDate"]').fill('2027-01-14');failNext='scheduleTaskRange';const beforeFailure=JSON.stringify(store.snapshot());await page.locator('.gantt-apply').click();await page.waitForFunction(()=>document.querySelector('.gantt-feedback')?.textContent.includes('候选日期已保留'));assert.equal(JSON.stringify(store.snapshot()),beforeFailure);assert.match(await page.locator(`[data-task-bar="${rangeTask.id}"]`).getAttribute('title'),/2027-01-08—2027-01-12/);assert.equal(await page.locator('.gantt-inspector [name="endDate"]').inputValue(),'2027-01-14');
 await visibleGanttChecks(360,480,'-failed');await page.setViewportSize({width:1280,height:850});await tick();await page.locator('.gantt-viewport').evaluate(el=>{el.scrollLeft=240;el.scrollTop=210;});await tick();const chartScroll=await page.locator('.gantt-viewport').evaluate(el=>({left:el.scrollLeft,top:el.scrollTop}));savedSession=await page.evaluate(()=>window.captureSessionState());await page.close();await open(1280,850);await page.evaluate(()=>refresh());await tick();assert.equal(await page.locator('.gantt-inspector [name="endDate"]').inputValue(),'2027-01-14');assert.deepEqual(await page.locator('.gantt-viewport').evaluate(el=>({left:el.scrollLeft,top:el.scrollTop})),chartScroll);assert.equal(await page.evaluate(()=>window.workspaceGanttOptions.session.taskDraft.id),rangeTask.id);
 await page.locator('.gantt-apply').click();await page.waitForFunction(()=>document.querySelector('#toast')?.textContent.includes('任务日期已调整'));await tick();assert.equal(store.snapshot().tasks.find(t=>t.id===rangeTask.id).plannedEndDate,'2027-01-14');assert.equal(await page.evaluate(()=>window.workspaceGanttOptions.session.taskDraft),undefined,'Successful parent refresh must not retain the committed candidate');assert.equal(await page.locator('.gantt-inspector [name="startDate"]').inputValue(),'2027-01-10');await page.locator('#toast button').click();await tick();assert.equal(store.snapshot().tasks.find(t=>t.id===rangeTask.id).plannedEndDate,'2027-01-12');checks.push('failed inspector write restores the saved bar, retains candidate and scroll across renderer replacement, then retries and clears draft before refresh');
 for(const [width,height] of [[360,480],[460,680],[1280,850]])await visibleGanttChecks(width,height);checks.push('full app daily Gantt retains at least 120px chart and reachable date fields at three sizes including 360×480');
 await page.locator('.gantt-inspector [name="startDate"]').fill('2027-01-09');await page.evaluate(()=>refresh());await tick();assert.equal(await page.evaluate(()=>document.activeElement.name),'startDate');assert.equal(await page.locator('.gantt-inspector [name="startDate"]').inputValue(),'2027-01-09');
 await page.locator('.gantt-inspector [name="endDate"]').fill('2027-01-15');await page.evaluate(()=>refresh());await tick();assert.equal(await page.evaluate(()=>document.activeElement.name),'endDate');assert.equal(await page.locator('.gantt-inspector [name="endDate"]').inputValue(),'2027-01-15');checks.push('background state refresh keeps focused Gantt date field and both unsaved endpoints');
 await page.setViewportSize({width:1280,height:850});await navigate(other.id);
 assert.equal(await page.getByRole('tablist',{name:'项目视图'}).count(),0);
 await page.locator('[data-stage-new]').click();await page.locator('#sheet-new-stage').fill('打字建阶段');
 await page.locator('#sheet-new-stage').press('Enter');await page.locator('#project-task-title').fill('输入法候选');
 await page.locator('#project-task-title').dispatchEvent('keydown',{key:'Enter',isComposing:true,keyCode:229});
 assert(!store.snapshot().tasks.some(t=>t.title==='输入法候选'));
 await page.locator('#project-task-title').press('Enter');await tick();
 const created=store.snapshot().tasks.find(t=>t.title==='输入法候选'),phase=store.snapshot().stages.find(s=>s.title==='打字建阶段');
 assert.equal(created.stageId,phase.id);assert.equal(created.plannedEndDate,localDay());
 const name=page.locator('#sheet-name-'+created.id);
 await name.fill('已在表中改名');await name.press('Enter');await tick();assert.equal(store.snapshot().tasks.find(t=>t.id===created.id).title,'已在表中改名');
 await name.fill('放弃的改名');await name.press('Escape');assert.equal(await name.inputValue(),'已在表中改名');
 const phaseName=page.locator('#sheet-name-'+phase.id);await phaseName.fill('复习阶段');await phaseName.press('Enter');await tick();
 assert.equal(store.snapshot().stages.find(s=>s.id===phase.id).title,'复习阶段');
 const tr=page.locator(`[data-task-id="${created.id}"]`);
 await tr.locator('.sheet-date').last().click();await tr.locator('input[type=date]').fill(localDay(2));await tick();
 assert.equal(store.snapshot().tasks.find(t=>t.id===created.id).plannedEndDate,localDay(2));
 const handle=tr.locator('.gantt-bar-end');await handle.scrollIntoViewIfNeeded();const box=await handle.boundingBox();
 await page.mouse.move(box.x+4,box.y+6);await page.mouse.down();await page.mouse.move(box.x+52,box.y+6,{steps:5});await page.mouse.up();await tick();
 assert.equal(store.snapshot().tasks.find(t=>t.id===created.id).plannedEndDate,localDay(3));
 await tr.locator('.sheet-detail').click();await page.locator('#detail [name=notes]').fill('通过卡片补充的笔记');
 await page.locator('#detail-form [type=submit]').click();await tick();assert.equal(store.snapshot().tasks.find(t=>t.id===created.id).notes,'通过卡片补充的笔记');
 await page.locator('#detail-close').click();await tick();assert.equal(await page.evaluate(()=>document.activeElement.dataset.detail),created.id);
 checks.push('阶段和任务原位录入、中文选词、改名与放弃、当日排期、单元格编辑、真实指针拉伸、详情保存及返回焦点');
 const longTask=store.addTask({title:'Data representation and pointers',projectId:other.id,stageId:phase.id,plannedDate:localDay()});
 await page.setViewportSize({width:760,height:680});await page.evaluate(()=>refresh());await tick();
 const divider=page.getByRole('separator',{name:'调整阶段和任务列宽'});
 const titleField=page.locator('#sheet-name-'+longTask.id);
 const nameWidth=()=>page.locator('.gantt-name-heading').evaluate(el=>el.getBoundingClientRect().width);
 const labelFits=()=>titleField.evaluate(el=>el.scrollWidth<=el.clientWidth);
 const defaultWidth=await nameWidth(),tasksBeforeResize=store.snapshot().tasks;
 assert.equal(await labelFits(),false);
 async function dragDivider(delta,cancel=false){
  const rect=await divider.boundingBox(),x=rect.x+rect.width/2,y=rect.y+Math.min(rect.height/2,96);
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+delta,y,{steps:6});
  if(cancel)await page.keyboard.press('Escape');
  await page.mouse.up();await tick();
 }
 await dragDivider(164);const preferredWidth=await nameWidth();
 assert.equal(preferredWidth,defaultWidth+164);assert(await labelFits());
 await page.locator('.gantt-viewport').evaluate(el=>{el.scrollLeft=160;el.scrollTop=50;});await tick();
 const widths=await page.locator('.gantt-row .gantt-name').evaluateAll(cells=>cells.map(el=>el.getBoundingClientRect().width));
 assert(widths.every(w=>w===preferredWidth));
 await dragDivider(-48,true);assert.equal(await nameWidth(),preferredWidth);
 await dragDivider(-48);assert.equal(await nameWidth(),preferredWidth-48);
 await divider.press('ArrowRight');const savedWidth=preferredWidth-32;assert.equal(await nameWidth(),savedWidth);
 await page.setViewportSize({width:360,height:480});await tick();
 assert(await nameWidth()<=await page.locator('.gantt-viewport').evaluate(el=>el.clientWidth-64));
 await page.setViewportSize({width:760,height:680});await tick();assert.equal(await nameWidth(),savedWidth);
 await navigate(project.id);assert.equal(await nameWidth(),defaultWidth);
 await navigate(other.id);assert.equal(await nameWidth(),savedWidth);
 await page.evaluate(()=>sessionStorage.clear());await page.reload();await navigate(other.id);
 assert.equal(await nameWidth(),savedWidth);
 await divider.dblclick();assert.equal(await nameWidth(),defaultWidth);
 assert.deepEqual(store.snapshot().tasks,tasksBeforeResize);
 checks.push('任务列整条边界可拖宽读全长标题、拖窄或取消，横向滚动时各行对齐，窄窗保留日期格并按项目记住宽度');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({passed:true,mode:'Headless Chromium + full real UI and isolated Store; no desktop control',data,checks},null,2));console.log(checks.map(x=>'PASS '+x).join('\n'));
 }finally{await browser?.close();store.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
