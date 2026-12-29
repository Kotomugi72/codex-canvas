// 右侧标签区会按末端工具的实测宽度裁切。复现两处并列的绘制范围和嵌套的标签行。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import {writeFileSync} from 'node:fs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright-core');
const {PNG}=require(process.env.PLAYWRIGHT_CORE?join(dirname(process.env.PLAYWRIGHT_CORE),'pngjs'):'pngjs');
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  const page=await browser.newPage({viewport:{width:460,height:102},deviceScaleFactor:2});
  await page.setContent(`
    <style>
      body{margin:0;font:13px system-ui;color:#2d2d2b}
      #root{--cc-home:100%;--cc-side:30%;--cc-blur:0px;--cc-side-blur:0px;--tools:74px;--codex-base-surface:#f9f9f7}
      #root::before{background-image:linear-gradient(#f5f0ec,#f5f0ec)}
      html[data-theme=dark] #root{--codex-base-surface:#202023;color:white}
      html[data-theme=dark] #root::before{background-image:linear-gradient(#385467,#385467)}
      header{height:46px;position:relative}
      .clip{position:absolute;inset:0;clip-path:inset(-32px var(--tools) -32px 0)}
      .tabs,.tabs>div{display:flex;align-items:center;height:100%;flex:1}
      .tabs>div{margin-right:calc(var(--tools) + 6px)}
      [data-app-shell-header-slot=end]{position:relative;display:grid;height:100%;pointer-events:none}
      [data-app-shell-control-edge]{justify-self:end;width:var(--tools);display:flex;align-items:center;justify-content:space-evenly}
      button{border:0;background:none;color:inherit;font:inherit;border-radius:8px;pointer-events:auto;height:28px}
      .tab{background:#8882;margin-inline:8px;text-align:left;width:130px}
      button[aria-pressed=true]{background:#8882;border-radius:50%;width:28px}
      aside{height:56px;background:var(--codex-base-surface)}
    </style>
    <div id="root"><header data-app-shell-titlebar>
      <div class="clip"><div class="tabs" data-app-shell-focus-area="right-panel">
        <div data-app-shell-focus-area="right-panel"><button class="tab">＋ 新标签页</button>＋</div>
      </div></div>
      <div data-app-shell-header-slot="end"><div data-app-shell-control-edge="right">
        <button>⛶</button><button data-app-shell-focus-area="right-panel" data-app-shell-workspace-layout-toggle="right-panel" aria-pressed="true">◫</button>
      </div></div>
    </header><main data-app-shell-main-surface><aside data-app-shell-focus-area="right-panel">
      <div data-app-shell-tab-panel-controller="right" data-tab-id="sidechat:example" hidden></div>
    </aside></main></div>`);
  const sheet=await page.addStyleTag({path:'Resources/wallpaper.css'});
  // 只取没有文字或图标的底色，比较标签行、留白、按钮区和面板正文。
  const sample=async (name,width=74)=>{
    await page.locator('#root').evaluate((el,w)=>el.style.setProperty('--tools',w+'px'),width);
    const shot=await page.screenshot();
    if(process.env.CANVAS_SHOTS)writeFileSync(join(process.env.CANVAS_SHOTS,'title-'+name+'.png'),shot);
    const {data}=PNG.sync.read(shot);
    const rgb=(x,y)=>data.toString('hex',8*(y*920+x),8*(y*920+x)+3);
    const edge=460-width;
    const colors=[rgb(edge-24,24),rgb(edge-2,24),rgb(edge+1,24),rgb(edge+1,65)];
    console.log(name,colors);
    assert.equal(new Set(colors).size,1);
  };
  await sample('new');
  await page.locator('.tab').evaluate(el=>el.textContent='终端');
  await sample('terminal',106);
  await page.locator('[data-tab-id]').evaluate(el=>el.hidden=false);
  await page.locator('.tab').evaluate(el=>el.textContent='侧边聊天');
  await sample('chat');
  await page.locator('html').evaluate(el=>el.dataset.theme='dark');
  await sample('dark',90);
  // 玻璃只在外层绘制。切换到隐藏或收起状态时撤销，按钮始终可点。
  const edge=page.locator('[data-app-shell-control-edge]');
  const bg=el=>el.evaluate(e=>getComputedStyle(e).backgroundColor);
  const clear='rgba(0, 0, 0, 0)';
  assert.notEqual(await bg(edge),clear);
  assert.equal(await bg(page.locator('.tabs>div')),clear);
  // 当前两种模糊相同，按钮区不需要额外采样。调高侧栏模糊后只加一层。
  const filters=()=>page.evaluate(()=>['.tabs','.tabs>div','[data-app-shell-control-edge]','aside']
    .map(selector=>getComputedStyle(document.querySelector(selector)).backdropFilter));
  assert.deepEqual(await filters(),['none','none','none','none']);
  await page.locator('#root').evaluate(el=>el.style.setProperty('--cc-side-blur','16px'));
  const blur='blur(16px) saturate(1.08) brightness(0.7)';
  assert.deepEqual(await filters(),[blur,'none',blur,blur]);
  await page.locator('.tab').click({trial:true});
  await page.locator('[data-app-shell-workspace-layout-toggle]').click({trial:true});
  // 停用后恢复原生背景。重新启用后，隐藏标题、收起面板都不应留下色块。
  await sheet.evaluate(e=>e.media='not all');
  assert.equal(await bg(edge),clear);
  await sheet.evaluate(e=>e.media='all');
  assert.notEqual(await bg(edge),clear);
  await page.locator('.tabs').evaluate(el=>el.setAttribute('aria-hidden','true'));
  assert.equal(await bg(edge),clear);
  await page.locator('.tabs').evaluate(el=>el.removeAttribute('aria-hidden'));
  await page.locator('aside').evaluate(el=>el.remove());
  assert.equal(await bg(edge),clear);
  console.log('右栏标题底色、动态宽度、深浅模式、按钮和收起状态通过');
} finally {await browser.close()}
