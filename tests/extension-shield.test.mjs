import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installOfflineShield } from '../install.mjs';
import { hashDomain, getOfflineShieldHashSet } from '../focus-guard-src/shared/rules.mjs';
import { createWhaleGuardDaemon } from '../src/whale-guard-entry.mjs';

const safeTest = 'https://whale-shield-test.invalid/';
const normal = 'https://docs.ros.org/';
const origin = 'chrome-extension://' + 'a'.repeat(32);

test('扩展导航：正式守护、断线、拒绝配对和过期导航', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'whale-extension-'));
  const ext = path.join(dir,'extension');
  const guard = createWhaleGuardDaemon({dataDir:dir,port:0,tickMs:0,platform:{dispose(){}}});
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
    delete globalThis.whaleKey;
    await guard.stop();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  await guard.start();
  guard.keys.extension = 'fixture-extension';
  fs.mkdirSync(ext);
  fs.mkdirSync(path.join(dir,'data'));
  fs.writeFileSync(path.join(ext,'package.json'), JSON.stringify({type:'module'}));
  for (const name of ['shield-rules.js','offline-shield.js','service-worker.js']) {
    fs.copyFileSync(new URL('../extension/'+name, import.meta.url), path.join(ext,name));
  }
  fs.writeFileSync(path.join(ext,'local-auth.js'),'globalThis.whaleKey="fixture-extension";');
  fs.writeFileSync(path.join(dir,'data','shield-hashes.txt'), hashDomain('index-test.invalid').slice(0,16)+'\r\n');
  installOfflineShield(dir);
  let realUrl = '', mode = 'online', update;
  const redirects = [], store = {};
  const noop = {addListener(){}};
  globalThis.chrome = {
    tabs: {
      onActivated:noop, onRemoved:noop, onUpdated:{addListener(fn){update=fn;}},
      get:async () => ({url:realUrl}),
      update:async (id,{url}) => redirects.push(url)
    },
    action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},
    runtime:{onInstalled:noop,onStartup:noop,onMessage:noop,getURL:name=>origin+'/'+name},
    storage:{local:{get:async()=>store,set:async data=>Object.assign(store,data)}},
    alarms:{onAlarm:noop}
  };
  globalThis.fetch = async (url,opts) => {
    if (url === origin+'/shield-hashes.txt') return new Response(fs.readFileSync(path.join(ext,'shield-hashes.txt')));
    if (mode==='offline') throw Error('offline');
    if (mode==='403') return new Response(null,{status:403});
    if (mode==='invalid') return new Response('{}');
    return originalFetch('http://127.0.0.1:'+guard.port+new URL(url).pathname, {...opts,headers:{...opts.headers, origin}});
  };
  await import(pathToFileURL(path.join(ext,'service-worker.js')));
  let id=0;
  const visit = async (url,actual=url) => {
    realUrl=actual;
    redirects.length=0;
    await update(++id,{url},{url,title:''});
    return redirects[0];
  };
  assert.ok(getOfflineShieldHashSet().size>60000);
  assert.equal(await visit(normal),undefined);
  await originalFetch('http://127.0.0.1:'+guard.port+'/ext/heartbeat', {
    method:'POST', headers:{origin,authorization:'Bearer fixture-extension'},
    body:JSON.stringify({url:safeTest,title:'private-page'})
  });
  assert.equal(guard.store.getState().live.browserTitle,'');
  assert.equal(guard.store.getState().live.browserUrl,'');
  assert.equal(await visit(safeTest),origin+'/blocked.html?mode=shield&test=1');
  assert.equal(guard.store.getState().live.browserUrl,'');
  assert.equal(guard.store.getState().focus.active,false);
  assert.match(await visit('https://example.org/'),/mode=pending/);
  for (mode of ['offline','403','invalid']) {
    assert.equal(await visit(safeTest),origin+'/blocked.html?mode=shield&test=1&local=1');
    assert.equal(await visit(normal),undefined);
    assert.equal(await visit('https://sub.index-test.invalid/'),origin+'/blocked.html?mode=shield&local=1');
    assert.equal(await visit(safeTest,normal),undefined);
    assert.equal(await visit('https://docs.ros.org/whale-test/nsfw/'),origin+'/blocked.html?mode=shield&local=1');
  }
  store.rules={nsfw24hShieldEnabled:false};
  assert.equal(await visit(safeTest),undefined);
});
