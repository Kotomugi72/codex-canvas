// 每次测试使用独立目录。默认模拟管道断开行为，--client 仅用于已核对版本的官方空白实例。
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {styleName,checkStyle as checkCSS} from '../Resources/appearance.mjs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

const real=process.argv.includes('--client');
const resources=process.env.CANVAS_APP?join(process.env.CANVAS_APP,'Contents/Resources'):resolve('Resources');
const base=mkdtempSync(join(tmpdir(),'Canvas-Life-')), data=join(base,'data'), codex=join(base,'codex');
const dir=join(base,'Library/Application Support/Codex Canvas'), socket=join(dir,'session.sock');
for (const folder of [data,codex]) mkdirSync(folder,{mode:0o700});
const env={HOME:base,CFFIXED_USER_HOME:base,CODEX_HOME:codex,CODEX_ELECTRON_USER_DATA_PATH:data,
  PATH:'/usr/bin:/bin:/usr/sbin:/sbin',TMPDIR:tmpdir(),LANG:'en_US.UTF-8',QA_NODE:process.execPath,
  QA_FIXTURE:resolve('tests/pipe-client.mjs')};

// 只跟踪本次启动的客户端和它的父进程。exec 保留测试进程号，便于结束该实例。
const wrapper=join(base,'client');
const bundle='/Applications/ChatGPT.app';
if (real) {
  execFileSync('/usr/bin/codesign',['--verify','-R=identifier "com.openai.codex" and anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"',bundle]);
  const version=execFileSync('/usr/bin/plutil',['-extract','CFBundleShortVersionString','raw',bundle+'/Contents/Info.plist'],{encoding:'utf8'}).trim();
  assert(['26.1218.51550','26.1218.102019'].includes(version),'未核对的客户端版本 '+version);
  // 使用项目的热更新样式，写入隔离目录，不读取登录会话的配置。
  publish('--apply');
}
const command=real ? 'exec /Applications/ChatGPT.app/Contents/MacOS/ChatGPT --user-data-dir="$CODEX_ELECTRON_USER_DATA_PATH" --disable-background-networking --disable-component-update "$@"'
  : 'exec "$QA_NODE" "$QA_FIXTURE" "$@"';
writeFileSync(wrapper,'#!/bin/sh\necho "$$ $PPID" >> "$HOME/started"\n'+command+'\n',{mode:0o700});
const file=name=>existsSync(join(base,name))?readFileSync(join(base,name),'utf8').trim():'';
function alive(pid) {
  try { process.kill(pid,0);return true } catch { return false }
}
async function until(check,label,ms=6000) {
  const end=Date.now()+ms;
  while (!check()) {
    if (Date.now()>end) throw Error('等待超时 '+label);
    await wait(60);
  }
}

// 与 Swift 面板使用完全相同的标准输入输出。模拟重开时只允许接回原有会话。
function panel(attach=false) {
  const args=[join(resources,'bridge.mjs'),wrapper];
  if (attach) args.push('--attach');
  const child=spawn(process.execPath,args,{env,cwd:base,stdio:['pipe','pipe','inherit']});
  let status='';
  child.stdout.on('data',data=>{status+=data});
  child.hasPreview=version=>status.includes('--cc-test:'+version);
  child.sendPrefs=(enabled,chat=29)=>child.stdin.write(JSON.stringify({settings:{enabled,chat},refresh:true,custom:false})+'\n');
  // 状态按整行发送。预览 CSS 中的 data-live-response-surface 不能算作连接成功。
  const reported=value=>status.split('\n').slice(0,-1).includes(value);
  child.live=async()=>{
    await until(()=>reported('live')||child.exitCode!==null||reported('error'),'等待客户端',real?35000:7000);
    assert(reported('live')&&!reported('error'),'连接失败 / '+child.exitCode);
    if (real) await until(()=>reported('skin '+JSON.stringify(css)),'收到热更新样式');
  };
  child.done=async(code=0)=>{
    await until(()=>child.exitCode!==null,'面板中转退出');
    assert.equal(child.exitCode,code);
  };
  return child;
}
async function checkStyle(chat) {
  if (real) return wait(550);
  await until(()=>file('sheet1')===(chat?'picture':'empty')&&file('sheet2')===(chat?chat+'%':'empty'),'验证样式 '+chat);
}

// 发布命令和临时替换都在隔离 HOME 中运行，不操作日常使用的样式。
// 发布命令读取项目样式，已安装的应用内置样式可能早于热更新。
const css=readFileSync(new URL('../Resources/wallpaper.css',import.meta.url),'utf8');
const target=join(dir,styleName);
function replaceStyle(version) {
  writeFileSync(target+'.tmp',css+'\n#root{--cc-test:'+version+'}');
  renameSync(target+'.tmp',target);
}
function publish(action) {
  execFileSync(process.execPath,[resolve('apply-style.mjs'),action],{env,cwd:base});
}

