import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../extension/blocked.js', import.meta.url), 'utf8');
const returnUrl = 'https://example.org/lesson?q=1&part=2';

// 用可控的计时器检查页面，无需真实等待或依赖浏览器。
function pendingPage() {
  const elements = new Map();
  const timers = [];
  const visits = [];
  const requests = [];
  let status = 'pending';
  function element(id) {
    if (!elements.has(id)) elements.set(id, {addEventListener() {}});
    return elements.get(id);
  }
  runInNewContext(source, {
    URLSearchParams, AbortSignal,
    location: {
      search: '?' + new URLSearchParams({mode:'pending', id:'rev_test', returnUrl}),
      replace(url) { visits.push(url); }
    },
    document: {getElementById: element},
    setTimeout(fn, ms) { timers.push({fn, ms}); },
    async fetch(url) {
      requests.push(url);
      if (status === 'offline') throw Error('offline');
      return {ok:true, status:200, json:async () => ({status})};
    }
  });
  return {element, visits, requests, timers, async next(value) {
    await new Promise(resolve => setImmediate(resolve));
    status = value;
    const timer = timers.shift();
    assert.ok(timer, '应继续跟踪审批');
    await timer.fn();
    return timer.ms;
  }};
}

test('无需呼叫桌宠，断线重连及等待超过 65 秒后仍可自动返回原页面', async () => {
  const page = pendingPage();
  await page.next('offline');
  assert.match(page.element('ask-status').textContent,/重连/);
  let elapsed = 0;
  for (let n = 0; n < 35; n++) elapsed += await page.next('pending');
  assert.ok(elapsed > 65000);
  assert.deepEqual(page.visits, []);
  await page.next('approved');
  await page.next();
  assert.ok(page.requests.every(url => url.endsWith('/ext/review-status?id=rev_test')));
  assert.deepEqual(page.visits, [returnUrl]);
  assert.equal(page.timers.length,0);
});

test('驳回或过期后停止查询，留在待审页并提示重新申请', async () => {
  const page = pendingPage();
  await page.next('closed');
  assert.deepEqual(page.visits, []);
  assert.match(page.element('ask-status').textContent,/未放行/);
  assert.equal(page.element('btn-retry').textContent,'重新申请');
  assert.equal(page.timers.length,0);
});
