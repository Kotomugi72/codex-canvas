// 只接受壁纸和毛玻璃参数。旧版颜色字段不参与预览、保存和样式生成。
(() => {
  const defaults={enabled:true,shared:true};
  const layout={opacity:30,blur:0,reading:42,x:50,y:44,zoom:100,side:62,sideBlur:22,input:83,inputBlur:18,liquid:true,contain:false};
  function read(base,raw={}) {
    const s={...base};
    for (const [key,value] of Object.entries(base)) {
      if (typeof value==='boolean' && typeof raw[key]==='boolean') s[key]=raw[key];
      if (typeof value==='number' && Number.isFinite(raw[key])) {
        const max=key==='zoom'?200:/blur/i.test(key)?36:100;
        s[key]=Math.round(Math.min(max,Math.max(key==='zoom'?100:0,raw[key])));
      }
    }
    return s;
  }
  function clean(raw={}) {
    const s=read(defaults,raw);
    s.page=raw.page==='chat'?'chat':'home';
    // 旧版以两个数字保存浓度，不同的旧值保留为分开模式。
    if (!raw.common && (Number.isFinite(raw.home) || Number.isFinite(raw.chat))) {
      const home=read(layout,{...raw,opacity:raw.home??82});
      const chat=read(layout,{...raw,opacity:raw.chat??29});
      s.shared=home.opacity===chat.opacity;
      s.common={...home};
      if (!s.shared) s.pages={home,chat};
    } else {
      s.common=read(layout,raw.common);
      if (raw.pages || !s.shared) s.pages={home:read(s.common,raw.pages?.home),chat:read(s.common,raw.pages?.chat)};
    }
    return s;
  }
  // 初次分开复制当前值。重新共用时仅复制选中页，保留之前的两套独立参数。
  const pageSettings=(s,page=s.page)=>s.shared?s.common:s.pages[page];
  function toggleSharing(s) {
    if (s.shared) s.pages??={home:{...s.common},chat:{...s.common}};
    // 只有对话页能调整衬底，从首页合并也要沿用对话页的阅读值。
    else s.common={...s.pages[s.page],reading:s.pages.chat.reading};
    s.shared=!s.shared;
  }

  // 同一张样式表携带两页的数值，由 Codex 当前窗口的结构选择。
  function layoutVars(p,prefix,aspect) {
    // 放大时按铺满视口所需的长边计算宽度。玻璃与壁纸共用坐标，窗口缩放不需要脚本监听。
    let size=p.contain?'contain':'cover';
    if (!p.contain && p.zoom>100 && Number.isFinite(aspect) && aspect>0) {
      size='calc(max(var(--cc-width,100vw),var(--cc-height,100vh) * '+aspect+') * '+p.zoom/100+') auto';
    }
    const values={blur:p.blur+'px',side:p.side+'%','side-blur':p.sideBlur+'px',input:p.input+'%',
      'input-blur':p.inputBlur+'px',liquid:+p.liquid,size,position:p.x+'% '+p.y+'%'};
    return Object.entries(values).map(([k,v])=>'--cc-'+prefix+k+':'+v+';').join('');
  }
  function variables(raw) {
    const s=clean(raw);
    const home=pageSettings(s,'home'),chat=pageSettings(s,'chat');
    return ':root{--cc-home:'+home.opacity+'%;--cc-chat:'+chat.opacity+'%;--cc-reading:'+chat.reading+'%;'
      + '--cc-luma:'+(Number.isFinite(raw.art?.light)?Math.min(1,Math.max(0,raw.art.light)):.65)+';'
      +layoutVars(home,'',raw.art?.aspect)+layoutVars(chat,'chat-',raw.art?.aspect)+'}';
  }
  // 0.1.3 可以独立设置两页浓度，其余字段暂时沿用对话页，完整两套参数一起保存。
  function legacySettings(s) {
    const home=pageSettings(s,'home'), chat=pageSettings(s,'chat');
    return {...s,...chat,home:home.opacity,chat:chat.opacity};
  }
  globalThis.CanvasModel={clean,pageSettings,toggleSharing,legacySettings,variables};
})();
