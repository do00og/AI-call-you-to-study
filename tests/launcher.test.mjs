import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWhale } from '../src/whale-launch.mjs';
import { prepareDshButton } from '../install.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';

function fixture(guard=false,pet=false,connected=false){
  const calls=[];
  return {calls, guardPort:123,
    probe:async (name,ensure)=>{
      if (name==='guard') return guard && {ok:true};
      if (ensure) {calls.push('window');connected=true;}
      return pet && {guardPort:123,petConnected:connected,petInWindow:connected};
    },
    start(name,args){
      calls.push([name,...args]);
      if(name==='pet')pet=true;
      if(name==='guard'||args.includes('--with-guard'))guard=true;
    },
    console:async()=>{calls.push('console');return 'opened';},wait:async()=>{}
  };
}
test('启动后再次点击只唤回控制台',async()=>{
  const io=fixture();
  await launchWhale(io);
  assert.deepEqual(io.calls,[['pet','--with-guard'],'window','console']);
  io.calls.length=0;
  await launchWhale(io);
  assert.deepEqual(io.calls,['console']);
});
test('只补开缺失的服务和窗口',async()=>{
  for (const [state,expected] of [
    [[true,false],[['pet'],'window','console']], [[false,true,true],[['guard'],'console']],
    [[true,true,false],['window','console']]
  ]) {const io=fixture(...state);await launchWhale(io);assert.deepEqual(io.calls,expected);}
});
test('端口冲突时不启动任何进程',async()=>{
  const io=fixture(true,true,true);io.guardPort=456;
  await assert.rejects(launchWhale(io),/不一致/);
  assert.deepEqual(io.calls,[]);
});
test('DSH 本地命令仅启动固定入口，兼容中文空格目录并合并重复点击', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'鲸鱼 测试 '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bundle=path.join(dir,'dsh-launcher');fs.mkdirSync(bundle);
  fs.mkdirSync(path.join(dir,'src'));
  for(const f of ['package.json','index.js'])fs.copyFileSync(new URL('../dsh-launcher/'+f,import.meta.url),path.join(bundle,f));
  assert.equal(prepareDshButton(dir),bundle);
  fs.writeFileSync(path.join(dir,'src','whale-launch.mjs'), 'import fs from "node:fs"; fs.appendFileSync("count.txt","1"); console.log("启动完成")');
  const {apply}=await import(pathToFileURL(path.join(bundle,'index.js')));
  let command;
  apply({commands:{register(c){command=c;}}});
  assert.equal(command.name,'whale');
  assert.equal((await command.handler({rawInput:'extra'})).kind,'error');
  const results=await Promise.all([command.handler({}),command.handler({})]);
  assert.equal(results[0].text,'启动完成');assert.equal(results[1].kind,'success');
  assert.equal(fs.readFileSync(path.join(dir,'count.txt'),'utf8'),'1');
});
test('侧栏按钮执行 /whale 并显示结果，不发送聊天消息',async()=>{
  const code=fs.readFileSync(new URL('../dsh-launcher/client.js',import.meta.url),'utf8');
  let spec,button,clicked;
  const updates=[];
  runInNewContext(code,{window:{__ModuleLoader__:{load(s){spec=s;}}}});
  const plugin=spec.factory(()=>({createElement:(tag,props,...children)=>({tag,props,children}),useState:v=>[v,next=>updates.push(next)]}));
  plugin.apply({slots:{inject:(_,f)=>f(),register(s,component){assert.equal(s.name,'sidebar.footer.action');button=component;}},
    sessions:{list:{getSnapshot:()=>({byId:{abc:{id:'abc',retainedBy:{mainView:1}}}})}},
    remote:{commands:{execute:async(id,line,args)=>{clicked=[id,line,args.length];return {ok:true,value:{result:{kind:'success',text:'成功'}}};}}}
  });
  await button({wide:true}).children[0].props.onClick();
  assert.deepEqual(clicked,['abc','/whale',0]);assert.deepEqual(updates,['busy','成功','success']);
});
