// 封闭本地页面的所有外部请求，用临时浏览器验证每个设置和面板布局。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  const page=await browser.newPage();
  page.setDefaultTimeout(5200);
  const errors=[];
  page.on('pageerror',err=>{console.error(err.message);errors.push(err.message)});
  page.on('console',msg=>{if(msg.type()==='error') console.error(msg.text().slice(0,160))});
  await page.route('**/*',r=>{
    const p=new URL(r.request().url());
    if(p.hostname!=='canvas.test'||!/^\/[a-zA-Z]+\.(html|css|js|png)$/.test(p.pathname)) return r.abort();
    return r.fulfill({path:fileURLToPath(new URL('../Resources'+p.pathname,import.meta.url))});
  });
  const shots=process.env.CANVAS_SHOTS||'.build/shots';
  const snap=async name=>{await page.waitForTimeout(200);await page.screenshot({path:join(shots,name+'.png')})};
  const alpha=()=>page.locator('#root').evaluate(e=>getComputedStyle(e,'::before').opacity);
  await page.goto('https://canvas.test/index.html');
  await page.waitForFunction(()=>document.querySelector('#name').textContent);
  // 面板图标来自原生图标集，显示尺寸包含透明边距。
  assert.deepEqual(await page.locator('.mark').evaluate(el=>[el.naturalWidth,el.naturalHeight,el.width,el.height]),[128,128,38,38]);
  for (const [width,height] of [[1020,670],[920,620],[1260,800]]) {
    await page.setViewportSize({width,height}); await snap('panel-'+width);
    console.log(width,await page.locator('.workspace').evaluate(e=>[e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight]));
  }
  await page.setViewportSize({width:1020,height:670});
  assert.equal(await alpha(),'0.3');
  // 取景在原有画布上进行，拖动取消不落盘，确认后可重开恢复。
  const value=async id=>Number(await page.inputValue('#'+id));
  const frame=page.locator('#frame');
  const rect=await frame.boundingBox();
  const cx=rect.x+rect.width/2,cy=rect.y+rect.height/2;
  await page.fill('#zoom','150');
  assert.deepEqual(await page.evaluate(()=>['#root','.composer'].map(selector=>
    parseFloat(getComputedStyle(document.querySelector(selector),'::before').backgroundSize))),[3007.5,3007.5]);
  await page.mouse.move(cx,cy);await page.mouse.down();await page.mouse.move(cx+30,cy+15,{steps:5});
  assert(await value('x')<50 && await value('y')<44);
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.canvasPrefs).common.x),50);
  await page.keyboard.press('Escape');await page.mouse.up();
  assert.deepEqual([await value('x'),await value('y')],[50,44]);
  await page.mouse.move(cx,cy);await page.mouse.down();await page.mouse.move(cx+rect.width,cy);await page.mouse.up();
  await page.reload();await page.waitForFunction(()=>document.querySelector('#name').textContent);
  assert.deepEqual([await value('zoom'),await value('x')],[150,0]);
  await frame.press('Shift+ArrowLeft');assert.equal(await value('x'),10);
  await page.click('[data-fit=contain]');assert(!await page.isVisible('#zoom'));
  await page.click('[data-fit=cover]');assert.equal(await value('zoom'),150);
  await page.click('#expand');assert((await frame.boundingBox()).width>rect.width);
  await page.keyboard.press('Escape');assert.deepEqual(await frame.boundingBox(),rect);
  await page.click('#center');assert.deepEqual([await value('x'),await value('y'),await value('zoom')],[50,50,100]);
  // 在深色模式下切换壁纸，校验关掉特效时的底色以及减少动态效果。
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await page.click('[data-view=chat]');
  await page.fill('#opacity','48');await page.fill('#blur','6');await page.fill('#input','36');
  await snap('panel-dark');
  assert.equal(await page.locator('#views').evaluate(e=>getComputedStyle(e,'::before').transitionDuration),'0s');
  await page.click('#enabled');
  assert.equal(await page.locator('.composer').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(48, 50, 56)');
  assert(!await page.isVisible('#zoom'));
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});
  await page.click('[data-view=home]');await page.click('#reset');
  console.log('取景、拖动取消、缩放恢复、键盘、深色与减少动态效果通过');
  await page.click('#shared');
  await page.click('[data-view=chat]');
  await snap('panel-chat');
  assert.equal(await alpha(),'0.3');
  assert.equal(await page.locator('[data-mode],.swatch,#modes,#colorHint').count(),0);
  // 用历史数据重开，比较所有壁纸参数，并检查磁盘等价的本地存储。
  const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('canvasPrefs')));
  const clean=await stored();
  for (const mode of ['smart','preset']) {
    await page.evaluate(s=>localStorage.setItem('canvasPrefs',JSON.stringify(s)),
      {...clean,mode,accentId:'purple',color:'#8f5922',night:'#e0b07f',tone:1});
    await page.reload();await page.waitForFunction(()=>document.querySelector('#name').textContent);
    assert.deepEqual(await stored(),clean);
    assert.equal(await page.getAttribute('[data-view=chat]','aria-pressed'),'true');
    assert.doesNotMatch(await page.textContent('#vars'),/accent|--color-|--app-|!important/);
  }
  await page.locator('#opacity').fill('41');assert.equal(await alpha(),'0.41');
  await page.click('[data-view=home]');
  for(const id of ['opacity','side','input','blur','inputBlur','sideBlur','x','y']) await page.locator('#'+id).fill('13');
  await page.click('[data-fit=contain]');await page.click('[data-view=photo]');
  assert(await page.locator('#original').isVisible());await page.click('[data-view=home]');
  await page.waitForTimeout(120);await page.reload();await page.waitForFunction(()=>document.querySelector('#name').textContent);
  assert.equal(await alpha(),'0.13');
  await page.locator('#upload').setInputFiles(join(shots,'panel-920.png'));
  await page.waitForFunction(()=>document.querySelector('#name').textContent==='panel-920.png');
  await page.click('#defaultImage');
  await page.waitForFunction(()=>document.querySelector('#name').textContent==='莉兹与青鸟');
  // 开关只影响外观，连接标识和返回原有 Codex 的按钮都应保留。
  await page.evaluate(()=>displayState('live'));
  await page.click('#enabled');assert.equal(await alpha(),'1');
  assert.match(await page.textContent('#note'),/壁纸已关闭，仍连接 Codex/);
  assert.equal(await page.textContent('#launch'),'返回 Codex');
  await snap('panel-live-off');
  await page.click('#enabled');assert.equal(await alpha(),'0.13');
  assert.match(await page.textContent('#note'),/退出 Canvas 后壁纸仍会保留/);
  await page.click('#enabled');
  await page.click('#reset');assert.equal(await alpha(),'0.3');
  assert.deepEqual(Object.keys(await stored()).sort(),['common','enabled','page','shared']);
  // 独立启动只提供手动安排。已排期的恢复可以取消，不写入外观设置。
  await page.setViewportSize({width:920,height:620});
  await page.evaluate(()=>displayState('busy'));
  assert.equal(await page.textContent('#launch'),'退出后恢复');
  await page.click('#enabled');
  assert(!await page.isVisible('#launch'));
  await page.click('#enabled');
  const beforeRecovery=await stored();
  await page.evaluate(()=>displayState('recover'));
  assert.equal(await page.textContent('#launch'),'取消等待');
  await snap('panel-recover');
  await page.evaluate(()=>displayState('queued'));
  assert(await page.locator('footer').evaluate(e=>e.scrollWidth<=e.clientWidth&&e.scrollHeight<=e.clientHeight));
  await snap('panel-queued');
  assert.deepEqual(await stored(),beforeRecovery);
  // 使用模拟的原生消息接收器核实三个按钮的动作。更新器与普通面板各自取消自己的任务。
  await page.addInitScript(()=>{
    window.actions=[];
    window.webkit={messageHandlers:{canvas:{postMessage:m=>actions.push(m.action)}}};
  });
  await page.reload();
  for (const [state,version,expected] of [['busy','','recover'],['recover','','cancelRecovery'],['queued','0.1.9','cancelUpdate']]) {
    await page.evaluate(([s,v])=>{upgradeFrom=v;displayState(s)},[state,version]);
    await page.click('#launch');
    assert.equal(await page.evaluate(()=>actions.at(-1)),expected);
  }
  assert.deepEqual(errors,[]);
  console.log('控制面板通过');
} finally {await browser.close()}
