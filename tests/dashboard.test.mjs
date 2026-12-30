import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboard } from '../focus-guard-src/shared/report.mjs';

test('控制台跨年补齐七天，隐藏上轮科目和原始记录', () => {
  const state = {
    daily: { '2025-12-31': { focusSeconds: 120, completedSessions: 1, title: 'private' } },
    rules: {}, pendingReviews: [], focus: { active: false, subject: 'private' }
  };
  const panel = dashboard(state, new Date(2026, 0, 1).getTime());
  assert.equal(panel.days[0].date, '2025-12-26');
  assert.deepEqual(panel.days[5], { date: '2025-12-31', seconds: 120, rounds: 1 });
  assert.deepEqual(panel.days[6], { date: '2026-01-01', seconds: 0, rounds: 0 });
  assert.ok(!JSON.stringify(panel).includes('private'));
});
