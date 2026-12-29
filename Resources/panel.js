// 页面只展示本地样例。由宿主负责文件选择、持久化和启动已验证的应用。
const $=id=>document.getElementById(id);
const host=window.webkit?.messageHandlers?.canvas;
const post=(action,data={})=>host?.postMessage({action,...data});
const {clean,variables,pageSettings,toggleSharing}=CanvasModel;
let upgradeFrom='';
const savedSettings=()=>['0.1.3','0.1.4'].includes(upgradeFrom)?CanvasModel.legacySettings(prefs):prefs;
let prefs=clean(), photoURL, sequence=0, state='idle', saved;
// 图片信息在解码后取一次。预览与原生进程都按同一比例渲染。
let art={},drag;
const rendered=()=>({...savedSettings(),art});
const frame=$('frame');
const scheme=matchMedia('(prefers-color-scheme: dark)');
function followSystem(){document.documentElement.dataset.theme=scheme.matches?'dark':'light'}
scheme.addEventListener('change',followSystem);
// 辅助功能隐藏背景时说明原因，原图仍可查看。
const contrast=matchMedia('(prefers-contrast:more),(prefers-reduced-transparency:reduce),(forced-colors:active)');
contrast.addEventListener('change',cropTools);
followSystem();
const icons={
  home:'M3 10l9-7 9 7v10H15v-6H9v6H3z',
  chat:'M20 11a8 8 0 0 1-8 8 10 10 0 0 1-4-.8L3 20l1.6-4.6A8.5 8.5 0 1 1 20 11Z',
  expand:'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  center:'M5 12a7 7 0 1 1 14 0 7 7 0 0 1-14 0M12 2v5m0 10v5M2 12h5m10 0h5',
  minus:'M5 12h14',plus:'M5 12h14M12 5v14',
  compose:'M6 5h12a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4ZM7 9v6m4-3h6',
  reset:'M3 4v6h6 M4 10a8 8 0 1 1 1 7',
  photo:'M3 3h18v18H3z M3 16l5-5 4 4 3-3 6 6 M15 7a1 1 0 1 0 .01 0',
  pen:'M11 4H4v16h16v-7 M9 15l1-4 9-9 3 3-9 9z',
  search:'M17 17l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  folder:'M3 5h7l2 3h9v12H3z',
  layout:'M3 4h18v16H3z M9 4v16',
  settings:'M3 6h18 M3 12h18 M3 18h18 M8 4v4 M15 10v4 M8 16v4'
};
for (const icon of document.querySelectorAll('[data-icon]')) {
  icon.innerHTML='<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="'+icons[icon.dataset.icon]+'"/></svg>';
}
function flash(text) {
  $('toast').textContent=text; $('toast').hidden=false;
  clearTimeout(flash.timer); flash.timer=setTimeout(()=>$('toast').hidden=true,2800);
}
function pressed(id,key,which) {
  for(const b of $(id).querySelectorAll('button')) b.setAttribute('aria-pressed',b.dataset[key]===which);
}
const pageName=()=>prefs.page==='chat'?'对话':'首页';
// 预览窗口被整体缩放，按实际位置裁取同一张壁纸。真实客户端由 CSS 按视口定位。
function alignGlass(){
  const root=$('root');
  if(root.hidden) return;
  const box=root.getBoundingClientRect(),scale=box.width/root.offsetWidth;
  const input=root.querySelector('.composer').getBoundingClientRect();
  root.style.setProperty('--preview-left',(box.left-input.left)/scale+'px');
  root.style.setProperty('--preview-top',(box.top-input.top)/scale+'px');
}
function show(view) {
  if (drag) release(true);
  if(view!=='photo') prefs.page=view;
  $('root').hidden=view==='photo'; $('original').hidden=view!=='photo';
  $('hello').hidden=view==='chat'; $('message').hidden=view!=='chat';
  $('message').toggleAttribute('data-turn-transcript',view==='chat');
  // 正文衬底只作用于主对话，首页与原图预览无需显示这项滑块。
  $('reading').parentElement.hidden=view!=='chat';
  $('title').textContent=view==='home'?'新对话':'旅行日记';
  pressed('views','view',view);
  requestAnimationFrame(sizePreview);
}
// 用同一张示例画布测量取景。开关壁纸时不切换比例或重排内容。
function sizePreview(){
  const root=$('root');
  if(root.hidden) return;
  const scale=$('frame').getBoundingClientRect().width/root.offsetWidth;
  root.style.transform='scale('+scale+')';
  alignGlass();
  cropTools();
}
new ResizeObserver(sizePreview).observe(frame);