// 无会话时拒绝接管。退出面板后再等过旧版的 900 ms 强制退出期，再验证开关和重连。
let ui=panel(true);
try {
  await ui.done(2);
  assert(!file('started'));
  ui=panel();ui.sendPrefs(true);await ui.live();await checkStyle(29);
  const first=file('started');
  const [client,service]=first.split(' ').map(Number);
  assert(client>1&&service>1);
  if (!real) {
    publish('--apply');
    assert.equal(readFileSync(target,'utf8'),css);
    assert.equal(statSync(target).mode&0o077,0);
    for (const bad of ['@import "test";','src:url(test)','src:image-set("test" 1x)']) {
      assert.throws(()=>checkCSS(css+'#root{'+bad+'}'));
    }
    for(const version of [1,2]) {
      replaceStyle(version);
      await until(()=>file('version')===String(version)&&ui.hasPreview(version),'样式与面板同步 '+version);
    }
    writeFileSync(target,'#root{background:url(test)}');
    await wait(240);
    assert.equal(file('version'),'2');
    assert.equal(file('pictures'),'+');
    console.log('连续发布、预览通知、无效文件保留原样及壁纸只写一次通过');
  }
  assert.equal(statSync(dir).mode&0o077,0);
  assert.equal(statSync(socket).mode&0o077,0);
  ui.stdin.end();await ui.done();await wait(1600);
  assert(alive(client)&&alive(service));await checkStyle(29);
  if (!real) {
    replaceStyle(3);
    await until(()=>file('version')==='3','面板退出后的样式更新');
  }
  console.log('退出设置进程后，客户端与样式服务仍在运行');
  ui=panel(true);ui.sendPrefs(false);await ui.live();await checkStyle(0);
  assert(alive(client)&&alive(service));
  if (!real) {
    replaceStyle(4);
    await until(()=>ui.hasPreview(4),'壁纸关闭时收到样式');
    assert.equal(file('version'),'off');
  }
  ui.stdin.end();await ui.done();
  ui=panel(true);ui.sendPrefs(true,47);await ui.live();await checkStyle(47);
  if (!real) {
    await until(()=>file('version')==='4'&&ui.hasPreview(4),'重新开启后使用最新样式');
    publish('--reset');
    await until(()=>file('version')==='local','回到内置样式');
    assert(!existsSync(target));
    assert(alive(client)&&alive(service));
    await checkStyle(47);
    console.log('关闭设置面板、停用再开启、撤销样式全程复用同一客户端');
    // 模糊时用包内显示副本。两页任意一处改成清晰模式时，立即切回原图。
    if (existsSync(join(resources,'Display.jpg'))) {
      const update=(settings,custom=false)=>ui.stdin.write(JSON.stringify({settings,custom})+'\n');
      const common={blur:10,inputBlur:10};
      update({common});
      await until(()=>file('format')==='jpeg','载入内置显示副本');
      const writes=file('pictures');
      update({common:{...common,opacity:60}});
      await checkStyle(60);
      assert.equal(file('pictures'),writes);
      // 改变取景时只发送参数。单独切换预览页不应更新实际窗口。
      const framed={common:{...common,zoom:150},art:{aspect:1.94,light:.82}};
      update(framed);
      await until(()=>file('framed')==='true','接收取景和亮度');
      const rules=file('rules');
      update({...framed,page:'chat'});
      update({common:{...common,opacity:61}});
      await checkStyle(61);
      assert.equal(file('rules'),rules+'+');
      assert.equal(file('pictures'),writes);
      console.log('缩放和亮度经模拟管道生效，纯预览切换不重复下发样式');
      update({common,shared:false,pages:{home:{blur:0},chat:common}});
      await until(()=>file('format')==='png','首页清晰模式恢复原图');
      update({common});
      await until(()=>file('format')==='jpeg','共用模糊恢复显示副本');
      update({common:{...common,inputBlur:0}});
      await until(()=>file('format')==='png','清晰玻璃恢复原图');
      update({common});
      await until(()=>file('format')==='jpeg','再次应用副本');
      writeFileSync(join(dir,'wallpaper'),readFileSync(join(resources,'Default.png')));
      update({common},true);
      await until(()=>file('format')==='png','自选壁纸使用用户原图');
      console.log('内置显示副本、滑块复用、两页分设、清晰玻璃及自选壁纸通过');
    }
  }
  assert.equal(file('started'),first);
  console.log('两次重连、停用与重新启用通过，只启动一个客户端');
  process.kill(client,'SIGTERM');
  await ui.done();
  await until(()=>!alive(service)&&!alive(client)&&!existsSync(socket),'客户端、服务及本地套接字清理');
  console.log('退出测试客户端后，服务、中转及连接文件均已清理');
} finally {
  ui.stdin.end();
  const pid=Number(file('started').split(' ')[0]);
  if (pid>1&&alive(pid)) process.kill(pid,'SIGTERM');
}
