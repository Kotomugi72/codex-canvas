// 与设置面板同寿命的中转进程。只转发外观参数和状态，退出时只关闭自己的连接。
import {lstatSync,mkdirSync,readlinkSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {fork} from 'node:child_process';
import {createConnection} from 'node:net';
import {once} from 'node:events';

const support=join(homedir(),'Library/Application Support');
const dir=join(support,'Codex Canvas');
mkdirSync(dir,{recursive:true,mode:0o700});
process.chdir(dir); // 相对路径避免超出 macOS 本地套接字的长度限制。
const socket='./session.sock';
process.stdout.on('error',()=>process.exit(0));

// 普通方式启动的 Codex 没有 Canvas 管道，不能接管，也不重复启动。
function occupied() {
  try {
    const path=readlinkSync(join(support,'Codex/SingletonLock'));
    const pid=Number(path.match(/-(\d+)$/)?.[1]);
    if (pid>0) { process.kill(pid,0); return true; }
  } catch (e) { if (!['ENOENT','ESRCH'].includes(e.code)) return true; }
  return false;
}

// 先接回原有会话。仅在首次连接失败且客户端空闲时启动服务，等待它就绪再连接一次。
async function connect() {
  const link=createConnection(socket);
  await once(link,'connect');
  return link;
}
let link;
try {
  link=await connect();
} catch (error) {
  if (!['ENOENT','ECONNREFUSED'].includes(error.code)) throw error;
  if (process.argv[3]==='--attach' || occupied()) process.exit(2);
  // 异常退出可能留下旧套接字，保留同名的普通文件。
  if (error.code==='ECONNREFUSED') {
    if (!lstatSync(socket).isSocket()) throw error;
    unlinkSync(socket);
  }
  const service=fork(new URL('./session.mjs',import.meta.url),[process.argv[2]],{
    detached:true,stdio:['ignore','ignore','ignore','ipc']
  });
  const failed=()=>process.exit(1);
  service.once('exit',failed);
  await once(service,'message');
  service.off('exit',failed);
  service.unref();
  link=await connect();
}
// 退出面板只会结束此处的中转。收到客户端退出通知时也结束中转，让面板可再次启动。
link.once('error',()=>process.exit(1));
link.once('close',()=>process.exit(0));
process.stdin.pipe(link).pipe(process.stdout);
