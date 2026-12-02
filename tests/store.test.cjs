const {testDirectory}=require('./test-paths.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {Store,today,validateBackup}=require('../src/store.cjs');
function setup(t){const dir=testDirectory('planner-test-');const file=path.join(dir,'test.db');let s=new Store(file);t.after(()=>{s.close();fs.rmSync(dir,{recursive:true,force:true});});return {get s(){return s},reopen(){s.close();s=new Store(file);return s}};}
test('half-star ratings survive reopening and backup without changing note order or Markdown',t=>{
 const x=setup(t),note=x.s.addKnowledge({title:'例题',content:'# 解法',toc:true});
 assert.equal(note.rating,2.5);
 for(let step=1;step<=10;step++)assert.equal(x.s.rateKnowledge(note.id,step/2),step/2);
 x.s.rateKnowledge(note.id,2.5);
 assert.deepEqual(x.reopen().snapshot().knowledge,[{...note,rating:2.5}]);
 const backup=x.s.exportBackup();x.s.deleteKnowledge(note.id);x.s.restoreBackup(backup);
 assert.deepEqual(x.s.snapshot().knowledge,[{...note,rating:2.5}]);
 for(const invalid of [0,-1,5.5,1.25,'2',null,NaN]){
  assert.throws(()=>x.s.rateKnowledge(note.id,invalid));
  const bad=structuredClone(backup);bad.knowledge[0].rating=invalid;assert.throws(()=>x.s.restoreBackup(bad));
 }
 x.s.db.exec('PRAGMA query_only=ON');assert.throws(()=>x.s.rateKnowledge(note.id,4));
 assert.equal(x.reopen().snapshot().knowledge[0].rating,2.5);
 delete backup.knowledge[0].rating;x.s.restoreBackup(backup);
 assert.deepEqual(x.s.snapshot().knowledge,[note]);
});
test('opening an older library and restoring its backup give only unrated notes the default score',t=>{
 const x=setup(t),unrated=x.s.addKnowledge({title:'旧笔记',tags:['学习'],toc:true}),rated=x.s.addKnowledge({title:'已评分',pinned:true});
 x.s.rateKnowledge(rated.id,0.5);
 const expected=[{...unrated,rating:2.5},{...rated,rating:0.5}],backup=x.s.exportBackup();
 delete backup.knowledge[0].rating;
 const raw=JSON.parse(x.s.db.prepare('SELECT data FROM planner_state WHERE id=1').get().data);
 delete raw.knowledge[0].rating;
 x.s.db.prepare('UPDATE planner_state SET data=? WHERE id=1').run(JSON.stringify(raw));
 assert.deepEqual(x.reopen().snapshot().knowledge,expected);
 assert.deepEqual(x.reopen().exportBackup().knowledge,expected);
 x.s.rateKnowledge(unrated.id,5);
 x.s.restoreBackup(backup);
 assert.deepEqual(x.reopen().snapshot().knowledge,expected);
});
test('persists validated tasks and returns independent snapshots',t=>{const x=setup(t);const a=x.s.addTask({title:'  读书  ',plannedDate:today()});assert.equal(a.title,'读书');x.s.snapshot().tasks[0].title='wrong';assert.equal(x.reopen().snapshot().tasks[0].title,'读书');for(const patch of [{title:' '},{title:'a'.repeat(201)},{notes:'a'.repeat(10001)},{plannedDate:'2026-02-30'},{priority:'bad'},{reminderAt:'2000-01-01T00:00:00.000Z'}])assert.throws(()=>x.s.updateTask(a.id,patch));assert.equal(x.s.snapshot().tasks[0].title,'读书');});
test('focus replacement and batch schedule undo preserve reminder time',t=>{const {s}=setup(t);const tasks=Array.from({length:4},(_,i)=>s.addTask({title:`任务${i}`,plannedDate:today(),reminderAt:new Date(Date.now()+600000).toISOString()}));tasks.slice(0,3).forEach(a=>s.toggleFocus(a.id));assert.throws(()=>s.toggleFocus(tasks[3].id),/3/);s.toggleFocus(tasks[3].id,tasks[0].id);const before=s.snapshot().tasks;const undo=s.scheduleTasks(tasks.map(a=>a.id),'2030-03-04');assert.ok(s.snapshot().tasks.every(a=>a.focusDate===null));s.undoSchedule(undo);assert.deepEqual(s.snapshot().tasks.map(a=>[a.plannedDate,a.focusDate,a.reminderAt]),before.map(a=>[a.plannedDate,a.focusDate,a.reminderAt]));assert.throws(()=>s.scheduleTasks([tasks[0].id,'missing'],null));assert.equal(s.snapshot().tasks[0].plannedDate,today());});
test('reminders survive restart without duplicates and completion cancels pending delivery',t=>{const x=setup(t);const time=Date.now()+60000;const a=x.s.addTask({title:'提醒',reminderAt:new Date(time).toISOString()});assert.equal(x.s.pollReminders(time-1).length,0);assert.equal(x.s.pollReminders(time).length,1);assert.equal(x.reopen().pollReminders(time+1).length,0);x.s.updateTask(a.id,{status:'done'});x.s.updateTask(a.id,{status:'todo'});assert.equal(x.s.pollReminders(time+2).length,0);const b=x.s.addTask({title:'取消',reminderAt:new Date(time).toISOString()});x.s.updateTask(b.id,{status:'done'});x.s.updateTask(b.id,{status:'todo'});assert.equal(x.s.pollReminders(time+3).length,0);x.s.markRead();assert.ok(x.s.snapshot().events.every(e=>e.readAt));x.s.deleteTask(a.id);assert.equal(x.s.snapshot().events.length,0);});
test('backup validates and restores atomically, excludes device position and consumes past reminders',t=>{const {s}=setup(t);s.setSettings({petPosition:{x:1,y:2},doNotDisturb:true});s.addTask({title:'旧任务'});const backup=s.exportBackup();assert.equal(backup.settings.petPosition,undefined);assert.ok(validateBackup(backup));for(const mutate of [b=>b.schemaVersion=99,b=>b.tasks.push({...b.tasks[0]}),b=>b.tasks[0].status='bad',b=>b.events.push({id:'x',taskId:'missing',title:'x',createdAt:new Date().toISOString(),readAt:null})]){const bad=structuredClone(backup);mutate(bad);assert.throws(()=>s.restoreBackup(bad));assert.equal(s.snapshot().tasks[0].title,'旧任务');}const past=structuredClone(backup);Object.assign(past.tasks[0],{reminderAt:'2000-01-01T00:00:00.000Z',reminderRevision:1,remindedRevision:0});s.restoreBackup(past);assert.equal(s.snapshot().events.length,1);assert.equal(s.pollReminders().length,0);assert.deepEqual(s.snapshot().settings.petPosition,{x:1,y:2});});
test('sqlite write failure does not mutate in-memory state',t=>{const {s}=setup(t);s.addTask({title:'安全'});s.db.exec('PRAGMA query_only=ON');assert.throws(()=>s.addTask({title:'失败'}));assert.equal(s.snapshot().tasks.length,1);s.db.exec('PRAGMA query_only=OFF');s.addTask({title:'恢复'});assert.equal(s.snapshot().tasks.length,2);});
test('rescheduling invalidates old reminder while due title edits remain possible',t=>{const {s}=setup(t);const time=Date.now()+60000;const a=s.addTask({title:'初始',reminderAt:new Date(time).toISOString()});s.updateTask(a.id,{reminderAt:new Date(time+60000).toISOString()});assert.equal(s.pollReminders(time).length,0);assert.equal(s.pollReminders(time+60000).length,1);s.updateTask(a.id,{title:'已提醒仍可编辑'});assert.equal(s.pollReminders(time+120000).length,0);});
test('restore failure preserves both live and persisted records',t=>{const x=setup(t);x.s.addTask({title:'备份内容'});const backup=x.s.exportBackup();x.s.addTask({title:'恢复前内容'});x.s.db.exec('PRAGMA query_only=ON');assert.throws(()=>x.s.restoreBackup(backup));assert.equal(x.s.snapshot().tasks.length,2);assert.equal(x.reopen().snapshot().tasks.length,2);});
test('creation rejects malformed reminder values instead of silently dropping them',t=>{const {s}=setup(t);for(const reminderAt of ['',false,0])assert.throws(()=>s.addTask({title:'任务',reminderAt}));assert.equal(s.snapshot().tasks.length,0);});
test('reopening completed focus preserves it if room and clears it when three other tasks occupy focus',t=>{const {s}=setup(t);const tasks=Array.from({length:4},(_,i)=>s.addTask({title:`任务${i}`,plannedDate:today()}));tasks.slice(0,3).forEach(a=>s.toggleFocus(a.id));s.updateTask(tasks[0].id,{status:'done'});assert.equal(s.updateTask(tasks[0].id,{status:'todo'}).focusDate,today());s.updateTask(tasks[0].id,{status:'done'});s.toggleFocus(tasks[3].id);const reopened=s.updateTask(tasks[0].id,{status:'todo'});assert.equal(reopened.focusDate,null);assert.equal(s.snapshot().tasks.filter(a=>a.status==='todo'&&a.focusDate===today()).length,3);});
test('backup rejects noncanonical task and event identifiers and references',t=>{const {s}=setup(t);s.addTask({title:'安全任务',reminderAt:new Date(Date.now()+60000).toISOString()});s.pollReminders(Date.now()+120000);const backup=s.exportBackup();for(const mutate of [b=>{b.tasks[0].id='x" onclick="alert(1)';b.events[0].taskId=b.tasks[0].id},b=>b.events[0].id='x" onclick="alert(1)',b=>b.events[0].taskId='x" onclick="alert(1)']){const bad=structuredClone(backup);mutate(bad);assert.throws(()=>s.restoreBackup(bad));}const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;assert.match(backup.tasks[0].id,uuid);assert.match(backup.events[0].id,uuid);});
test('schedule undo restores dates while preserving current focus slots and reports skipped focus',t=>{const {s}=setup(t);const tasks=['A','B','C','D'].map(title=>s.addTask({title,plannedDate:today()}));tasks.slice(0,3).forEach(a=>s.toggleFocus(a.id));const undo=s.scheduleTasks([tasks[0].id],'2030-01-01');s.toggleFocus(tasks[3].id);assert.deepEqual(s.undoSchedule(undo),{focusSkipped:['A']});assert.equal(s.snapshot().tasks.find(a=>a.id===tasks[0].id).plannedDate,today());assert.deepEqual(s.snapshot().tasks.filter(a=>a.focusDate===today()).map(a=>a.title),['B','C','D']);const next=s.scheduleTasks([tasks[1].id],'2030-01-01');assert.deepEqual(s.undoSchedule(next),{focusSkipped:[]});});

test('knowledge CRUD validates Unicode lengths, survives restart and failed writes',t=>{const x=setup(t);const k=x.s.addKnowledge({title:'  记住它  ',content:'第一行\n第二行 <script>',pinned:false});assert.equal(k.title,'记住它');assert.equal(x.reopen().snapshot().knowledge[0].content,k.content);x.s.updateKnowledge(k.id,{pinned:true,title:'新标题'});assert.equal(x.s.snapshot().knowledge[0].pinned,true);const unicode=x.s.addKnowledge({title:'🌿'.repeat(200),content:'🌿'.repeat(50000)});for(const patch of [{title:' '},{title:'🌿'.repeat(201)},{content:'🌿'.repeat(50001)},{pinned:1},{id:'bad'}])assert.throws(()=>x.s.updateKnowledge(k.id,patch));const before=x.s.snapshot();x.s.db.exec('PRAGMA query_only=ON');assert.throws(()=>x.s.updateKnowledge(k.id,{title:'丢失'}));assert.throws(()=>x.s.deleteKnowledge(k.id));assert.deepEqual(x.s.snapshot(),before);x.s.db.exec('PRAGMA query_only=OFF');x.s.deleteKnowledge(unicode.id);assert.equal(x.reopen().snapshot().knowledge.length,1);});
test('legacy SQLite snapshot upgrades without losing tasks and events',t=>{const {s}=setup(t);s.addTask({title:'旧任务',reminderAt:new Date(Date.now()+60000).toISOString()});s.pollReminders(Date.now()+120000);const legacy=s.snapshot();delete legacy.knowledge;s.db.prepare('UPDATE planner_state SET data=? WHERE id=1').run(JSON.stringify(legacy));const row=s.db.prepare('SELECT data FROM planner_state').get();const {DatabaseSync}=require('node:sqlite');const dir=testDirectory('legacy-memory-');const file=path.join(dir,'state.db');const db=new DatabaseSync(file);db.exec('CREATE TABLE planner_state (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');db.prepare('INSERT INTO planner_state VALUES(1,?)').run(row.data);db.close();const upgraded=new Store(file);assert.deepEqual(upgraded.snapshot().tasks,legacy.tasks);assert.deepEqual(upgraded.snapshot().events,legacy.events);assert.deepEqual(upgraded.snapshot().knowledge,[]);assert.deepEqual(JSON.parse(upgraded.db.prepare('SELECT data FROM planner_state').get().data).knowledge,[]);upgraded.close();fs.rmSync(dir,{recursive:true,force:true});});
test('knowledge v2 backups validate and v1 restore replaces knowledge safely',t=>{const {s}=setup(t);s.addTask({title:'任务保留'});s.addKnowledge({title:'内容保留',content:'正文'});const backup=s.exportBackup();assert.equal(backup.schemaVersion,6);assert.equal(backup.knowledge.length,1);for(const mutate of [b=>delete b.knowledge,b=>b.knowledge.push({...b.knowledge[0]}),b=>b.knowledge[0].id='bad',b=>b.knowledge[0].pinned='yes',b=>b.knowledge[0].content=null,b=>b.knowledge[0].updatedAt='yesterday']){const bad=structuredClone(backup);mutate(bad);assert.throws(()=>s.restoreBackup(bad));assert.equal(s.snapshot().knowledge.length,1);}s.deleteKnowledge(backup.knowledge[0].id);s.restoreBackup(backup);assert.deepEqual(s.snapshot().knowledge,backup.knowledge);const v1=structuredClone(backup);v1.schemaVersion=1;delete v1.knowledge;s.restoreBackup(v1);assert.deepEqual(s.snapshot().knowledge,[]);assert.equal(s.snapshot().tasks[0].title,'任务保留');});

test('knowledge creation rejects malformed fields and failed restore preserves knowledge on disk',t=>{const x=setup(t);for(const input of [{title:'知识',content:null},{title:'知识',pinned:null},{title:'知识',pinned:0}])assert.throws(()=>x.s.addKnowledge(input));const k=x.s.addKnowledge({title:'原知识',content:'保留'});const backup=x.s.exportBackup();backup.knowledge[0].content='替换';x.s.db.exec('PRAGMA query_only=ON');assert.throws(()=>x.s.restoreBackup(backup));assert.equal(x.reopen().snapshot().knowledge[0].content,'保留');assert.equal(x.s.snapshot().knowledge[0].id,k.id);});
test('native summary omits task and knowledge bodies and returns independent settings',t=>{const {s}=setup(t);s.addKnowledge({title:'知识',content:'大量正文'});s.addTask({title:'完成项'});const item=s.snapshot().tasks[0];s.updateTask(item.id,{status:'done'});const summary=s.summary();assert.deepEqual(Object.keys(summary).sort(),['done','settings','unread']);assert.equal(summary.done,1);summary.settings.petVisible=false;assert.equal(s.summary().settings.petVisible,true);});
test('acknowledging existing reminders clears pet dot, preserves records, and new reminders light it again',t=>{const x=setup(t),s=x.s;const now=Date.now();s.addTask({title:'提醒一',reminderAt:new Date(now+60000).toISOString()});s.pollReminders(now+61000);const ids=s.snapshot().events.map(e=>e.id);s.markRead(ids);assert.equal(s.summary().unread,0);assert.equal(s.snapshot().events.length,1);s.addTask({title:'提醒二',reminderAt:new Date(now+120000).toISOString()});s.pollReminders(now+121000);s.markRead(ids);assert.equal(s.summary().unread,1);s.markRead();assert.equal(x.reopen().summary().unread,0);assert.equal(x.s.snapshot().events.length,2);});

test('knowledge outline preference persists and round-trips without rewriting Markdown',t=>{
 const x=setup(t),content='# 原始正文\n\n## 细节';
 const k=x.s.addKnowledge({title:'带目录',content,toc:true});
 assert.equal(k.toc,true);
 assert.equal(x.reopen().snapshot().knowledge[0].toc,true);
 const backup=x.s.exportBackup();
 x.s.updateKnowledge(k.id,{toc:false});
 x.s.restoreBackup(backup);
 assert.equal(x.s.snapshot().knowledge[0].toc,true);
 assert.equal(x.s.snapshot().knowledge[0].content,content);
 x.s.updateKnowledge(k.id,{toc:false});
 assert.equal(x.reopen().snapshot().knowledge[0].toc,false);
 assert.equal(x.s.addKnowledge({title:'默认关闭'}).toc,false);
});
test('outline preference accepts legacy omission but rejects invalid values and failed writes',t=>{
 const x=setup(t),k=x.s.addKnowledge({title:'原文',content:'# 标题',toc:true});
 const backup=x.s.exportBackup();delete backup.knowledge[0].toc;
 x.s.restoreBackup(backup);assert.equal(x.reopen().snapshot().knowledge[0].toc,undefined);
 for(const toc of [null,'yes',1,[],{}]){
  assert.throws(()=>x.s.addKnowledge({title:'错误',toc}));
  assert.throws(()=>x.s.updateKnowledge(k.id,{toc}));
  const bad=structuredClone(backup);bad.knowledge[0].toc=toc;
  assert.throws(()=>x.s.restoreBackup(bad));
 }
 const before=x.s.snapshot();x.s.db.exec('PRAGMA query_only=ON');
 assert.throws(()=>x.s.updateKnowledge(k.id,{toc:true}));
 assert.deepEqual(x.s.snapshot(),before);
 assert.deepEqual(x.reopen().snapshot(),before);
});
