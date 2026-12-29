// 只在本次 Codex 运行期间持有私有样式管道。工作目录是 Canvas 的用户专属目录。
import {existsSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createInterface} from 'node:readline';
import {styling,wallpaperImage} from './styles.mjs';
import {watchStyle} from './appearance.mjs';

const panels=new Set();
let state='waiting', render, media, source;
let latest, appearance='';
function notify(next) {
  state=next;
  for (const panel of panels) panel.write(state+'\n');
}

// 仅替换当前规则表。面板已退出时也可更新，重新打开时按同一份 CSS 预览。
const preview=panel=>panel.write('skin '+JSON.stringify(appearance)+'\n');
watchStyle(css=>{
  appearance=css;
  if (latest?.enabled!==false && render) render(latest,media,appearance);
  for (const panel of panels) preview(panel);
});

// 两页共用一张图。只要有一处需要清晰细节，就使用原图。自选壁纸仍从用户目录读取。
const original=new URL('Default.png',import.meta.url);
const display=new URL('Display.jpg',import.meta.url);
const hasDisplay=existsSync(display);
function picture(settings,custom) {
  if (custom) return 'wallpaper';
  if (!hasDisplay) return original;
  const prefs=CanvasModel.clean(settings);
  const blurred=page=>{
    const p=CanvasModel.pageSettings(prefs,page);
    return p.blur>=4 && (p.inputBlur>=4 || p.input===100);
  };
  return blurred('home') && blurred('chat') ? display : original;
}

// 换图或跨过模糊阈值时重载一次图片。其他滑块只更新样式，滚动和激活窗口不读文件。
function update(line) {
  try {
    const {settings,custom,refresh}=JSON.parse(line);
    if (refresh) media=null;
    if (settings.enabled!==false) {
      const next=picture(settings,custom);
      if (!media || next!==source) {
        media=wallpaperImage(readFileSync(next));
        source=next;
      }
    }
    if (!render) launch();
    latest=settings;
    render(settings,media,appearance);
  } catch { notify('error'); }
}

// 只有官方客户端退出时才结束会话。面板断开、重开都不触碰客户端的管道。
function launch() {
  clearTimeout(startup);
  const app=spawn(process.argv[2],['--remote-debugging-pipe'],{
    cwd:homedir(),stdio:['ignore','ignore','ignore','pipe','pipe']
  });
  app.once('error',()=>finish('error'));
  app.once('exit',()=>finish('stopped'));
  render=styling(app,notify);
}
function finish(last) {
  server.close();
  for (const panel of panels) panel.end(last+'\n');
}

// 本地套接字不提供调试命令。收到首条设置后才启动 Codex，后续面板复用同一进程。
const server=createServer(panel=>{
  panels.add(panel);
  panel.write(state+'\n');
  preview(panel);
  panel.on('error',()=>panel.destroy());
  panel.once('close',()=>panels.delete(panel));
  const lines=createInterface({input:panel});
  lines.on('error',()=>panel.destroy());
  lines.on('line',update);
});
const startup=setTimeout(()=>server.close(),10000);
const mask=process.umask(0o077);
server.listen('./session.sock',()=>{
  process.umask(mask);
  process.send('ready',()=>process.disconnect());
});