// 拖动和键盘微调只写当前参数组，不改变预览页面。
const controls=[
  ['wallControls','opacity','壁纸浓度'],['wallControls','blur','壁纸模糊'],
  ['wallControls','reading','正文衬底'],
  ['position','x','水平位置'],['position','y','垂直位置'],
  ['glass','side','不透明度'],['glass','sideBlur','模糊'],
  ['composerControls','input','不透明度'],['composerControls','inputBlur','模糊']
];
for (const [container,key,title] of controls) {
  const blur=/blur/i.test(key);
  const el=document.createElement('label');el.className='slider';
  el.innerHTML=title+'<input type="range" id="'+key+'" min="0" max="'+(blur?36:100)+'"><output for="'+key+'"></output>';
  $(container).append(el);
  $(key).setAttribute('aria-label',({glass:'两侧栏',composerControls:'输入框'}[container]||'')+title);
  $(key).oninput=event=>adjust({[key]:+event.target.value});
  $(key).onchange=()=>{if(saved)flush()};
}
// 修改数值时只刷新关联滑块与预览。同一次拖动结束后再写入用户配置。
function slider(key,value){
  const el=$(key);
  if (+el.value!==value) el.value=value;
  el.style.setProperty('--fill',100*(value-el.min)/(el.max-el.min)+'%');
  el.nextElementSibling.value=value+(/blur/i.test(key)?' px':'%');
}
function adjust(changes,persist=true){
  Object.assign(pageSettings(prefs),changes);
  for(const [key,value] of Object.entries(changes)) if(key!=='zoom') slider(key,value);
  if ('zoom' in changes) cropTools();
  paintPreview(persist);
}
function paintPreview(persist){
  const css=prefs.enabled?variables({...prefs,art}):'';
  if ($('vars').textContent!==css) $('vars').textContent=css;
  if (persist && !drag) {
    clearTimeout(saved);
    saved=setTimeout(flush,55);
  }
}

