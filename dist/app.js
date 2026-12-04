'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const key='little-world-v1';
const emptySpace=()=>({start:'',note:'今天也要记得好好吃饭，\n然后，想我一下。',memories:[],wishes:[],dates:[]});
function readLocalSpace() {
  try { return {...emptySpace(),...JSON.parse(localStorage.getItem(key))}; } catch { return emptySpace(); }
}
let data=readLocalSpace();
let savedData=JSON.parse(JSON.stringify(data));
let signedIn=false, revision=0, saving=false, privatePhotoStorage=false;
function save(){
  if(signedIn)return saveSharedSpace();
  try{localStorage.setItem(key,JSON.stringify(data));savedData=JSON.parse(JSON.stringify(data));return true}
  catch{data=JSON.parse(JSON.stringify(savedData));render();toast('保存失败，已有记录未改变。请导出备份或减少照片后重试');return false}
}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function toast(message){
  if(toast.active)toast.active.classList.remove('visible');
  const dialog=document.querySelector('dialog[open]');
  const status=dialog?.querySelector('.dialog-status')||$('#toast');
  status.textContent=message;
  status.classList.add('visible');
  toast.active=status;
  clearTimeout(toast.timer);
  toast.timer=setTimeout(()=>status.classList.remove('visible'),3500);
}
const names={home:'小家首页',memories:'时光相册',cinema:'私人影院',wishes:'心愿清单',dates:'纪念日'};
function showPage(page){
  const current=Object.hasOwn(names,page)?page:'home';
  $$('.page').forEach(section=>section.classList.toggle('active',section.id===current));
  $$('#nav button').forEach(button=>{
    const active=button.dataset.page===current;
    button.classList.toggle('active',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  $('#top-label').textContent=names[current];
  window.scrollTo(0,0);
}
function navigate(page){
  if(location.hash!==`#${page}`)history.pushState(null,'',`#${page}`);
  showPage(page);
}
$('#nav').addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b)navigate(b.dataset.page)});
document.addEventListener('click',e=>{const b=e.target.closest('[data-go]');if(b)navigate(b.dataset.go)});
window.addEventListener('hashchange',()=>showPage(location.hash.slice(1)));
showPage(location.hash.slice(1));
$('#today').textContent=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'}).format(new Date());
function daysSince(s){if(!s)return '—';const start=new Date(`${s}T00:00:00`);if(Number.isNaN(+start))return '—';const today=new Date();today.setHours(0,0,0,0);return Math.max(0,Math.round((today-start)/86400000));}
function upcomingDate(value,now=new Date()){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const original=new Date(value+'T00:00:00Z');
  if(!Number.isFinite(+original)||original.toISOString().slice(0,10)!==value)return null;
  const year=now.getFullYear();
  const today=Date.UTC(year,now.getMonth(),now.getDate());
  const month=original.getUTCMonth(),day=original.getUTCDate();
  const occurrence=y=>Date.UTC(y,month,Math.min(day,new Date(Date.UTC(y,month+1,0)).getUTCDate()));
  const thisYear=occurrence(year);
  const next=+original>today?+original:thisYear>=today?thisYear:occurrence(year+1);
  return {at:next,days:Math.round((next-today)/86400000)};
}
function daysToDate(value,now){return upcomingDate(value,now)?.days??Infinity}
function dateUntil(s){const n=daysToDate(s);return !Number.isFinite(n)?'':n===0?'就是今天':`还有 ${n} 天`}
const anniversaryFormat=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'});
function renderUpcomingAnniversary(){
  let nearest;
  const now=new Date();
  for(const entry of data.dates){
    const date=upcomingDate(entry.date,now);
    if(date&&(!nearest||date.days<nearest.days))nearest={...date,title:entry.title};
  }
  $('#next-date-title').textContent=nearest?.title||'下一个值得纪念的日子';
  $('#next-date-caption').textContent=nearest?anniversaryFormat.format(nearest.at):'生日、初次见面，或一个特别的日子';
  $('#next-date-count').hidden=!nearest;
  $('#next-date-count').textContent=nearest?(nearest.days===0?'今天':`${nearest.days} 天后`):'';
  const action=$('#next-date-action');
  action.textContent=nearest?'查看纪念日':'添加纪念日';
  action.onclick=()=>{navigate('dates');if(!nearest)openDate()};
}
function photoSrc(image){return image.startsWith('photo:')?'/api/photo?id='+encodeURIComponent(image.slice(6)):image}
function renderMemories(mem){const term=$('#memory-search').value.trim().toLocaleLowerCase();const filtered=mem.filter(m=>`${m.title}\n${m.text}\n${m.date}`.toLocaleLowerCase().includes(term));$('#memory-count').textContent=term?`找到 ${filtered.length} 条回忆`:`共 ${mem.length} 条回忆`;
$('#memory-list').innerHTML=filtered.length?filtered.map(m=>`<article class="memory-item"><div class="memory-image">${m.image?`<img src="${esc(photoSrc(m.image))}" alt="${esc(m.title)}的照片">`:'✳'}</div><div class="memory-content"><small>${esc(m.date)}</small><h3>${esc(m.title)}</h3><p>${esc(m.text)}</p><div class="item-actions"><button class="edit" data-edit="memory" data-id="${esc(m.id)}">编辑</button><button class="delete" data-delete="memory" data-id="${esc(m.id)}">删除</button></div></div></article>`).join(''):term?'<div class="empty-state">没有找到相关回忆，试试其他关键词。</div>':'<div class="empty-state">每一段故事都有一个开始。<br>点击「记录一刻」，收藏你们的第一份回忆。</div>'}
function render(){ $('#days').textContent=daysSince(data.start);$('#start-label').textContent=data.start?`从 ${data.start} 开始`:'设置在一起的日子，开始记录';$('#note-preview').textContent=data.note;
renderUpcomingAnniversary();
const mem=[...data.memories].sort((a,b)=>b.date.localeCompare(a.date));$('#recent').innerHTML=mem.length?mem.slice(0,3).map(m=>`<article class="recent-item">${m.image?`<img class="recent-photo" src="${esc(photoSrc(m.image))}" alt="${esc(m.title)}的照片">`:''}<strong>${esc(m.title)}</strong><p>${esc(m.date)} · ${esc(m.text.slice(0,28))}</p></article>`).join(''):'<div class="recent-empty">你们的故事，正等着被写下。去时光相册记录第一刻吧。 ♡</div>';
renderMemories(mem);
$('#wish-list').innerHTML=data.wishes.length?data.wishes.map(w=>`<article class="list-item ${w.done?'done':''}"><input class="check" type="checkbox" data-wish="${esc(w.id)}" aria-label="标记${esc(w.title)}完成" ${w.done?'checked':''}><div class="details"><h3>${esc(w.title)}</h3><span class="item-meta">${w.done?'已经一起完成 ♡':'期待和你一起完成'}</span></div><div class="item-actions"><button class="edit" data-edit="wish" data-id="${esc(w.id)}">编辑</button><button class="delete" data-delete="wish" data-id="${esc(w.id)}">删除</button></div></article>`).join(''):'<div class="empty-state">把想和对方一起做的事写下来吧。<br>每个小小心愿，都值得期待。</div>';
const dates=[...data.dates].sort((a,b)=>daysToDate(a.date)-daysToDate(b.date));$('#date-list').innerHTML=dates.length?dates.map(d=>`<article class="list-item"><div class="date-badge">${esc(d.date.slice(5).replace('-',' / '))}</div><div class="details"><h3>${esc(d.title)}</h3><span class="item-meta">${esc(d.date)} · ${dateUntil(d.date)}</span></div><div class="item-actions"><button class="edit" data-edit="date" data-id="${esc(d.id)}">编辑</button><button class="delete" data-delete="date" data-id="${esc(d.id)}">删除</button></div></article>`).join(''):'<div class="empty-state">把特别的日子记在这里，<br>每一年都能一起庆祝。</div>'}
render();
$('#memory-search').addEventListener('input',()=>renderMemories([...data.memories].sort((a,b)=>b.date.localeCompare(a.date))));
const modal=$('#modal'),form=$('#modal-form');let onSubmit;
function openModal(title,fields,handler){$('#modal-title').textContent=title;$('#modal-fields').innerHTML=fields;modal.querySelector('.dialog-status').classList.remove('visible');onSubmit=handler;modal.showModal()}
function closeEditor(){if(!form.querySelector('[type="submit"]').disabled)modal.close()}
$('#modal-close').onclick=$('#modal-cancel').onclick=closeEditor;
modal.addEventListener('click',e=>{if(e.target===modal)closeEditor()});
modal.addEventListener('cancel',e=>{if(form.querySelector('[type="submit"]').disabled)e.preventDefault()});
form.addEventListener('submit',async e=>{e.preventDefault();const button=form.querySelector('[type="submit"]');if(button.disabled||saving)return;button.disabled=true;try{if(await onSubmit(new FormData(form))!==false){modal.close();render()}}catch(err){toast(err.message||'无法保存，请重试')}finally{button.disabled=false}});
const dateField=(name,label,val='')=>`<label>${label}<input type="date" name="${name}" value="${esc(val)}" required></label>`;
function openSettings() {openModal('设置我们的小家',dateField('start','我们在一起的日子',data.start),fd=>{const start=String(fd.get('start'));if(start>new Date().toLocaleDateString('sv-SE')){toast('在一起的日子不能晚于今天');return false}data.start=start;return save()})}
$('#settings-open').onclick=$('#set-date').onclick=openSettings;
$('#edit-note').onclick=()=>openModal('写给你的一张便签',`<label>想对你说<textarea name="note" maxlength="160" required>${esc(data.note)}</textarea></label>`,fd=>{data.note=String(fd.get('note'));return save()});
function openWish(existing){openModal(existing?'编辑心愿':'添加一个心愿',`<label>想一起做什么？<input name="title" maxlength="80" value="${esc(existing?.title||'')}" placeholder="例如：一起去看海" required></label>`,fd=>{const title=String(fd.get('title')).trim();if(!title){toast('请填写心愿');return false}if(existing){const current=data.wishes.find(x=>x.id===existing.id);if(!current)throw Error('这条心愿已不存在');current.title=title}else data.wishes.unshift({id:crypto.randomUUID(),title,done:false});return save()})}
function openDate(existing){openModal(existing?'编辑纪念日':'添加纪念日',`<label>这个日子叫做<input name="title" maxlength="60" value="${esc(existing?.title||'')}" placeholder="例如：第一次见面" required></label>`+dateField('date','日期',existing?.date||''),fd=>{const title=String(fd.get('title')).trim();if(!title){toast('请填写纪念日名称');return false}if(existing){const current=data.dates.find(x=>x.id===existing.id);if(!current)throw Error('这个纪念日已不存在');current.title=title;current.date=String(fd.get('date'))}else data.dates.push({id:crypto.randomUUID(),title,date:String(fd.get('date'))});return save()})}
$('#add-wish').onclick=()=>openWish();$('#add-date').onclick=()=>openDate();
async function preparePhoto(file){if(file.size>15000000)throw Error('请选择小于 15 MB 的照片');if(!/^image\/(jpeg|png|webp|gif)$/.test(file.type))throw Error('请选择 JPG、PNG、WebP 或 GIF 照片');const url=URL.createObjectURL(file);try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('照片无法读取，请换一张试试'));img.src=url});const scale=Math.min(1,1400/Math.max(img.naturalWidth,img.naturalHeight));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));const ctx=canvas.getContext('2d');if(!ctx)throw Error('无法处理照片，请换一张试试');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/jpeg',.8)}finally{URL.revokeObjectURL(url)}}
function openMemory(existing){const hasImage=!!existing?.image;openModal(existing?'编辑这一刻':'记录这一刻',`<label>给这一天起个名字<input name="title" maxlength="60" value="${esc(existing?.title||'')}" placeholder="例如：一起散步的下午" required></label>`+dateField('date','日期',existing?.date||new Date().toLocaleDateString('sv-SE'))+`<label>想记下什么<textarea name="text" maxlength="2000" placeholder="写下这一天的小故事…" required>${esc(existing?.text||'')}</textarea></label><label>${hasImage?'更换照片（不选择则保留原照片）':'添加一张照片（可选，自动压缩）'}<input name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>${hasImage?'<label class="remove-photo"><input type="checkbox" name="removePhoto"> 删除原照片</label>':''}`,async fd=>{const title=String(fd.get('title')).trim(),text=String(fd.get('text')).trim();if(!title||!text){toast('请填写标题和故事');return false}const current=existing?data.memories.find(x=>x.id===existing.id):null;if(existing&&!current)throw Error('这条回忆已不存在');let image=current?.image||'';const f=fd.get('photo');if(f&&f.size)image=await preparePhoto(f);else if(fd.get('removePhoto'))image='';const values={title,date:String(fd.get('date')),text,image};if(current)Object.assign(current,values);else data.memories.push({id:crypto.randomUUID(),...values});return save()})}
$('#add-memory').onclick=()=>openMemory();
$('#quick-memory').onclick=()=>openMemory();
const backupDialog=$('#backup-dialog');
$('#backup-open').onclick=()=>{backupDialog.querySelector('.dialog-status').classList.remove('visible');backupDialog.showModal()};
$('#backup-close').onclick=()=>backupDialog.close();
$('#pick-backup').onclick=()=>$('#import-data').click();
backupDialog.addEventListener('click',e=>{if(e.target===backupDialog)backupDialog.close()});
$('#export-data').onclick=async()=>{
  const button=$('#export-data');
  if(button.disabled)return;
  button.disabled=true;
  try{
    const backup=structuredClone(data);
    for(const memory of backup.memories){
      if(!memory.image.startsWith('photo:'))continue;
      const response=await fetch(photoSrc(memory.image),{credentials:'same-origin',cache:'no-store'});
      if(!response.ok)throw Error('照片暂时无法读取，请稍后再导出备份');
      const photo=await response.blob();
      memory.image=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(Error('照片无法读取'));
        reader.readAsDataURL(photo);
      });
    }
    const blob=new Blob([JSON.stringify({format:'our-little-world',version:1,exportedAt:new Date().toISOString(),data:backup},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download=`我们的小世界-${new Date().toLocaleDateString('sv-SE')}.json`;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast('备份已导出，请妥善保管');
  }catch(error){toast(error.message||'备份失败，请稍后重试')}
  finally{button.disabled=false}
};
function validateBackup(backup){
  if(!backup||backup.format!=='our-little-world'||backup.version!==1||!backup.data||typeof backup.data!=='object')throw Error('这不是可识别的小世界备份');
  const d=backup.data, str=(x,n)=>typeof x==='string'&&x.length<=n, date=x=>{if(!str(x,10)||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const parsed=new Date(`${x}T00:00:00Z`);return !Number.isNaN(+parsed)&&parsed.toISOString().slice(0,10)===x};
  const id=x=>str(x,100)&&x.length>0, image=x=>str(x,4000000)&&(!x||/^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(x));
  if(!str(d.start,10)||(d.start&&!date(d.start))||!str(d.note,160)||!Array.isArray(d.memories)||!Array.isArray(d.wishes)||!Array.isArray(d.dates))throw Error('备份内容不完整，无法恢复');
  if(d.memories.length>1000||d.wishes.length>1000||d.dates.length>1000||!d.memories.every(x=>x&&id(x.id)&&str(x.title,60)&&date(x.date)&&str(x.text,2000)&&image(x.image))||!d.wishes.every(x=>x&&id(x.id)&&str(x.title,80)&&typeof x.done==='boolean')||!d.dates.every(x=>x&&id(x.id)&&str(x.title,60)&&date(x.date)))throw Error('备份内容格式不正确，无法恢复');
  return {start:d.start,note:d.note,memories:d.memories.map(({id,title,date,text,image})=>({id,title,date,text,image})),wishes:d.wishes.map(({id,title,done})=>({id,title,done})),dates:d.dates.map(({id,title,date})=>({id,title,date}))};
}
$('#import-data').addEventListener('change',async e=>{
  const file=e.target.files[0];
  e.target.value='';
  if(!file||saving)return;
  try{
    if(file.size>32*1024*1024)throw Error('备份文件过大，无法恢复');
    const restored=validateBackup(JSON.parse(await file.text()));
    if(signedIn){await importToSharedSpace(restored);return}
    if(!confirm('恢复备份会替换当前浏览器的全部记录，确定继续吗？'))return;
    data=restored;
    if(await save()){render();backupDialog.close();toast('备份已恢复')}
  }catch(err){toast(err instanceof SyntaxError?'备份文件无法读取':err.message||'无法恢复备份')}
});
document.addEventListener('change',async e=>{
  if(!e.target.matches('[data-wish]'))return;
  const wish=data.wishes.find(item=>item.id===e.target.dataset.wish);
  if(!wish)return;
  if(saving){e.target.checked=wish.done;return}
  wish.done=e.target.checked;
  await save();
  render();
});
document.addEventListener('click',async e=>{
  const edit=e.target.closest('[data-edit]');
  const remove=e.target.closest('[data-delete]');
  if(saving||(!edit&&!remove))return;
  const control=edit||remove;
  const kind=control.dataset.edit||control.dataset.delete;
  const field={memory:'memories',wish:'wishes',date:'dates'}[kind];
  const id=control.dataset.id;
  if(edit){
    const item=data[field].find(entry=>entry.id===id);
    if(item)({memory:openMemory,wish:openWish,date:openDate}[kind])(item);
  }else if(confirm('确定删除这条内容吗？')){
    data[field]=data[field].filter(item=>item.id!==id);
    await save();
    render();
  }
});
const video=$('#video');let movie=null,movieUrl='',peer=null,channel=null,mic=null,role='',applying=false,remoteFile=null;
$$('[data-pick-movie]').forEach(button=>button.onclick=()=>$('#movie-file').click());
function compareFiles(){if(!movie||!remoteFile)return;if(movie.size!==remoteFile.size)toast('双方文件大小不同，请检查是否为同一版本');else if(movie.name!==remoteFile.name)toast('双方文件大小一致但文件名不同，请确认片源相同');else toast('双方文件名和大小一致，请确认片源内容相同')}
$('#movie-file').addEventListener('change',e=>{const f=e.target.files[0];if(!f)return;if(movieUrl)URL.revokeObjectURL(movieUrl);movie=f;movieUrl=URL.createObjectURL(f);video.src=movieUrl;$('#video-empty').hidden=true;$('#video-empty').style.display='none';$('#movie-name').textContent=f.name;send({type:'file',name:f.name,size:f.size});if(remoteFile)compareFiles();else toast('电影已选择，连接后可同步播放')});
video.addEventListener('loadedmetadata',()=>{if(role==='host')send({type:'state',time:video.currentTime,paused:video.paused});else send({type:'request-state'})});
video.addEventListener('error',()=>toast('浏览器无法播放此文件，请尝试兼容的 MP4 视频'));
function send(o){if(channel?.readyState==='open')channel.send(JSON.stringify(o))}
function updateStatus(t){$('#connection-status').textContent=t}
function setMicState(enabled){
  const button=$('#mic-button');
  button.textContent=enabled?'🎙 关闭麦克风':'🎙 开启麦克风';
  button.setAttribute('aria-pressed',String(enabled));
}
function closeRoom(){
  const oldPeer=peer;
  const oldChannel=channel;
  peer=null;
  channel=null;
  role='';
  remoteFile=null;
  mic?.getTracks().forEach(track=>track.stop());
  mic=null;
  oldChannel?.close();
  oldPeer?.close();
  $('#remote-audio').srcObject=null;
  $('#mic-button').disabled=false;
  setMicState(false);
  $('#leave-room').hidden=true;
  $('#signal-output-wrap').hidden=true;
  $('#signal-output').value='';
  updateStatus('尚未连接');
}
$('#leave-room').onclick=()=>{
  closeRoom();
  $('#signal-input').value='';
  $('#room-hint').textContent='已断开连接。可以继续本地播放，也可以重新创建或加入连接。';
  $('#create-offer').focus();
};
function makePeer(isHost){
  closeRoom();
  const current=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  peer=current;
  role=isHost?'host':'guest';
  $('#leave-room').hidden=false;
  current.onconnectionstatechange=()=>{
    if(peer!==current)return;
    const state=current.connectionState;
    if(state==='failed'||state==='closed'){
      closeRoom();
      updateStatus(state==='failed'?'连接失败':'连接已关闭');
      $('#room-hint').textContent=state==='failed'?'连接失败，可以更换网络后重试。部分网络需要中转服务。':'连接已关闭，可以重新创建或加入连接。';
      return;
    }
    const status={connected:'已连接 ♡',connecting:'正在连接',disconnected:'连接中断'}[state];
    if(status)updateStatus(status);
  };
  current.ontrack=e=>{if(peer===current)$('#remote-audio').srcObject=e.streams[0]||new MediaStream([e.track])};
  current.ondatachannel=e=>{if(peer===current)setupChannel(e.channel)};
  if(isHost){
    current.addTransceiver('audio',{direction:'sendrecv'});
    setupChannel(current.createDataChannel('cinema'));
  }
  return current;
}
function setupChannel(ch){
  channel=ch;
  ch.onopen=()=>{
    if(channel!==ch)return;
    updateStatus('已连接 ♡');
    $('#room-hint').textContent='双方已连接，可以同步播放。需要说话时再开启麦克风。';
    toast('连接成功，可以一起看电影了');
    if(!movie)return;
    send({type:'file',name:movie.name,size:movie.size});
    if(role==='host'&&video.readyState>0)send({type:'state',time:video.currentTime,paused:video.paused});
    else if(role==='guest')send({type:'request-state'});
  };
  ch.onclose=()=>{
    if(channel!==ch)return;
    closeRoom();
    updateStatus('连接已断开');
    $('#room-hint').textContent='对方已断开连接。可以重新创建或加入连接。';
  };
  ch.onmessage=async e=>{
    if(channel!==ch)return;
    let msg;
    try{msg=JSON.parse(e.data)}catch{return}
    if(!msg||typeof msg!=='object')return;
    if(msg.type==='file'){
      if(typeof msg.name!=='string'||!Number.isFinite(msg.size))return;
      remoteFile={name:msg.name,size:msg.size};
      compareFiles();
      return;
    }
    if(msg.type==='request-state'){
      if(role==='host'&&movie&&video.readyState>0)send({type:'state',time:video.currentTime,paused:video.paused});
      return;
    }
    if(msg.type!=='state'||!movie||video.readyState===0||!Number.isFinite(msg.time)||typeof msg.paused!=='boolean')return;
    applying=true;
    try{
      const time=Math.max(0,Math.min(Number.isFinite(video.duration)?video.duration:msg.time,msg.time));
      if(Math.abs(video.currentTime-time)>.7)video.currentTime=time;
      if(msg.paused)video.pause();
      else await video.play();
    }catch{toast('请点击播放器以允许播放')}
    finally{setTimeout(()=>applying=false,300)}
  };
}
['play','pause','seeked'].forEach(event=>video.addEventListener(event,()=>{if(!applying&&movie)send({type:'state',time:video.currentTime,paused:video.paused})}));setInterval(()=>{if(!applying&&role==='host'&&movie&&!video.paused)send({type:'state',time:video.currentTime,paused:false})},5000);
function gather(pc){return new Promise(resolve=>{
  if(pc.iceGatheringState==='complete')return resolve();
  const finish=()=>{
    clearTimeout(timer);
    pc.removeEventListener('icegatheringstatechange',check);
    pc.removeEventListener('signalingstatechange',check);
    resolve();
  };
  const check=()=>{if(pc.iceGatheringState==='complete'||pc.signalingState==='closed')finish()};
  const timer=setTimeout(finish,12000);
  pc.addEventListener('icegatheringstatechange',check);
  pc.addEventListener('signalingstatechange',check);
})}
function showSignal(s){$('#signal-output-wrap').hidden=false;$('#signal-output').value=JSON.stringify(s)}
function parseSignal(){let value=$('#signal-input').value.trim();if(!value)throw Error('请先粘贴对方的连接码');let d;try{d=JSON.parse(value)}catch{throw Error('连接码格式不正确，请完整复制')}if(!d||!['offer','answer'].includes(d.type)||typeof d.sdp!=='string')throw Error('连接码格式不正确');return d}
function signalBusy(busy){['#create-offer','#answer-offer','#apply-signal','#leave-room'].forEach(id=>$(id).disabled=busy)}
$('#create-offer').onclick=async()=>{
  signalBusy(true);
  try{
    const current=makePeer(true);
    updateStatus('正在生成连接码');
    await current.setLocalDescription(await current.createOffer());
    await gather(current);
    if(peer!==current)return;
    showSignal(current.localDescription.toJSON());
    $('#room-hint').textContent='将连接码发给对方，再把对方的回复码粘贴到上方并确认。';
    updateStatus('等待对方加入');
  }catch{
    closeRoom();
    toast('无法创建连接，请确认浏览器支持 WebRTC 后重试。');
  }finally{signalBusy(false)}
};
$('#answer-offer').onclick=()=>{$('#signal-input').focus();$('#room-hint').textContent='请粘贴对方的连接码，然后点击「确认连接码」。';toast('粘贴对方的连接码后点击确认')};
$('#apply-signal').onclick=async()=>{
  signalBusy(true);
  let incoming;
  try{
    const signal=parseSignal();
    if(signal.type==='answer'){
      if(!peer||role!=='host'||peer.signalingState!=='have-local-offer')throw Error('请先创建新的连接码');
      await peer.setRemoteDescription(signal);
      $('#room-hint').textContent='正在建立连接。连上后双方可以选片并开启麦克风。';
      if(channel?.readyState!=='open')updateStatus('正在连接');
      return;
    }
    incoming=makePeer(false);
    await incoming.setRemoteDescription(signal);
    await incoming.setLocalDescription(await incoming.createAnswer());
    await gather(incoming);
    if(peer!==incoming)return;
    showSignal(incoming.localDescription.toJSON());
    $('#room-hint').textContent='将回复连接码发给创建者，等待对方确认。';
    updateStatus('等待对方确认');
  }catch(error){
    if(incoming&&peer===incoming)closeRoom();
    toast(error.message||'连接失败，请重试');
  }finally{signalBusy(false)}
};
$('#copy-signal').onclick=async()=>{try{await navigator.clipboard.writeText($('#signal-output').value);toast('连接码已复制')}catch{$('#signal-output').select();toast('请手动复制选中的连接码')}};
$('#mic-button').onclick=async()=>{
  const current=peer;
  if(current?.connectionState!=='connected'){toast('请先完成双方连接');return}
  const sender=current.getTransceivers().find(t=>t.receiver.track.kind==='audio')?.sender;
  if(!sender){toast('语音通道尚未准备好');return}
  const button=$('#mic-button');
  button.disabled=true;
  let newStream;
  try{
    if(mic){
      mic.getTracks().forEach(track=>track.stop());
      mic=null;
      setMicState(false);
      await sender.replaceTrack(null);
      if(peer===current)toast('麦克风已关闭');
    }else{
      newStream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(peer!==current)return;
      await sender.replaceTrack(newStream.getAudioTracks()[0]);
      if(peer!==current)return;
      mic=newStream;
      newStream=null;
      setMicState(true);
      toast('麦克风已开启');
    }
  }catch{
    if(peer===current)toast('无法使用麦克风，请检查浏览器权限和设备连接');
  }finally{
    newStream?.getTracks().forEach(track=>track.stop());
    if(peer===current)button.disabled=false;
  }
};

const sharedCollections=['memories','wishes','dates'];
let refreshPromise;
let accessMode='loading';
let lastSyncAt=null;
const syncClock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit'});
const syncLabels={
  local:'本机模式',
  ready:'共享小家已同步',
  checking:'正在检查更新…',
  updates:'有新记录待同步',
  saving:'正在保存到共享小家…',
  offline:'暂时无法同步',
  unsaved:'这次修改未保存'
};

function showSyncStatus(state){
  const status=$('#sync-status');
  status.dataset.state=state;
  const label=$('#sync-label');
  if(label.textContent!==syncLabels[state])label.textContent=syncLabels[state];
  const detail=$('#sync-detail');
  if(state==='local')detail.textContent='记录只保存在当前浏览器';
  else if(state==='offline')detail.textContent='正在显示上次同步的记录';
  else detail.textContent=lastSyncAt?'上次确认 '+syncClock.format(lastSyncAt):'';
  $('#sync-now').disabled=state==='saving'||state==='checking';
}

function confirmSync(){
  lastSyncAt=new Date();
  showSyncStatus('ready');
}

async function api(path,{method='GET',body,knownRevision}={}){
  const headers={Accept:'application/json'};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(knownRevision!==undefined)headers['If-None-Match']=`"${knownRevision}"`;
  const response=await fetch('/api/'+path,{
    method,headers,credentials:'same-origin',cache:'no-store',
    body:body===undefined?undefined:JSON.stringify(body),
    signal:AbortSignal.timeout(method==='PUT'||path==='photo'?60000:12000)
  });
  if(response.status===304)return null;
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result){
    const error=Error(result?.error||'无法连接小家服务，请检查网站是否已启动');
    error.status=response.status;
    throw error;
  }
  return result;
}

function acceptSpace(result){
  revision=result.revision;
  savedData=result.data||emptySpace();
  data=structuredClone(savedData);
}

function mergeSharedSpace(base,edited,latest){
  const merged=structuredClone(latest);
  function same(a,b){return JSON.stringify(a)===JSON.stringify(b)}
  function conflict(){throw Error('另一台设备修改了同一条记录。请先复制你的内容，再关闭并重新打开编辑。')}
  for(const key of ['start','note']){
    if(edited[key]===base[key])continue;
    if(latest[key]!==base[key]&&latest[key]!==edited[key])conflict();
    merged[key]=edited[key];
  }
  for(const field of sharedCollections){
    const index=items=>new Map(items.map(item=>[item.id,item]));
    const before=index(base[field]),after=index(edited[field]),remote=index(latest[field]);
    const ids=new Set([...before.keys(),...after.keys()]);
    for(const id of ids){
      const prior=before.get(id),next=after.get(id),current=remote.get(id);
      if(same(prior,next))continue;
      if(!same(prior,current)&&!same(next,current))conflict();
      if(next)remote.set(id,next);
      else remote.delete(id);
    }
    merged[field]=[...remote.values()];
  }
  return merged;
}

async function saveSharedSpace(){
  const before=savedData,changed=structuredClone(data);
  saving=true;
  showSyncStatus('saving');
  try{
    if(privatePhotoStorage){
      for(const memory of changed.memories){
        if(!memory.image.startsWith('data:image/'))continue;
        let image=memory.image;
        if(!image.startsWith('data:image/jpeg;')){
          const source=await (await fetch(image)).blob();
          image=await preparePhoto(source);
        }
        const result=await api('photo',{method:'POST',body:{image}});
        memory.image=result.image;
      }
    }
    let updated;
    try{
      updated=await api('space',{method:'PUT',body:{revision,data:changed}});
    }catch(error){
      if(error.status!==409)throw error;
      const latest=await api('space');
      const merged=mergeSharedSpace(before,changed,latest.data||emptySpace());
      updated=await api('space',{method:'PUT',body:{revision:latest.revision,data:merged}});
    }
    acceptSpace(updated);
    confirmSync();
    return true;
  }catch(error){
    data=structuredClone(savedData);
    if(error.status===401)showLogin();
    else{
      const unavailable=error instanceof TypeError||error.name==='TimeoutError'||error.status>=500;
      showSyncStatus(unavailable?'offline':'unsaved');
      const message=unavailable?'无法确认这次修改是否已保存。网络恢复后请检查并重试。':
        error.status===409?'另一台设备刚保存了更新，请重试':error.message||'共享保存失败，请重试';
      toast(message);
      render();
    }
    return false;
  }finally{saving=false}
}

function refreshSharedSpace({manual=false}={}){
  if(!signedIn||saving||document.hidden||modal.open||backupDialog.open)return;
  if(manual)showSyncStatus('checking');
  if(refreshPromise)return refreshPromise;
  const previousRevision=revision;
  const isCurrent=()=>signedIn&&!saving&&revision===previousRevision;
  refreshPromise=api('space',{knownRevision:previousRevision}).then(result=>{
    if(!isCurrent())return;
    if(result&&result.revision>revision){
      if(modal.open||backupDialog.open){showSyncStatus('updates');return}
      acceptSpace(result);
      render();
    }
    confirmSync();
  }).catch(error=>{
    if(!isCurrent())return;
    if(error.status===401&&!modal.open&&!backupDialog.open)showLogin();
    else showSyncStatus('offline');
  }).finally(()=>{refreshPromise=null});
  return refreshPromise;
}

async function importToSharedSpace(source){
  const imported=structuredClone(data);
  let count=0;
  for(const field of sharedCollections){
    const ids=new Set(imported[field].map(item=>item.id));
    for(const item of source[field]){
      if(ids.has(item.id))continue;
      imported[field].push(item);
      ids.add(item.id);
      count++;
    }
  }
  const defaults=emptySpace();
  if(!imported.start)imported.start=source.start;
  if(imported.note===defaults.note)imported.note=source.note;
  if(!count&&imported.start===data.start&&imported.note===data.note){toast('没有新的记录可以导入');return}
  if(!confirm(`将 ${count} 条新记录及未设置的日期或便签导入共享小家？两台设备都能看到导入内容。`))return;
  data=imported;
  if(await save()){render();backupDialog.close();toast('已导入共享小家')}
}

function showAccess(mode,message=''){
  accessMode=mode;
  const isApp=mode==='shared';
  const isSetup=mode==='pin-setup';
  const isLegacy=mode==='legacy-login';
  $('#world-app').hidden=!isApp;
  $('#access-page').hidden=isApp;
  $('#access-form').hidden=mode!=='pin-login'&&!isSetup&&!isLegacy;
  $('#access-name-row').hidden=!isLegacy;
  $('#access-name').required=isLegacy;
  $('#confirm-password-row').hidden=!isSetup;
  $('#confirm-password').required=isSetup;
  $('#access-password').autocomplete=isSetup?'new-password':'current-password';
  $('#access-password').minLength=isLegacy?0:6;
  $('#access-password').maxLength=isLegacy?128:6;
  $('#access-password').pattern=isLegacy?'':'[0-9]{6}';
  $('#access-password').inputMode=isLegacy?'text':'numeric';
  $('#password-label').textContent=isLegacy?'原账号密码':'6 位数字密码';
  $('#access-title').textContent=isSetup?'设置小家密码':mode==='pin-login'?'回到我们的小家':isLegacy?'验证原账号':'有你的小世界';
  $('#access-description').textContent=isSetup?'设置一组 6 位数字，你们都用它进入同一个空间。':mode==='pin-login'?'输入你们的 6 位数字密码。':isLegacy?'先用原来的账号登录，再设置 6 位数字密码。':'';
  $('#access-submit').textContent=isSetup?'设置密码并进入':'进入小家';
  $('#access-back').hidden=true;
  $('#access-retry').hidden=mode!=='error';
  $('#access-status').textContent=message;
  $('#shared-account').textContent=mode==='shared'?'退出登录':'启用共享';
  $('#sync-now').hidden=mode!=='shared';
  if(mode==='local')showSyncStatus('local');
  $('#memories-caption').textContent=mode==='shared'?'使用同一账号的设备可查看':'记录保存在本机浏览器';
  $('#backup-description').textContent=mode==='shared'?'可以导出共享记录，也可以把备份或本机记录导入小家。':'记录保存在当前浏览器，可以导出备份或从文件恢复。';
  $('#backup-warning').textContent=mode==='shared'?'导入只添加新记录，已存在的条目会跳过。':'恢复会替换当前浏览器中的记录，请先导出当前备份。';
  $('#pick-backup').textContent=mode==='shared'?'导入备份':'恢复备份';
  $('#import-local').hidden=mode!=='shared';
  if(isApp)render();
}

function showLogin(){
  signedIn=false;
  lastSyncAt=null;
  revision=0;
  data=emptySpace();
  savedData=structuredClone(data);
  modal.close();
  backupDialog.close();
  form.reset();
  $('#modal-fields').replaceChildren();
  closeRoom();
  render();
  showAccess('pin-login');
}

async function openSharedSpace(){
  const current=await api('space');
  acceptSpace(current);
  signedIn=true;
  confirmSync();
  showAccess('shared');
}

async function checkSession(){
  showAccess('loading','正在打开小家…');
  try{
    const session=await api('session');
    privatePhotoStorage=session.photoStorage==='private';
    if(session.authenticated){await openSharedSpace();return}
    if(session.configured){showLogin();return}
    if(session.canSetup){
      showAccess(session.legacyAccount&&!session.legacyAuthenticated?'legacy-login':'pin-setup');
      return;
    }
    showAccess('error','请先在服务器本机设置 6 位数字密码。');
  }catch(error){showAccess('error',error.message||'无法连接小家，请稍后重试。')}
}

function initSharedAccount(){
  const accessForm=$('#access-form');
  $('#sync-now').onclick=()=>refreshSharedSpace({manual:true});
  $('#shared-account').onclick=async()=>{
    if(saving)return;
    if(!signedIn){await checkSession();return}
    const button=$('#shared-account');
    button.disabled=true;
    try{await api('logout',{method:'POST',body:{}});showLogin()}
    catch(error){if(error.status===401)showLogin();else toast(error.message||'退出失败，请重试')}
    finally{button.disabled=false}
  };
  $('#access-back').onclick=()=>{accessForm.reset();void checkSession()};
  $('#access-retry').onclick=checkSession;
  $('#import-local').onclick=async()=>{
    if(signedIn&&!saving)await importToSharedSpace(readLocalSpace());
  };
  accessForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=$('#access-submit');
    if(submit.disabled)return;
    const setup=accessMode==='pin-setup';
    const legacy=accessMode==='legacy-login';
    const username=$('#access-name').value.trim();
    const password=$('#access-password').value;
    if(setup&&password!==$('#confirm-password').value){$('#access-status').textContent='两次输入的密码不一致';return}
    submit.disabled=true;
    $('#access-back').disabled=true;
    $('#access-status').textContent=setup?'正在设置密码…':'正在登录…';
    try{
      await api(legacy?'login':setup?'pin/setup':'pin/login',{method:'POST',body:legacy?{username,password}:{password}});
      accessForm.reset();
      if(legacy){showAccess('pin-setup');$('#access-password').focus();return}
      try{await openSharedSpace()}catch{await checkSession()}
    }catch(error){
      if(setup&&error.status===409){accessForm.reset();showAccess('pin-login',error.message)}
      else $('#access-status').textContent=error.message||'暂时无法登录，请稍后重试。';
    }finally{submit.disabled=false;$('#access-back').disabled=false}
  });
  modal.addEventListener('close',refreshSharedSpace);
  backupDialog.addEventListener('close',refreshSharedSpace);
  window.addEventListener('focus',refreshSharedSpace);
  window.addEventListener('online',refreshSharedSpace);
  window.addEventListener('offline',()=>{if(signedIn&&!saving)showSyncStatus('offline')});
  document.addEventListener('visibilitychange',refreshSharedSpace);
  setInterval(refreshSharedSpace,8000);
  void checkSession();
}

if(typeof fetch==='function')initSharedAccount();
