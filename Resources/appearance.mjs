// 仅在 Canvas 的私有目录读取本机样式。壁纸数据与所有可执行代码仍由应用包提供。
import {lstatSync,readFileSync,watch} from 'node:fs';
// 旧版热更新还会改写预览布局。两代样式独立存放，回退时仍可继续使用原文件。
export const styleName='wallpaper-v2.css';

// 只接收本项目的纯 CSS，不让样式更新引入脚本、外部图片、字体或其他样式表。
export function checkStyle(text) {
  const rules=text.replace(/\/\*[\s\S]*?\*\//g,'');
  if (!rules.trimStart().startsWith('#root') || !rules.includes('--cc-bg:') || !rules.trimEnd().endsWith('}') ||
      text.length>65536 || /[\\<\0]|@(?!container\b|media\b)|\b(?:url|src|image|image-set)\s*\(/i.test(rules)) {
    throw Error('外观文件不符合本地壁纸样式格式');
  }
  return text;
}

function localStyle() {
  const info=lstatSync(styleName,{throwIfNoEntry:false});
  if (!info) return '';
  if (!info.isFile() || info.size>65536 || info.uid!==process.getuid()) throw Error('外观文件不可用');
  return checkStyle(readFileSync(styleName,'utf8'));
}

// 监听目录以兼容原子替换和撤销。没有更新时不轮询，失效文件不覆盖上次有效的样式。
export function watchStyle(apply) {
  let current;
  function refresh() {
    try {
      const next=localStyle();
      if (current===next) return;
      current=next;
      apply(next);
    } catch (err) { console.warn('已忽略外观更新',err.message); }
  }
  try {
    const watcher=watch('.',{persistent:false},(_,name)=>{
      if (!name || name===styleName) refresh();
    });
    watcher.on('error',err=>console.warn('无法监听外观更新',err.message));
  } catch (err) { console.warn('无法监听外观更新',err.message); }
  refresh();
}