// 背景百分比表示可移动余量中的位置。完整显示时余量为正，铺满裁切时为负。
function travel(){
  const p=pageSettings(prefs),box=frame.getBoundingClientRect();
  const scale=p.contain?Math.min(box.width/art.aspect,box.height):Math.max(box.width/art.aspect,box.height)*p.zoom/100;
  return {x:box.width-scale*art.aspect,y:box.height-scale};
}
function cropTools(){
  const p=pageSettings(prefs),photo=$('root').hidden;
  const {x,y}=travel(),horizontal=Math.abs(x)>=1,vertical=Math.abs(y)>=1;
  const enabled=!photo&&prefs.enabled&&!contrast.matches;
  const axis=horizontal&&vertical?'both':horizontal?'x':vertical?'y':'';
  if(enabled && axis) frame.dataset.pan=axis;
  else delete frame.dataset.pan;
  $('panHint').textContent=photo?'原图 · 不应用壁纸效果':!prefs.enabled?'开启壁纸后可调整取景':
    contrast.matches?'系统辅助功能已隐藏壁纸':
    axis==='both'?'拖动壁纸调整取景':!p.contain && Math.max(Math.abs(x),Math.abs(y))<10?'放大壁纸后可自由拖动':
    axis==='x'?'左右拖动调整取景':axis==='y'?'上下拖动调整取景':'当前画面已完整显示';
  $('zoomTools').hidden=!enabled||p.contain;
  $('center').hidden=!enabled;
  $('percent').value=p.zoom+'%';
  $('zoom').value=p.zoom;
  $('zoom').style.setProperty('--fill',(p.zoom-100)+'%');
  $('less').disabled=p.zoom===100;
  $('more').disabled=p.zoom===200;
}
// 放大和精确定位沿用首页与对话的分组设置，完整模式暂存上次的缩放比例。
$('zoom').oninput=e=>adjust({zoom:+e.target.value});
$('zoom').onchange=()=>{if(saved)flush()};
for(const [id,step] of [['less',-10],['more',10]]) $(id).onclick=()=>{
  adjust({zoom:Math.max(100,Math.min(200,pageSettings(prefs).zoom+step))});flush();
};
$('center').onclick=()=>{adjust({x:50,y:50,zoom:100});flush()};
function expand(open){
  document.body.classList.toggle('expanded',open);
  $('expand').setAttribute('aria-pressed',open);
  $('expand').lastElementChild.textContent=open?'返回设置':'放大预览';
  $('expand').title=open?'返回设置':'放大预览，按 Esc 返回';
  sizePreview();
}
$('expand').onclick=()=>expand(!document.body.classList.contains('expanded'));

