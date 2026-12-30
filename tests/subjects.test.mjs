import test from 'node:test';
import assert from 'node:assert/strict';
import { editSubjects } from '../focus-guard-src/shared/subjects.mjs';
import { createDefaultState, startSession } from '../focus-guard-src/shared/store.mjs';
import { pickUnlockChallenge, REVIEW_QUESTIONS, verifyChallengeAnswers } from '../focus-guard-src/shared/questions.mjs';

test('空科目列表仍可自由开始专注和完成两道通用解锁题', () => {
  const s = createDefaultState();
  startSession(s,{subject:'  '});
  assert.equal(s.focus.subject,'自主学习');
  assert.deepEqual(s.rules.subjects,[]);
  const ids = pickUnlockChallenge().questions.map(q=>q.id);
  assert.equal(new Set(ids).size,2);
  const answers = ids.map(id => REVIEW_QUESTIONS.find(q => q.id === id).answer);
  assert.equal(verifyChallengeAnswers(ids,answers).passed,true);
});

test('可更新关键词，拒绝空名和重名，改名保留关键词', () => {
  let subjects = editSubjects([], 'subject-save',' 阅读 ','初读');
  subjects = editSubjects(subjects,'subject-save','阅读','精读,泛读');
  subjects = editSubjects(subjects,'subject-save','练习');
  assert.throws(()=>editSubjects(subjects,'subject-rename','阅读','练习'));
  assert.throws(()=>editSubjects(subjects,'subject-save',' '));
  const result = editSubjects(subjects,'subject-rename','阅读','朗读');
  assert.deepEqual(result[0],{name:'朗读',keywords:['精读','泛读']});
  assert.equal(result.length,2);
});
