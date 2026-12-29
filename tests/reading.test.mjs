// 在本地模拟窗口上验证背景像素、正文对比度和侧栏切换，不接入日常使用的会话。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join,dirname} from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const {PNG}=require(process.env.PLAYWRIGHT_CORE?join(dirname(process.env.PLAYWRIGHT_CORE),'pngjs'):'pngjs');
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  const page=await browser.newPage({viewport:{width:1520,height:778},deviceScaleFactor:2});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(new URL('reading.html',import.meta.url).href);
  const paper=page.locator('[data-app-shell-main-pane]');
  const prose=paper.locator('[data-markdown-text-style]');
  const side=page.locator('aside[data-app-shell-focus-area]');
  const active=side.locator('[role=tabpanel]').first();
  const back=side.locator('.backing').last();
  const css=(el,key)=>el.evaluate((e,k)=>getComputedStyle(e)[k],key);
  const capture=async name=>{
    await page.mouse.move(0,0);
    if(process.env.CANVAS_SHOTS) await page.screenshot({path:join(process.env.CANVAS_SHOTS,name+'.png')});
  };
  // 隐去示例文字，保留位置。逐像素比较底色和正常字号的实色正文，不把抗锯齿边缘计作笔画。
  function luminance(r,g,b) {
    const linear=v=>v<=10?v/3294.6:((v/255+.055)/1.055)**2.4;
    return .2126*linear(r)+.7152*linear(g)+.0722*linear(b);
  }
  async function sample() {
    const ink=luminance(...(await css(prose,'color')).match(/\d+/g).map(Number));
    const hide=await page.addStyleTag({content:'article,.input{visibility:hidden!important}'});
    const pixels=async el=>PNG.sync.read(await page.screenshot({clip:await el.boundingBox(),scale:'css'})).data;
    const text=await pixels(prose),glass=await pixels(back);
    await hide.evaluate(e=>e.remove());
    let min=Infinity,lo=255,hi=0;
    for(let i=0;i<text.length;i+=4) {
      const bg=luminance(text[i],text[i+1],text[i+2]);
      min=Math.min(min,(Math.max(ink,bg)+.05)/(Math.min(ink,bg)+.05));
    }
    for(let i=0;i<glass.length;i+=4) {lo=Math.min(lo,glass[i+1]);hi=Math.max(hi,glass[i+1])}
    return {contrast:+min.toFixed(2),range:hi-lo};
  }
  await page.click('#before');
  const original=await sample();
  assert.notEqual(await css(prose,'textShadow'),'none');
  await capture('reading-before');
  await page.click('#after');
  const light=await sample();
  await capture('reading-light');
  assert.equal(await css(prose,'textShadow'),'none');
  assert.equal(await css(prose,'filter'),'none');
  assert.equal(await css(side,'backgroundColor'),await css(page.locator('aside').first(),'backgroundColor'));
  // 壁纸已有 10px 模糊。两侧栏只在需要更高模糊时增加实时滤镜。
  const left=page.locator('aside').first();
  const filters=async()=>[await css(left,'backdropFilter'),await css(side,'backdropFilter')];
  const setSideBlur=value=>page.locator('#root').evaluate((el,v)=>{
    el.style.setProperty('--cc-side-blur',v,'important');
  },value);
  assert.deepEqual(await filters(),['none','none']);
  for(const value of ['0px','6px','10px','14px']){
    await setSideBlur(value);
    const expected=value==='14px'?'blur(14px) saturate(1.08)':'none';
    assert.deepEqual(await filters(),[expected,expected]);
  }
  await setSideBlur('');
  // 文件标签保留实色，隐藏的对话节点不影响前台标签。
  await page.click('#file');
  assert.equal(await css(side,'backdropFilter'),'none');
  assert.equal(await css(back,'backgroundColor'),'rgb(249, 249, 247)');
  await page.click('#chat');
  await page.click('#theme');
  const dark=await sample();
  // 深色侧栏用底色维持压暗，仍须透出壁纸并与右侧聊天一致。
  assert.deepEqual(await filters(),['none','none']);
  assert.equal(await css(side,'backgroundColor'),await css(left,'backgroundColor'));
  await setSideBlur('16px');
  assert.match(await css(side,'backdropFilter'),/blur\(16px\).*brightness/);
  await setSideBlur('');
  await capture('reading-dark');
  const alphaInGlass=await side.locator('.input').evaluate(e=>getComputedStyle(e,'::before').opacity);
  assert.equal(Number(alphaInGlass),.408);
  console.log('正文区域最低对比度与右栏背景绿通道跨度',{original,light,dark});
  assert(original.range<3 && light.range>20 && dark.range>20);
  assert(light.contrast>original.contrast && Math.min(light.contrast,dark.contrast)>4.5);
  // 主区回到首页时，即使右侧对话仍在，也不应启用对话参数。
  await page.click('#theme');
  await page.fill('#paper','0');
  assert.deepEqual(await sample(),{...light,contrast:original.contrast});
  await page.evaluate(()=>{
    document.getElementById('vars').textContent=CanvasModel.variables({shared:false,pages:{home:{opacity:81},chat:{opacity:32}}});
  });
  const alpha=()=>page.locator('#root').evaluate(e=>getComputedStyle(e,'::before').opacity);
  assert.equal(await alpha(),'0.32');
  await paper.locator('article').evaluate(e=>e.hidden=true);
  assert.equal(await alpha(),'0.81');
  assert.equal(await css(paper,'backgroundImage'),'none');
  // 切换不同类型的侧聊，模拟后台标签只设 inert 和 aria-hidden 的情形。
  await active.evaluate(e=>{e.dataset.tabId='sidechat-loading:sample'});
  assert.match(await css(side,'backdropFilter'),/blur/);
  await active.evaluate(e=>e.setAttribute('inert',''));
  assert.equal(await css(side,'backdropFilter'),'none');
  await active.evaluate(e=>{e.removeAttribute('inert');e.setAttribute('aria-hidden','true')});
  assert.equal(await css(side,'backdropFilter'),'none');
  assert.deepEqual(errors,[]);
  console.log('侧栏联动、文件底色、隐藏标签、首页与衬底归零通过');
} finally {await browser.close()}