// 抓住原来的像素跟随指针。到达边缘不继续滑动，Esc 或系统取消可恢复起点。
const clamp=v=>Math.max(0,Math.min(100,Math.round(v)));
frame.onpointerdown=e=>{
  if(!frame.dataset.pan||e.button!==0||!e.isPrimary)return;
  if(saved)flush();
  const {x,y}=pageSettings(prefs);
  drag={id:e.pointerId,start:{x,y},left:e.clientX,top:e.clientY,space:travel()};
  frame.setPointerCapture(e.pointerId);frame.classList.add('moving');
};
frame.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  const {start,left,top,space}=drag;
  const pos=(key,delta)=>Math.abs(space[key])<1?start[key]:clamp(start[key]+100*delta/space[key]);
  const x=pos('x',e.clientX-left),y=pos('y',e.clientY-top);
  const p=pageSettings(prefs);
  if(x!==p.x||y!==p.y)adjust({x,y});
};
function release(cancel){
  if(!drag)return;
  const {start,id}=drag;
  drag=null;
  frame.classList.remove('moving');
  if(frame.hasPointerCapture(id))frame.releasePointerCapture(id);
  // 按住鼠标停顿时也不写入中间位置。取消时只恢复本地预览。
  const p=pageSettings(prefs);
  if(p.x===start.x && p.y===start.y)return;
  if(cancel)adjust(start,false);
  else flush();
}
frame.onpointerup=e=>{if(drag?.id===e.pointerId)release(false)};
frame.onpointercancel=()=>release(true);
frame.onlostpointercapture=()=>release(false);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(drag)release(true);
    else if(document.body.classList.contains('expanded'))expand(false);
  }
});
frame.onkeydown=e=>{
  if(!frame.dataset.pan||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
  e.preventDefault();
  const key=/Left|Right/.test(e.key)?'x':'y',space=travel()[key];
  const delta=(/Left|Up/.test(e.key)?-1:1)*(e.shiftKey?10:1);
  if(Math.abs(space)>=1)adjust({[key]:clamp(pageSettings(prefs)[key]+Math.sign(space)*delta)});
};
// 局部更新只切换预览用的样式表，不重建页面，也不保存或改写用户设置。
function showSkin(css) {
  const local=$('localSkin');
  if (css!==undefined) local.textContent=css;
  local.media=prefs.enabled?'all':'not all';
  $('skin').media=prefs.enabled && !local.textContent?'all':'not all';
}
function sync(persist=true) {
  $('enabled').setAttribute('aria-checked',prefs.enabled);
  if (state==='live'||state==='busy') displayState(state);
  showSkin();
  paintPreview(persist);
  const layout=pageSettings(prefs);
  $('wallTitle').textContent=prefs.shared?'外观设置':pageName()+'设置';
  $('shared').setAttribute('aria-checked',prefs.shared);
  $('shared').title=prefs.shared?'关闭后可分别调整两页':'开启后两页都使用当前的'+pageName()+'设置，原来的分开设置会保留';
  pressed('fits','fit',layout.contain?'contain':'cover');
  pressed('materials','material',layout.liquid?'liquid':'frost');
  for (const [,key] of controls)slider(key,layout[key]);
  cropTools();
}
function flush() {
  clearTimeout(saved);saved=undefined;
  if (host) post('save',{settings:rendered()});
  else try {localStorage.setItem('canvasPrefs',JSON.stringify(prefs));} catch {}
}
// 开关立即保存，避免刚关掉壁纸就退出时丢失最后一次操作。
function toggle(){prefs.enabled=!prefs.enabled;sync(false);flush()}
$('enabled').onclick=toggle;
// 使用当前页开始共用。重置保留预览位置，切回分开时取回之前的两套数值。
$('reset').onclick=()=>{
  prefs=clean({page:prefs.page});sync(false);flush();flash('已恢复默认共用设置，保留当前图片');
};
$('shared').onclick=()=>{
  toggleSharing(prefs);
  sync(false);flush();
  flash(prefs.shared?'两页已共用当前的'+pageName()+'设置':'首页与对话可分别调整');
};
for(const b of document.querySelectorAll('[data-view]')) b.onclick=()=>{
  const previous=prefs.page;
  show(b.dataset.view);sync(false);
  if (previous!==prefs.page) flush();
};
for(const b of document.querySelectorAll('[data-fit]')) b.onclick=()=>{
  pageSettings(prefs).contain=b.dataset.fit==='contain';sync();
};
// 与模糊和不透明度共用同一套页面设置，切换材质不改变原有滑块值。
for(const b of document.querySelectorAll('[data-material]')) b.onclick=()=>{
  pageSettings(prefs).liquid=b.dataset.material==='liquid';
  sync(false);flush();
};

// 只读一次微型缩略图的亮度，调整玻璃反光。保留 Codex 的强调色与字体。
function sample(img){
  const canvas=document.createElement('canvas');
  canvas.width=16;canvas.height=8;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(img,0,0,16,8);
  const data=ctx.getImageData(0,0,16,8).data;
  let sum=0;
  for(let i=0;i<data.length;i+=4)sum+=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
  return Math.round(100*sum/(128*255))/100;
}
// 图片在预览窗口解码成功后才通知宿主保存。
async function picture(src='',name='',initial=false) {
  const ticket=++sequence;
  const img=new Image();
  try {
    if(src.startsWith('data:')) {
      const [head,payload]=src.split(',');
      const parts=[];
      for(let i=0;i<payload.length;i+=65536) {
        const bytes=atob(payload.slice(i,i+65536));
        parts.push(Uint8Array.from(bytes,x=>x.charCodeAt(0)));
      }
      src=URL.createObjectURL(new Blob(parts,{type:head.slice(5,-7)}));
    }
    img.src=src||'Default.png';await img.decode();
    if (ticket!==sequence){if(src)URL.revokeObjectURL(src);return}
    const localFile=!src && location.protocol==='file:';
    art={aspect:img.naturalWidth/img.naturalHeight,light:localFile ? .65 : sample(img)};
    if(photoURL)URL.revokeObjectURL(photoURL);
    photoURL=src||null;
    $('original').src=photoURL||'Default.png';
    $('thumb').src=$('original').src;
    $('root').style.setProperty('--preview','url("'+(photoURL||'Default.png')+'")');
    $('name').textContent=name||'莉兹与青鸟';
    $('size').textContent=img.width+' × '+img.height+(name?'  ·  本地图片':'  ·  内置壁纸');
    $('defaultImage').hidden=!name;
    sync(false);
    document.body.classList.add('ready');
    if(host)post(initial?'initialized':'imageReady',{settings:rendered()});
  } catch { post('imageFailed');flash('图片无法读取，请换一张 PNG、JPEG 或 WebP 图片。'); }
}
$('choose').onclick=()=>host?post('choose'):$('upload').click();
$('upload').onchange=e=>{
  const file=e.target.files[0];
  if (!file)return;
  if(file.size>25*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type))return flash('请选择 25 MiB 内的 PNG、JPEG 或 WebP 图片');
  picture(URL.createObjectURL(file),file.name);
  e.target.value='';
};
$('defaultImage').onclick=()=>host?post('default'):picture();
const states={
  installOnQuit:['退出 Codex 后自动安装，不会重新启动。请保持更新器运行。','取消等待'],
  running:['Codex 正在运行。可等你正常退出后再安装，不会自动重开。','退出后安装'],
  queued:['等你按 ⌘Q 退出 Codex 后，自动安装 Canvas 0.2.0 并重开 Codex 一次。请保持更新器运行。','取消等待'],
  upgrade:['已保留当前设置。更新时会自动检查并关闭旧版设置面板。','完成更新并启动'],
  idle:['已保存到本机。可随时调整预览。','启动 Codex'],
  busy:['Codex 正在独立运行。可安排在你退出后带壁纸重开一次。','退出后恢复'],
  recover:['等你按 ⌘Q 退出 Codex 后，将带壁纸重开一次。可以关闭窗口，请保留 Canvas 运行。','取消等待'],
  waiting:['正在连接 Codex 窗口…','启动中…'],
  live:['已连接 Codex，退出 Canvas 后壁纸仍会保留。','返回 Codex'],
  error:['连接未完成。请完全退出 Codex 后重试。','重试'],
  stopped:['Codex 已退出，壁纸设置已保留。','启动 Codex'],
  preview:['本地效果预览，未连接 Codex。','']
};
function displayState(next){
  state=next;document.body.dataset.state=state;
  const [note,action]=next==='busy'&&!prefs.enabled
    ?['Codex 正在独立运行。启用壁纸后可安排恢复。','']
    :states[next]||states.error;
  $('note').textContent=state==='live' && !prefs.enabled?'壁纸已关闭，仍连接 Codex。重新开启即可恢复。':note;
  // 用户可在退出前安排本次更新。普通设置面板继续使用原有的返回按钮。
  if (upgradeFrom && state==='live') {
    $('note').textContent=prefs.enabled
      ?'旧版已连接。更新后可在 Codex 升级时自动安排恢复。'
      :'壁纸已关闭，仍连接旧版。退出 Codex 后可完成更新。';
  }
  $('launch').textContent=upgradeFrom && state==='live'?'退出后安装':action;
  $('launch').disabled=state==='waiting';$('launch').hidden=!action;
}
// 更新或取消等待不重写另一面板刚保存的配置。
$('launch').onclick=()=>{
  if (saved) flush();
  if (upgradeFrom) post(['queued','installOnQuit'].includes(state)?'cancelUpdate':'launch');
  else if (state==='recover') post('cancelRecovery');
  else if (state==='busy') post('recover');
  else post(state==='live'?'focus':'launch');
};
function start(settings,src,name,version=''){
  upgradeFrom=version;
  prefs=clean(settings);show(prefs.page);picture(src,name,true);
}
if(host)post('ready');
else {
  let initial;
  try{initial=JSON.parse(localStorage.getItem('canvasPrefs')||'{}')}catch{}
  displayState('preview');start(initial);
  if (initial?.mode) flush();
}
