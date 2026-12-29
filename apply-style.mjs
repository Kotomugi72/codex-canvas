// 仅发布本地项目中的壁纸 CSS。不会替换应用、退出客户端或改动任何授权。
import {existsSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {checkStyle,styleName} from './Resources/appearance.mjs';

const directory=join(homedir(),'Library/Application Support/Codex Canvas');
const target=join(directory,styleName);
const action=process.argv[2];
if (action==='--reset') {
  // 只撤销由本命令发布的样式，用户图片和设置原样保留。
  if (existsSync(target)) unlinkSync(target);
  console.log('已切回应用内置样式。');
} else if (action==='--apply') {
  // 先检查完整文本再原子替换，避免监听进程读到写了一半的样式。
  const css=checkStyle(readFileSync(new URL('./Resources/wallpaper.css',import.meta.url),'utf8'));
  mkdirSync(directory,{recursive:true,mode:0o700});
  const staging=target+'.'+process.pid+'.tmp';
  writeFileSync(staging,css,{mode:0o600,flag:'wx'});
  renameSync(staging,target);
  console.log('已发布本地样式。Canvas 0.1.9 及兼容版本会在当前会话或下次启动时读取。');
} else {
  console.error('用法  node apply-style.mjs --apply  或  node apply-style.mjs --reset');
  process.exitCode=1;
}
