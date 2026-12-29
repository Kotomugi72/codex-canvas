// 离线加载应用里的真实前端资源，不连接正在使用的客户端或写入用户设置。
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core');
const resources=resolve(process.env.CANVAS_APP||'dist/Codex Canvas.app','Contents/Resources');
const browser=await chromium.launch({channel:'chrome',headless:true});
const legacy={home:82,chat:30,blur:5,side:30,sideBlur:10,input:0,inputBlur:36};
try {
  const tab=await browser.newPage({viewport:{width:1020,height:670}});
  tab.setDefaultTimeout(4500);
  const errors=[];
  tab.on('pageerror',e=>errors.push(e.message));
  await tab.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.hostname==='canvas.test' && /^\/[a-zA-Z]+\.(html|css|js|png)$/.test(u.pathname))return r.fulfill({path:join(resources,u.pathname)});
    return r.abort();
  });
  // 每次打开面板都模拟服务下发当前项目的 CSS，覆盖应用内置样式。
  const candidate=readFileSync(new URL('../Resources/wallpaper.css',import.meta.url),'utf8');
  const applySkin=css=>tab.evaluate(sheet=>showSkin(sheet),css);
  const ready=async()=>{
    await tab.waitForFunction(()=>document.getElementById('name').textContent);
    await applySkin(candidate);
  };
  const select=id=>tab.click('[data-view='+id+']');
  const active=()=>tab.locator('#views [aria-pressed=true]').getAttribute('data-view');
  const shared=()=>tab.getAttribute('#shared','aria-checked');
  const change=(id,val)=>tab.fill('#'+id,String(val));
  const shot=async name=>{
    if (!process.env.CANVAS_SHOTS) return;
    await tab.mouse.move(0,0);await tab.waitForTimeout(200);
    await tab.screenshot({path:join(process.env.CANVAS_SHOTS,name+'.png')});
  };
  // 直接检查已计算的壁纸和毛玻璃效果，避免只验证滑块文字。
  const style=()=>tab.evaluate(()=>{
    const css=getComputedStyle(document.getElementById('root'),'::before');
    const root=getComputedStyle(document.getElementById('root'));
    const glass=document.querySelectorAll('aside,.composer');
    return [css.opacity,css.filter,css.backgroundPosition,css.backgroundSize,
      root.getPropertyValue('--cc-side').trim(),root.getPropertyValue('--cc-input').trim(),
      ...[...glass].map(el=>(getComputedStyle(el,'::before').content==='""'?getComputedStyle(el,'::before').filter:getComputedStyle(el).backdropFilter).split(' ')[0])];
  });
  const liquid=()=>tab.locator('.composer').evaluate(el=>getComputedStyle(el,'::after').content==='""');
  await tab.goto('https://canvas.test/index.html');await ready();
  assert.equal(await shared(),'true');
  assert(!await tab.isVisible('#reading'));
  assert(await liquid());
  assert.equal((await style())[0],'0.3');
  await change('opacity',55);await change('blur',7);
  const first=await style();
  // 两页共用取景和底部输入框。检查玻璃内的壁纸相对预览原点没有偏移。
  const geometry=()=>tab.evaluate(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect();
    const root=rect('#root'),box=rect('.composer'),scale=root.width/2005;
    const glass=getComputedStyle(document.querySelector('.composer'),'::before');
    return [root.height,rect('aside').width,box.width,root.bottom-box.bottom,
      box.left-root.left+parseFloat(glass.left)*scale,box.top-root.top+parseFloat(glass.top)*scale]
      .map(px=>Math.round(Math.abs(px)/scale));
  });
  assert.deepEqual(await geometry(),[1016,291,736,9,0,0]);
  assert.equal(await tab.locator('main').evaluate(e=>getComputedStyle(e).backgroundImage),'none');
  // 比对开关前后的画布、侧栏、正文、输入框和换图行。兼容升级前已经发布的本地样式。
  const bounds=()=>tab.evaluate(()=>['#frame','#root','aside','.toolbar','#hello','#message','.composerSlot','.composer','.details']
    .map(s=>{
      const {x,y,width,height}=document.querySelector(s).getBoundingClientRect();
      return [x,y,width,height];
    }));
  const skins=['',candidate];
  if (process.env.CANVAS_PREVIOUS_SKIN) skins.push(readFileSync(process.env.CANVAS_PREVIOUS_SKIN,'utf8'));
  for (const skin of skins) {
    await applySkin(skin);
    for (const [width,height] of [[920,620],[1260,800],[1460,640],[1020,670]]) {
      await tab.setViewportSize({width,height});
      for (const view of ['home','chat']) {
        await select(view);
        await tab.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
        const before=await bounds();
        assert.deepEqual(await geometry(),[1016,291,736,9,0,0]);
        await tab.click('#enabled');
        assert.equal(await active(),view);
        assert.deepEqual(await bounds(),before);
        assert.deepEqual(await tab.evaluate(()=>['#root','.composer'].map(s=>getComputedStyle(document.querySelector(s),'::before').content)),['none','none']);
        if (skin===candidate && width===1020) await shot(view+'-off');
        await tab.click('#enabled');
        assert.deepEqual(await bounds(),before);
        assert.deepEqual(await style(),first);
        if (skin===candidate && width===1020) await shot(view+'-on');
      }
    }
  }
  console.log('首页与对话开关前后一致，四种尺寸，样式来源数',skins.length);
  await applySkin(candidate);
  await select('chat');assert.deepEqual(await style(),first);
  assert.deepEqual(await geometry(),[1016,291,736,9,0,0]);
  // 衬底仅在对话中展示，读入旧配置时使用默认值，调整后保留当前页面。
  assert.equal(await tab.inputValue('#reading'),'42');
  // 热更新沿用当前对话预览。关掉壁纸时两种来源都禁用，撤销后恢复内置样式。
  const marker=()=>tab.locator('#root').evaluate(el=>getComputedStyle(el).getPropertyValue('--cc-test').trim());
  await applySkin(candidate+'#root{--cc-test:3}');
  assert.equal(await marker(),'3');
  await tab.click('#enabled');assert.equal(await marker(),'');
  await tab.click('#enabled');assert.equal(await marker(),'3');
  await tab.evaluate(()=>showSkin(''));
  assert.equal(await marker(),'');assert.equal(await active(),'chat');assert.deepEqual(await style(),first);
  await applySkin(candidate);
  await change('reading',54);
  assert.equal(await active(),'chat');
  // 对话预览仅铺单色衬底，透明度随滑块变化。避免缩小时正文周围出现亮带。
  const paper=()=>tab.locator('main').evaluate(el=>{
    const css=getComputedStyle(el);
    const pixel=document.createElement('canvas').getContext('2d');
    pixel.fillStyle=css.backgroundColor;
    pixel.fillRect(0,0,1,1);
    return [css.backgroundImage,Math.round(pixel.getImageData(0,0,1,1).data[3]*100/255)];
  });
  assert.deepEqual(await paper(),['none',54]);
  await change('reading',0);assert.deepEqual(await paper(),['none',0]);
  await change('reading',54);
  await shot('shared');
  await tab.click('#shared');assert.equal(await shared(),'false');
  assert.equal(await active(),'chat');assert.deepEqual(await style(),first);
  // 在对话中切回磨砂。首页继续用液态玻璃，两套滑块互不影响。
  await tab.click('[data-material=frost]');
  assert(!await liquid());
  // 连续拖拽第一条滑块并用方向键微调，不允许切回首页。
  const box=await tab.locator('#wallControls input:visible').first().boundingBox();
  const y=box.y+box.height/2;
  await tab.mouse.move(box.x+box.width*.3,y);await tab.mouse.down();
  await tab.mouse.move(box.x+box.width*.67,y,{steps:12});await tab.mouse.up();
  assert.equal(await active(),'chat');assert.notEqual((await style())[0],first[0]);
  await change('opacity',40);await tab.press('#opacity','ArrowRight');
  await change('reading',36);
  for(const [k,v] of Object.entries({side:41,input:71,blur:11,inputBlur:12,sideBlur:14,x:15,y:16})) {
    await change(k,v);assert.equal(await active(),'chat');
  }
  await tab.click('[data-fit=contain]');
  assert.equal(await tab.locator('[data-mode],.swatch').count(),0);
  const chat=await style();
  assert.deepEqual(chat,['0.41','blur(11px)','15% 16%','contain','41%','71%','blur(14px)','blur(12px)']);
  await select('home');assert.deepEqual(await style(),first);
  assert(!await tab.isVisible('#reading'));
  // 从首页合并时也保留只能在对话中编辑的衬底值。
  await tab.click('#shared');
  assert.match(await tab.textContent('#vars'),/--cc-reading:36%/);
  await tab.click('#shared');
  assert(await liquid());
  await select('chat');await tab.reload();await ready();
  assert.equal(await tab.inputValue('#reading'),'36');
  assert(!await liquid());
  assert.equal(await active(),'chat');assert.deepEqual(await style(),chat);
  await tab.click('#shared');await select('home');assert.deepEqual(await style(),chat);
  assert(!await liquid());
  await change('opacity',70);await select('chat');assert.equal((await style())[0],'0.7');
  await tab.click('#shared');assert.deepEqual(await style(),chat);
  await select('home');assert.deepEqual(await style(),first);
  assert(await liquid());
  console.log('默认共用、首次分开、拖动与方向键、两套玻璃和取景、重开与切换保留均通过');
  // 切换预览和恢复默认不能互相干扰，原图不改变编辑目标。
  await select('chat');await select('photo');await tab.click('[data-fit=cover]');
  assert.equal(await active(),'photo');await select('chat');
  await tab.click('#enabled');await tab.click('#enabled');
  await tab.click('#reset');assert.equal(await active(),'chat');assert.equal(await shared(),'true');
  await tab.evaluate(s=>localStorage.setItem('canvasPrefs',JSON.stringify(s)),legacy);
  await tab.reload();await ready();
  assert.equal(await shared(),'false');assert.equal((await style())[0],'0.82');
  await select('chat');assert.deepEqual(await style(),['0.3','blur(5px)','50% 44%','cover','30%','0%','blur(10px)','blur(36px)']);
  for (const [width,height] of [[920,620],[1260,800],[1460,640],[1020,670]]) {
    await tab.setViewportSize({width,height});
    await tab.waitForTimeout(100);
    assert.deepEqual(await geometry(),[1016,291,736,9,0,0]);
    assert.deepEqual(await paper(),['none',42]);
    assert(await tab.evaluate(()=>['.left','.right'].every(s=>{
      const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth&&e.scrollHeight<=e.clientHeight+1;
    })),'检查布局 '+width);
  }
  await shot('split');assert.deepEqual(errors,[]);
  // 单独创建一页带缓存对话的测试窗口，验证前后台识别及两套样式切换。
  const window=await browser.newPage();
  await window.setContent('<div id="root"><aside data-app-shell-leading-sidebar></aside><main data-app-shell-main-surface data-app-shell-main-pane><div hidden><i data-turn-transcript></i></div><footer class="composer" data-composer-surface-variant></footer></main></div>');
  await change('blur',13);await change('opacity',42);await change('inputBlur',6);
  const css=await tab.textContent('#vars');
  await window.addStyleTag({content:css+candidate});
  const live=()=>window.evaluate(()=>[getComputedStyle(document.querySelector('#root'),'::before').opacity,
    getComputedStyle(document.querySelector('#root'),'::before').filter,getComputedStyle(document.querySelector('footer')).backdropFilter.split(' ')[0]]);
  assert.deepEqual(await live(),['0.82','blur(5px)','blur(36px)']);
  await window.locator('main').evaluate(el=>el.toggleAttribute('data-chatgpt-conversation-turn'));
  assert.deepEqual(await live(),['0.42','blur(13px)','blur(6px)']);
  // 实际客户端的主区仍按原有方式向两边渐隐。
  assert.match(await window.locator('main').evaluate(e=>getComputedStyle(e).backgroundImage),/linear-gradient/);
  console.log('原图、开关、恢复默认、旧设置迁移、四种窗口尺寸及独立示例窗口通过');
  // 模拟已安装的旧会话，只有旧协议需要扁平值。新版本始终优先读取完整的共用和分开参数。
  await tab.evaluate(()=>{upgradeFrom='0.1.5';displayState('live')});
  const wire=()=>tab.evaluate(()=>savedSettings());
  const current=await wire();
  assert.deepEqual(Object.keys(current).sort(),['common','enabled','page','pages','shared']);
  assert.equal(current.pages.chat.opacity,42);
  await tab.evaluate(()=>{upgradeFrom='0.1.3'});
  const split=await wire();
  assert.equal(split.home,82);assert.equal(split.chat,42);
  assert.equal(split.pages.home.blur,5);assert.equal(split.pages.chat.blur,13);
  await tab.click('#shared');
  const common=await wire();
  assert.equal(common.home,42);assert.equal(common.chat,42);
  assert.equal(common.blur,13);
  const restored=await tab.evaluate(value=>{
    const result=CanvasModel.clean(value);CanvasModel.toggleSharing(result);
    return result;
  },common);
  assert.equal(restored.pages.home.opacity,82);
  assert.equal(restored.pages.chat.opacity,42);
  assert.equal(restored.pages.chat.blur,13);
  await tab.evaluate(()=>displayState('upgrade'));
  assert.equal(await tab.textContent('#launch'),'完成更新并启动');
  // 验证等待期间的按钮只请求取消，不会重复启动或用旧预览覆盖新设置。
  await tab.evaluate(()=>displayState('queued'));
  assert.equal(await tab.textContent('#launch'),'取消等待');
  assert.match(await tab.textContent('#note'),/自动安装 Canvas .*重开 Codex 一次/);
  await tab.evaluate(()=>displayState('installOnQuit'));
  assert.equal(await tab.textContent('#launch'),'取消等待');
  assert.match(await tab.textContent('#note'),/不会重新启动/);
  await tab.evaluate(()=>displayState('live'));
  assert.equal(await tab.textContent('#launch'),'退出后安装');
  await tab.evaluate(()=>displayState('running'));
  assert.equal(await tab.textContent('#launch'),'退出后安装');
  assert.deepEqual(errors,[]);
  console.log('旧会话浓度兼容、更新后恢复独立参数及完成更新入口通过');
} finally {await browser.close()}
