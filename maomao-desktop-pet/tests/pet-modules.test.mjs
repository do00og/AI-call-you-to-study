import test from 'node:test';
import assert from 'node:assert/strict';
import { PetSessionManager } from '../src/pet-state.mjs';
import { parseAgyReplyAction } from '../src/agy-bridge.mjs';
import { GuardCompanion, IDLE_CHAT_LINES, cleanSeenTitle } from '../src/guard-companion.mjs';

test('PetSessionManager 正确维护快照并向已连接 WebSocket 推送气泡与动作', () => {
  const session = new PetSessionManager();
  const sent = [];
  session.petSocket = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)) };
  session.petIsWindow = true;

  assert.equal(session.say('你好呀猫猫', 'happy'), true);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].t, 'act');
  assert.deepEqual(sent[0].actions, ['happy']);
  assert.equal(sent[1].t, 'say');
  assert.equal(sent[1].beats[0].text, '你好呀猫猫');

  const snap = session.buildSnapshot();
  assert.equal(snap.onDesktop, true);
  assert.equal(snap.skin.figure, 'kitten');
});

test('parseAgyReplyAction 正确剥离动作指令与中文括号动作描写', () => {
  const raw = '好哒（轻轻抖了抖猫耳），帮你放行 25 分钟！\n<<<ACTION:{"type":"approve","reviewId":"rev_1234","minutes":25,"cue":"happy"}>>>';
  const { bubbleText, action } = parseAgyReplyAction(raw);
  assert.equal(bubbleText, '好哒，帮你放行 25 分钟！');
  assert.deepEqual(action, { type: 'approve', reviewId: 'rev_1234', minutes: 25, cue: 'happy' });
});

test('GuardCompanion 台词不连续重复且微反应遵守 90 秒冷却', () => {
  const session = new PetSessionManager();
  const messages = [];
  session.petSocket = { readyState: 1, send: (raw) => messages.push(JSON.parse(raw)) };

  const companion = new GuardCompanion({ session, focusGuardUrl: 'http://127.0.0.1:17420' });
  const a = companion.pickLine(IDLE_CHAT_LINES.pet);
  const b = companion.pickLine(IDLE_CHAT_LINES.pet);
  assert.notEqual(a.text, b.text, '连续两次抽取台词不应重复');

  assert.equal(companion.tryMicroReaction('第一条微反应', 'happy'), true);
  assert.equal(companion.tryMicroReaction('冷却内第二条微反应', 'wink'), false);
  assert.equal(cleanSeenTitle('流体力学第3章.pdf - Microsoft Edge'), '流体力学第3章.pdf');
});
