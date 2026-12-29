// 使用同一张内置壁纸和正式样式，比较实际输出像素。只操作本地示例输入框。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const {PNG}=require(process.env.PLAYWRIGHT_CORE?join(dirname(process.env.PLAYWRIGHT_CORE),'pngjs'):'pngjs');
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  const page=await browser.newPage({viewport:{width:928,height:565},deviceScaleFactor:2});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(resolve(process.argv[2]||'tests/composer.html')).href);
  const body=page.locator('[data-composer-surface-variant]');
  const layer=()=>body.evaluate(e=>getComputedStyle(e,'::after').content);
  const shot=async name=>{
    if(!process.env.CANVAS_SHOTS)return;
    await page.mouse.move(0,0);
    await page.waitForTimeout(300);
    await page.screenshot({path:join(process.env.CANVAS_SHOTS,name+'.png')});
  };
  assert.equal(await layer(),'""');
  await shot('liquid');
  const normal=await body.boundingBox();
  await page.click('#theme');await shot('night');
  await page.click('#theme');
  // 以最通透参数叠加高反差文字。先证实磨砂模式下测试能检测到它，再检测液态玻璃。
  await page.fill('#input','0');await page.fill('#inputBlur','0');
  await page.locator('.slot').evaluate(slot=>{
    const probe=document.createElement('div');
    probe.id='probe';
    probe.textContent='测试文字 TEST '.repeat(3);
    probe.style.cssText='position:absolute;inset:16px 55px;overflow:hidden;font-size:22px;font-weight:700;color:black;line-height:1.3';
    slot.prepend(probe);
  });
  const clip={x:normal.x+16,y:normal.y+12,width:normal.width-32,height:normal.height-24};
  async function changedPixels(){
    async function pixels(hidden){
      await page.locator('#probe').evaluate((el,hide)=>el.hidden=hide,hidden);
      return PNG.sync.read(await page.screenshot({clip})).data;
    }
    const before=await pixels(false),after=await pixels(true);
    let count=0;
    for(let i=0;i<before.length;i+=4) if(Math.abs(before[i]-after[i])>2)count++;
    return count;
  }
  await page.click('#frost');assert.equal(await layer(),'none');
  const frost=await changedPixels();
  // 正常磨砂应只模糊壁纸，保留透明度滑块和深色衬底，不绘制液态高光。
  await page.fill('#inputBlur','10');
  const material=()=>body.evaluate(el=>{
    const bg=getComputedStyle(el,'::before');
    return [getComputedStyle(el).backdropFilter,bg.filter,Number(bg.opacity)];
  });
  assert.deepEqual(await material(),['none','blur(10px) saturate(1.08)',.435]);
  assert.equal(await layer(),'none');
  assert.equal(await changedPixels(),0);
  await page.fill('#input','50');
  assert.equal((await material())[2],.2175);
  await page.click('#theme');
  assert.equal((await material())[2],.12615);
  await page.click('#theme');
  await page.fill('#input','0');await page.fill('#inputBlur','0');
  await page.click('#liquid');
  const liquid=await changedPixels();
  console.log('滚动文字显隐造成的像素变化', {frost,liquid});
  assert(frost>500);assert.equal(liquid,0);
  await page.locator('#probe').evaluate(el=>el.remove());
  // 保留真实输入、长内容扩展、触控点及深浅切换。内嵌编辑器不应继承液态玻璃。
  await page.fill('#input','70');await page.fill('#inputBlur','36');
  // 收窄焦点规则后，外框仍要随输入焦点升起，移开焦点时恢复原阴影。
  await page.emulateMedia({reducedMotion:'reduce'});
  const shadow=()=>body.evaluate(el=>getComputedStyle(el).boxShadow);
  const idle=await shadow();
  await page.locator('textarea').click();
  assert.notEqual(await shadow(),idle);
  await page.locator('textarea').blur();
  assert.equal(await shadow(),idle);
  await page.locator('textarea').focus();
  await page.keyboard.insertText('窗台上有一枚蓝色的羽毛。\n\n我想把这句话留到结尾。');
  assert(await page.locator('textarea').evaluate(el=>el===document.activeElement&&el.value.includes('结尾')));
  assert((await body.boundingBox()).height>normal.height);
  const voice=page.locator('.voice');
  assert(await voice.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}));
  await page.setViewportSize({width:390,height:780});
  await shot('narrow');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  const slot=body;
  assert.equal(await page.locator('[data-composer-body]').evaluate(e=>getComputedStyle(e,'::after').content),'none');
  await slot.evaluate(el=>el.dataset.composerSurfaceVariant='inline');assert.equal(await layer(),'none');
  await slot.evaluate(el=>el.dataset.composerSurfaceVariant='opaque');assert.equal(await layer(),'""');
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
  assert.equal(await layer(),'none');
  // 增强对比度时保留输入功能，壁纸和侧栏滤镜都应退出绘制。
  await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-contrast',value:'more'}]});
  assert.deepEqual(await page.locator('#root').evaluate(el=>[
    getComputedStyle(el,'::before').content,getComputedStyle(el).getPropertyValue('--cc-frost').trim(),
    getComputedStyle(el).getPropertyValue('--cc-input').trim()
  ]),['none','none','100%']);
  assert.deepEqual(errors,[]);
  console.log('深浅、输入、窄屏、行内编辑器、控件点击及降低透明度通过');
} finally {await browser.close()}
