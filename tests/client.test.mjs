// 仅用于开发验收。独立空白客户端使用三个临时目录，测试结束时只关闭自己启动的实例。
import {mkdirSync, mkdtempSync, readFileSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
// 默认检查当前仓库的构建产物，也可指定其他版本。
const app=process.env.CANVAS_APP||'dist/Codex Canvas.app';
const resources=resolve(app,'Contents/Resources');
const {styling,wallpaperImage}=await import(pathToFileURL(join(resources,'styles.mjs')));

const base=mkdtempSync(join(tmpdir(),'Canvas-QA-')), data=join(base,'data'), codex=join(base,'codex');
for (const folder of [data,codex]) mkdirSync(folder,{mode:0o700});
const bundle='/Applications/ChatGPT.app';
execFileSync('/usr/bin/codesign',['--verify','-R=identifier "com.openai.codex" and anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"',bundle]);
const env={HOME:base,CFFIXED_USER_HOME:base,CODEX_HOME:codex,CODEX_ELECTRON_USER_DATA_PATH:data,
  PATH:'/usr/bin:/bin:/usr/sbin:/sbin',TMPDIR:tmpdir(),LANG:'en_US.UTF-8'};
const photo=readFileSync(join(resources,'Default.png'));
const media=wallpaperImage(photo);
const proc=spawn(bundle+'/Contents/MacOS/ChatGPT',[
  '--user-data-dir='+data,'--remote-debugging-pipe','--disable-background-networking','--disable-component-update'
],{cwd:base,env,stdio:['ignore','ignore','ignore','pipe','pipe']});
let result=1, observed=false;
const timeout=setTimeout(()=>{console.log('未能及时接收到样式确认');proc.kill('SIGTERM')},35000);
proc.once('exit',()=>{clearTimeout(timeout);console.log('独立客户端已退出');process.exit(result)});
const apply=styling(proc,state=>{
  console.log('管道状态',state);
  if(state==='error') {result=1;proc.kill('SIGTERM');return}
  if(state!=='live'||observed)return;
  observed=true;
  setTimeout(()=>apply({mode:'preset',accentId:'orange'},media),300);
  setTimeout(()=>apply({enabled:false},media),1000);
  setTimeout(()=>{result=0;proc.kill('SIGTERM')},2400);
});
apply({},media);
