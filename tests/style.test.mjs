// 使用 Chrome 的全新临时资料目录模拟应用窗口，验证真实 CSS 管道和样式撤销。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {eligible,styling,wallpaperImage} from '../Resources/styles.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const {PNG}=require(process.env.PLAYWRIGHT_CORE?join(dirname(process.env.PLAYWRIGHT_CORE),'pngjs'):'pngjs');

// 排除标题、侧栏和输入框，计算图中空白处的亮度跨度，避免仅凭属性存在就通过测试。
async function paperRange(tab,kind) {
  await tab.waitForTimeout(380);
  const shot=await tab.screenshot();
  if (process.env.CANVAS_SHOTS) writeFileSync(join(process.env.CANVAS_SHOTS,kind+'.png'),shot);
  const {data,width,height}=PNG.sync.read(shot);
  let low=255,high=0;
  for (let y=Math.floor(height*.16);y<height*.62;y+=4) {
    for(let x=Math.floor(width*.30);x<width*.94;x+=4) {
      const v=data[(y*width+x)*4+1];
      low=Math.min(low,v);high=Math.max(high,v);
    }
  }
  console.log(kind,'主区绿色通道跨度',high-low);
  return high-low;
}

assert(eligible('app://-/index.html'));
assert(eligible('app://-/detached-window.html'));
for (const url of ['https://example.org/index.html','app://-/index.html?initialRoute=%2Favatar-overlay','app://-/other.html']) assert(!eligible(url));
const dir=mkdtempSync(join(process.env.TMPDIR,'CanvasCSS-'));
const fixture=new URL('./window.html',import.meta.url).href;

// 逐像素回归使用软件栅格化，避免同一静止画面的 GPU 截图出现舍入差。性能测量另用 Metal。
const chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',[
  '--disable-gpu','--disable-gpu-rasterization','--disable-backgrounding-occluded-windows',
  '--headless=new','--user-data-dir='+dir,'--no-first-run','--no-default-browser-check','--disable-background-networking',
  '--remote-debugging-pipe','--remote-debugging-port=0',fixture],
  {stdio:['ignore','ignore','pipe','pipe','pipe']});
