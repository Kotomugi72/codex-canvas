// Codex Canvas · 2026-12-29 · 参照 Codex Prism for macOS 改写目标筛选和壁纸样式分发，见 NOTICE。
// 官方子进程的私有管道。只发送窗口发现和 CSS 样式操作，没有网页脚本执行接口。
import './model.js';
import {readFileSync} from 'node:fs';
const template=readFileSync(new URL('./wallpaper.css',import.meta.url),'utf8');

// 同一个声明绘制整页和输入框内侧，避免复制图片或把大图 URL 存入 CSS 变量。
export function wallpaperImage(data) {
  const format=data[0]===255?'jpeg':data[0]===137?'png':'webp';
  const box='#root :is([data-composer-surface-variant=default],[data-composer-surface-variant=opaque])';
  const glass=box+'[data-composer-overflow]::before,'+box+':not([data-composer-overflow]) [data-composer-body]::before';
  return '#root::before,'+glass+'{background-image:url("data:image/'+format+';base64,'+data.toString('base64')+'")}';
}

export function eligible(address) {
  try {
    const u=new URL(address);
    return u.protocol==='app:' && u.host==='-' && !u.username && !u.password &&
      ['/index.html','/detached-window.html'].includes(u.pathname) &&
      !/^\/(avatar-overlay|pet|extension)(\/|$)/.test(u.searchParams.get('initialRoute')||'');
  } catch { return false; }
}

// 一条以 NUL 结尾的消息对应一次请求。管道关闭时释放等待中的操作。
function channel(proc, event) {
  const [, , , sink,source]=proc.stdio, pending=new Map();
  let id=0, tail='', closed=false;
  function end() {
    closed=true;
    for (const finish of pending.values()) finish({error:true});
  }
  sink.on('error',end);
  source.on('error',end).on('end',end).setEncoding('utf8').on('data',chunk=>{
    const packets=(tail+chunk).split('\0');
    tail=packets.pop();
    for (const packet of packets) {
      if (!packet) continue;
      const msg=JSON.parse(packet);
      if (msg.id) pending.get(msg.id)?.(msg);
      else event(msg);
    }
  });
  return (method,params={},sessionId)=>new Promise((resolve,reject)=>{
    if (closed) return reject(Error('pipe closed'));
    const key=++id;
    const timer=setTimeout(()=>finish({error:true}),15000);
    function finish(msg) {
      clearTimeout(timer); pending.delete(key);
      if (msg.error) reject(Error(method)); else resolve(msg.result);
    }
    pending.set(key,finish);
    sink.write(JSON.stringify({id:key,method,params,sessionId})+'\0');
  });
}

// 程序只在自己启动的客户端内建立样式表。重新加载页面或打开分离窗口时重新创建。
export function styling(proc, report, match=eligible) {
  const pages=new Map();
  let image='', settings='', revision=0;
  const send=channel(proc,onEvent);
  const status=()=>report([...pages.values()].some(p=>p.ready)?'live':'waiting');

  function onEvent({method,params,sessionId}) {
    if (method==='Target.targetCreated' || method==='Target.targetInfoChanged') {
      const t=params.targetInfo;
      if (t.type!=='page') return;
      if (!match(t.url)) return forget(t.targetId);
      if (!pages.has(t.targetId)) connect(t.targetId);
    } else if (method==='Target.targetDestroyed') forget(params.targetId);
    else if (method==='Page.frameNavigated' && !params.frame.parentId) {
      const page=[...pages.values()].find(p=>p.session===sessionId);
      if (!page) return;
      if (!match(params.frame.url)) return forget(page.id);
      page.setup=true; paint(page);
    } else if (method==='Target.detachedFromTarget') {
      const page=[...pages.values()].find(p=>p.session===params.sessionId);
      if (page) forget(page.id);
    }
  }
  function forget(id) {
    const page=pages.get(id);
    if (!page) return;
    pages.delete(id); clearTimeout(page.retry);
    if (page.session) send('Target.detachFromTarget',{sessionId:page.session}).catch(()=>{});
    status();
  }
  async function connect(id) {
    const page={id,setup:true};
    pages.set(id,page);
    try {
      const {sessionId}=await send('Target.attachToTarget',{targetId:id,flatten:true});
      if (pages.get(id)!==page) return send('Target.detachFromTarget',{sessionId}).catch(()=>{});
      page.session=sessionId;
      page.call=(method,params)=>send(method,params,sessionId);
      await page.call('Page.enable');
      await page.call('DOM.enable');
      await page.call('CSS.enable');
      page.active=true;
      paint(page);
    } catch { if (pages.get(id)===page) report('error'); }
  }

  // 主图和参数分开写入，连续拖动只应用最新值。停用时清空两张表。
  async function paint(page) {
    if (!page.active || page.busy) return;
    page.busy=true;
    try {
      do {
        const current=revision, media=image, rules=settings;
        const write=(styleSheetId,text)=>page.call('CSS.setStyleSheetText',{styleSheetId,text});
        if (page.setup) {
          page.setup=false;
          const {frameTree:{frame}}=await page.call('Page.getFrameTree');
          if (!match(frame.url)) return forget(page.id);
          const create=async()=> (await page.call('CSS.createStyleSheet',{frameId:frame.id,force:true})).styleSheetId;
          page.art=await create(); page.vars=await create(); page.last=null;
        }
        if (page.art===page.vars) await write(page.art,media+rules);
        else {
          if (page.last!==media) await write(page.art,media);
          await write(page.vars,rules);
        }
        page.last=media; page.version=current; page.errors=0;
      } while (pages.get(page.id)===page && (page.setup || page.version!==revision));
      if (!page.ready && pages.get(page.id)===page) { page.ready=true; status(); }
    } catch {
      if (pages.get(page.id)!==page) return;
      page.ready=false; page.setup=true; page.errors=(page.errors||0)+1;
      if (page.errors<=2) page.retry=setTimeout(()=>paint(page),450);
      else report('error');
    } finally { page.busy=false; }
  }
  send('Target.setDiscoverTargets',{discover:true,filter:[{type:'page'}]}).catch(()=>report('error'));
  return (raw, media, appearance='')=>{
    // 图片亮度和比例仅用于渲染，参数校验由 variables 统一执行。
    const nextImage=raw.enabled===false ? '' : media;
    const nextRules=raw.enabled===false ? '' : CanvasModel.variables(raw)+(appearance||template);
    // 切换预览页或保存相同参数时，避免向所有已连接窗口重新发送整份 CSS。
    if (nextImage===image && nextRules===settings && revision) return;
    image=nextImage;
    settings=nextRules;
    revision++;
    for (const page of pages.values()) paint(page);
  };
}
