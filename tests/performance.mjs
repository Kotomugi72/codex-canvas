// 可选对照。将旧版 wallpaper.css 路径作为参数，用同一浏览器交替测量两版样式。
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core');
const styles={
  previous:readFileSync(process.argv[2],'utf8'),
  current:readFileSync(new URL('../Resources/wallpaper.css',import.meta.url),'utf8')
};
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu']});
try {
  // 两条示例对话各有 241 轮。固定同一张图和视口，禁用示例页默认的外部样式。
  const page=await browser.newPage({viewport:{width:1440,height:850},deviceScaleFactor:2});
  await page.goto(new URL('reading.html',import.meta.url).href);
  await page.evaluate(()=>{
    const link=document.querySelector('link[rel=stylesheet]');
    const skin=document.createElement('style');skin.id='comparison';
    link.replaceWith(skin);
    const thread=document.querySelector('.thread-scroll-container');
    for(let i=1;i<241;i++)thread.append(thread.firstElementChild.cloneNode(true));
    const other=thread.cloneNode(true);
    other.hidden=true;thread.after(other);
    document.querySelector('.input').tabIndex=0;
  });
  const cdp=await page.context().newCDPSession(page);
  let paints=0;
  cdp.on('Tracing.dataCollected',({value})=>{
    for(const e of value)if(e.name==='Paint' && e.ph==='X')paints++;
  });
  // DevTools 只记录示例页。逐帧记录 rAF 间隔，绘制事件计数只用于同场景比较。
  async function measure(task){
    paints=0;
    await cdp.send('Tracing.start',{categories:'devtools.timeline'});
    const result=await page.evaluate(async task=>{
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const [a,b]=document.querySelectorAll('[data-app-shell-main-pane] > .thread-scroll-container');
      const box=document.querySelector('.input');
      const n={scroll:100,switch:50,focus:96}[task],times=[];
      let last=await tick();
      for(let i=0;i<n;i++){
        if(task==='scroll')a.scrollTop+=28;
        if(task==='switch'){a.hidden=i%2===0;b.hidden=!a.hidden}
        if(task==='focus' && i%16===0){
          if(i%32===0)box.focus({preventScroll:true});else box.blur();
        }
        const t=await tick();times.push(t-last);last=t;
      }
      times.sort((a,b)=>a-b);
      return {fps:Math.round(10000*n/times.reduce((x,y)=>x+y))/10,p95ms:+times[Math.ceil(.95*n)-1].toFixed(1)};
    },task);
    const done=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
    await cdp.send('Tracing.end');await done;
    return {...result,paints};
  }
  // 先让解码和初始布局稳定。旧、新、新、旧交替运行，减小首次测量的影响。
  for(const version of ['previous','current','current','previous']){
    const applied=await page.evaluate(async css=>{
      document.getElementById('comparison').textContent=css;
      const list=document.querySelector('.thread-scroll-container');
      list.scrollTop=8000;
      const image=new Image();image.src='../Resources/Default.png';await image.decode();
      const box=document.querySelector('.input');
      return list.scrollTop>0 && getComputedStyle(box,'::after').content==='""';
    },styles[version]);
    assert(applied);
    await page.waitForTimeout(500);
    for(const task of ['scroll','switch','focus'])console.log(JSON.stringify({version,task,...await measure(task)}));
  }
} finally {await browser.close()}
