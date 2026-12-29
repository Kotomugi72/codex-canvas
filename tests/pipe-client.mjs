// 模拟客户端只回复最小的窗口和样式协议。和 Electron 一样，私有管道断开即退出。
import {Socket} from 'node:net';
import {appendFileSync,writeFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
assert.equal(process.argv[2],'--remote-debugging-pipe');
const input=new Socket({fd:3,readable:true,writable:false});
const output=new Socket({fd:4,readable:false,writable:true});
const send=packet=>output.write(JSON.stringify(packet)+'\0');
const page={targetId:'demo',type:'page',url:'app://-/index.html'};
let tail='', seq=0;
input.on('end',()=>process.exit(0));
input.setEncoding('utf8').on('data',chunk=>{
  const packets=(tail+chunk).split('\0');
  tail=packets.pop();
  for (const packet of packets) {
    const {id,method,params}=JSON.parse(packet);
    let result={};
    if (method==='Target.setDiscoverTargets') send({method:'Target.targetCreated',params:{targetInfo:page}});
    if (method==='Target.attachToTarget') result={sessionId:'one'};
    if (method==='Page.getFrameTree') result={frameTree:{frame:{id:'root',url:page.url}}};
    if (method==='CSS.createStyleSheet') result={styleSheetId:++seq};
    // 只记录测试图片是否存在与对话透明度，不保存图像或样式内容。
    if (method==='CSS.setStyleSheetText') {
      const value=params.styleSheetId===1 ? (params.text?'picture':'empty') :
        params.text.match(/--cc-chat:(\d+%)/)?.[1]||'empty';
      writeFileSync('sheet'+params.styleSheetId,value);
      // 标记规则版本和图片写入次数，避免误把换图或重启当成热更新。
      if (params.styleSheetId===1) {
        appendFileSync('pictures','+');
        writeFileSync('format',params.text.match(/data:image\/(\w+)/)?.[1]||'off');
      } else {
        // 每个加号代表一次参数表写入，只报告是否包含本次测试的缩放与亮度。
        appendFileSync('rules','+');
        writeFileSync('framed',String(params.text.includes(' * 1.5) auto') && params.text.includes('--cc-luma:0.82;')));
        writeFileSync('version',params.text.match(/--cc-test:(\d+)/)?.[1]||(params.text?'local':'off'));
      }
    }
    send({id,result});
  }
});