const deadline=setTimeout(()=>{chrome.kill();process.exit(2)},37000);
try {
  let url;
  for await (const d of chrome.stderr) {
    const line=d.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (line) {url=line[1];break}
  }
  assert(url,'测试浏览器未就绪');
  const browser=await chromium.connectOverCDP(url);
  const tab=browser.contexts()[0].pages()[0];
  tab.setDefaultTimeout(8000);
  await tab.waitForSelector('#root');
  const update=styling(chrome,s=>console.log('状态',s),url=>url===fixture);
  const photo=readFileSync(new URL('../Resources/Default.png',import.meta.url));
  const media=wallpaperImage(photo);
  assert.equal(media.split('data:image/').length,2);
  update({home:82,chat:29,blur:9},media);
  const check=opacity=>tab.waitForFunction(v=>getComputedStyle(document.querySelector('#root'),'::before').opacity===v,opacity);
  await check('0.82');
  // 保留左栏玻璃和原生扩展区尺寸，只让伸进正文的一段背景透明。
  const extension=()=>tab.locator('.app-shell-left-panel').evaluate(el=>{
    const edge=getComputedStyle(el,'::after');
    return [edge.width,edge.backgroundColor,edge.pointerEvents];
  });
  assert.deepEqual(await extension(),['16px','rgba(0, 0, 0, 0)','none']);
  assert.notEqual(await tab.locator('.app-shell-left-panel').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  await tab.waitForFunction(()=>getComputedStyle(document.querySelector('#root'),'::before').backgroundImage.startsWith('url("data:image/png'));
  await tab.waitForTimeout(500);
  const home=await paperRange(tab,'home');
  // 根层覆盖整个窗口。调整大小后，在独立滚动容器里滚动，壁纸取景不应跟着移动。
  const initial=await tab.evaluate(()=>({width:innerWidth,height:innerHeight}));
  const scroller=await tab.evaluateHandle(()=>{
    const area=document.createElement('div');
    area.style.cssText='height:100vh;overflow:auto;scrollbar-width:none';
    area.innerHTML='<div style="height:400vh"></div>';
    document.querySelector('[data-app-shell-main-pane]').append(area);
    return area;
  });
  for(const [size,top] of [[{width:913,height:612},350],[initial,700]]){
    await tab.setViewportSize(size);
    const geometry=await tab.locator('#root').evaluate(el=>{
      const bg=getComputedStyle(el,'::before');
      return [bg.position,bg.width,bg.height];
    });
    assert.deepEqual(geometry,['absolute',size.width+'px',size.height+'px']);
    // 等待缩放后的画面提交，保留滚动前后完全相同的像素要求。
    await tab.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const clip={x:250,y:105,width:300,height:150};
    const before=await tab.screenshot({clip});
    assert.equal(await scroller.evaluate((el,y)=>{el.scrollTop=y;return el.scrollTop},top),top);
    assert((await tab.screenshot({clip})).equals(before),'滚动影响了根层壁纸');
  }
  await scroller.evaluate(el=>el.remove());
  // 在页面已有草稿、选区和滚动位置时更换整份 CSS，确认更新没有重载页面。
  const bundled=readFileSync(new URL('../Resources/wallpaper.css',import.meta.url),'utf8');
  await tab.evaluate(()=>{
    const draft=document.createElement('textarea');
    draft.id='draft';
    draft.rows=2;
    draft.value='本地草稿\n'.repeat(30);
    document.querySelector('[data-composer-body]').append(draft);
    draft.focus();
    draft.setSelectionRange(1,3);
    draft.scrollTop=48;
  });
  const inspect=()=>tab.locator('#draft').evaluate(el=>[el.value,el===document.activeElement,el.selectionStart,el.selectionEnd,el.scrollTop]);
  const draft=await inspect();
  assert(draft[1] && draft[4]>0);
  for(const v of [0.61,0.73,0.82]) {
    const override=v===0.82?'':bundled+'#root{--cc-alpha:'+v+'!important}';
    update({home:82,chat:29,blur:9},media,override);
    await check(String(v));
    assert.deepEqual(await inspect(),draft);
  }
  await tab.locator('#draft').evaluate(el=>el.remove());
  console.log('应用、再更新、撤回样式后，草稿、焦点、选区和滚动位置均保留');
  await tab.locator('html').evaluate(el=>el.classList.add('tabs','electron-opaque'));
  const tabs=await paperRange(tab,'tabs');
  console.log('首页与缓存页通过');
  await tab.locator('main').evaluate(el=>el.setAttribute('data-chatgpt-conversation-turn','true'));
  await check('0.29');
  const chat=await paperRange(tab,'chat');
  assert(home>50 && tabs>50 && chat>15 && chat<home, '透明度属性已设置，但主区域背景不可见或浓度没有变化');
  assert.equal(await tab.locator('[data-app-shell-surface-backing]').evaluate(el=>getComputedStyle(el,'::after').outlineStyle),'solid');
  const accent=()=>tab.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--codex-base-accent').trim());
  assert.equal(await accent(),'#ee7c37');
  await tab.evaluate(()=>document.documentElement.style.setProperty('--codex-base-accent','#a67df2'));
  assert.equal(await accent(),'#a67df2');
  for(let i=1;i<=38;i++) update({chat:i,side:45,input:55,sideBlur:4,inputBlur:8,mode:'smart',color:'#245683'},media);
  await check('0.38');
  assert.deepEqual(await tab.evaluate(()=>{
    const box=document.querySelector('[data-composer-body]');
    return [getComputedStyle(document.querySelector('aside')).backdropFilter.split(' ')[0],
      getComputedStyle(box,'::before').filter.split(' ')[0],
      getComputedStyle(box,'::before').clipPath,
      getComputedStyle(box,'::after').backdropFilter,
      getComputedStyle(box,'::before').backgroundImage.startsWith('url("data:image/png')];
  }),['blur(4px)','blur(8px)','border-box','none',true]);
  assert.equal(await accent(),'#a67df2');
  await tab.evaluate(()=>document.documentElement.dataset.theme='dark');
  update({home:82,chat:25,mode:'preset',accentId:'orange'},media);
  await check('0.25');
  assert.equal(await accent(),'#a67df2');
  await tab.reload();await check('0.82');
  assert.equal(await accent(),'#ee7c37');
  console.log('已验证客户端改色即时生效、旧内置色与取色均无覆盖，毛玻璃及重载通过');
  update({enabled:false},media);
  await check('1');
  assert.deepEqual(await extension(),['16px','rgba(0, 0, 0, 0)','none']);
  assert.equal(await tab.locator('[data-composer-body]').evaluate(el=>getComputedStyle(el,'::after').content),'none');
  assert.equal(await paperRange(tab,'off'),0);
  assert.equal(await accent(),'#ee7c37');
  console.log('停用恢复原色通过');
  await browser.close();
} finally {
  clearTimeout(deadline);
  chrome.kill();
}
