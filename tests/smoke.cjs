const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('dist/app.js', 'utf8');
const elements = new Map();
function element(selector) {
  if (!elements.has(selector)) elements.set(selector, {
    textContent:'', innerHTML:'', value:'', hidden:false, style:{}, dataset:{}, disabled:false,
    readyState:1, currentTime:8, duration:100, paused:true,
    classList:{add(){},remove(){},toggle(){}}, addEventListener(){},
    querySelector(selector){return element(selector)}, scrollTo(){}, close(){}, showModal(){},
    pause(){this.paused=true}, async play(){this.paused=false}, focus(){}
  });
  return elements.get(selector);
}
let stored=null, fail=false;
const context = vm.createContext({
  document:{querySelector(selector){return selector==='dialog[open]'?null:element(selector)},querySelectorAll(){return []},addEventListener(){},createElement(){return element('created')},body:{append(){}}},
  window:{scrollTo(){},addEventListener(){}}, history:{replaceState(){}}, location:{hash:''},
  localStorage:{getItem(){return stored},setItem(k,v){if(fail)throw Error('quota');stored=v}},
  console, URL, Blob, Intl, Date, JSON, Number, Math, String, Object, Array, Error, structuredClone,
  setTimeout(){return 0},clearTimeout(){},setInterval(){},crypto:require('node:crypto').webcrypto,
});
vm.runInContext(source,context);
const run = code => vm.runInContext(code,context);
const valid={format:'our-little-world',version:1,data:{start:'2024-01-01',note:'hi',memories:[{id:'1',title:'day',date:'2024-01-02',text:'hello',image:''}],wishes:[],dates:[]}};
context.backup=valid;
assert.equal(run('validateBackup(backup).memories[0].title'),'day');
context.bad={...valid,data:{...valid.data,memories:[{id:'1',title:'bad',date:'2024-02-31',text:'x',image:''}]}};
assert.throws(()=>run('validateBackup(bad)'),/格式不正确/);
context.bad={...valid,data:{...valid.data,memories:[{id:'1',title:'bad',date:'2024-01-01',text:'x',image:'https://example.com/private'}]}};
assert.throws(()=>run('validateBackup(bad)'),/格式不正确/);
run("data.note='first'; save()");
fail=true;
assert.equal(run("data.note='unsaved'; save()"),false);
assert.equal(run('data.note'),'first');
fail=false;
const sent=[];
context.testChannel={readyState:'open',send(s){sent.push(JSON.parse(s))}};
run("role='host'; movie={name:'film.mp4',size:10}; setupChannel(testChannel)");
context.testChannel.onmessage({data:JSON.stringify({type:'request-state'})});
assert.deepEqual(sent.pop(),{type:'state',time:8,paused:true});
run("role='guest'");
context.testChannel.onmessage({data:JSON.stringify({type:'request-state'})});
assert.equal(sent.length,0);
assert.equal(run("daysToDate('2024-02-29',new Date(2025,1,27))"),1);
assert.equal(run("daysToDate('2024-02-29',new Date(2025,1,28))"),0);
assert.equal(run("daysToDate('2027-01-01',new Date(2026,0,1))"),365);
run("data.memories=[{id:'m1',title:'海边',date:'2024-01-02',text:'一起看日落',image:'data:image/jpeg;base64,YWJj'},{id:'m2',title:'山里',date:'2024-01-03',text:'一起散步',image:''}]; save(); render()");
element('#memory-search').value='日落';
run('renderMemories(data.memories)');
assert.match(element('#memory-list').innerHTML,/海边/);
assert.doesNotMatch(element('#memory-list').innerHTML,/山里/);
assert.match(element('#memory-count').textContent,/1/);
context.formData={get(name){return {title:'海边新标题',date:'2024-01-02',text:'记得那天',photo:null,removePhoto:null}[name]}};
(async()=>{
  run('openMemory(data.memories[0])');
  assert.equal(await run('onSubmit(formData)'),true);
  assert.equal(run('data.memories[0].title'),'海边新标题');
  assert.equal(run('data.memories[0].image'),'data:image/jpeg;base64,YWJj');
  context.formData={get(name){return {title:'海边',date:'2024-01-02',text:'记得那天',photo:null,removePhoto:'on'}[name]}};
  run('openMemory(data.memories[0])');
  assert.equal(await run('onSubmit(formData)'),true);
  assert.equal(run('data.memories[0].image'),'');
  run('openMemory(data.memories[0])');
  fail=true;
  assert.equal(await run('onSubmit(formData)'),false);
  fail=false;
  context.formData={get(name){return {title:'重试成功',date:'2024-01-02',text:'记得那天',photo:null,removePhoto:null}[name]}};
  assert.equal(await run('onSubmit(formData)'),true);
  assert.equal(run('data.memories[0].title'),'重试成功');
  run("data.wishes=[{id:'w',title:'旧心愿',done:true}]; data.dates=[{id:'d',title:'旧日期',date:'2024-01-01'}]; save(); openWish(data.wishes[0])");
  context.formData={get(){return '新心愿'}};
  assert.equal(run('onSubmit(formData)'),true);
  assert.equal(run('data.wishes[0].title'),'新心愿');
  assert.equal(run('data.wishes[0].done'),true);
  run('openDate(data.dates[0])');
  context.formData={get(name){return {title:'新日期',date:'2025-02-02'}[name]}};
  assert.equal(run('onSubmit(formData)'),true);
  assert.equal(run('data.dates[0].date'),'2025-02-02');
  context.cloudCalls=[];
  run(`
    signedIn=true;
    privatePhotoStorage=true;
    revision=0;
    data=emptySpace();
    savedData=structuredClone(data);
    data.memories.push({id:'c',title:'云照片',date:'2026-01-01',text:'共享',image:'data:image/jpeg;base64,/9j/2Q=='});
    api=async (path,options)=>{
      cloudCalls.push(path);
      if(path==='photo')return {image:'photo:'+'a'.repeat(64)};
      return {revision:options.body.revision+1,data:options.body.data};
    };
  `);
  assert.equal(await run('saveSharedSpace()'),true);
  assert.deepEqual(context.cloudCalls,['photo','space']);
  assert.equal(run('data.memories[0].image'),'photo:'+'a'.repeat(64));
  assert.match(run('photoSrc(data.memories[0].image)'),/^\/api\/photo\?id=/);
  context.cloudCalls.length=0;
  run("data.note='更新便签'");
  assert.equal(await run('saveSharedSpace()'),true);
  assert.deepEqual(context.cloudCalls,['space']);
  console.log('通过：备份校验、保存回滚、影院状态请求、纪念日、相册搜索与编辑');
})().catch(err=>{console.error(err);process.exitCode=1});
