// 通用解锁题，不依赖个人课程。

export const SOBER_PLEDGES = [
  '我知道此刻只是大脑想逃避压力，我决定先回到当下把这一小节完成。',
  '刷完只会更空虚更自责，我现在先深呼吸十秒，继续专注手头的事。',
  '把手机和娱乐留到休息时间，我现在要为自己的目标负起责任。'
];

export const REVIEW_QUESTIONS = [
  ['一小时有多少分钟？', '60', '45', '90', '半小时是 30 分钟。'],
  ['从 9:10 开始专注 25 分钟，几点结束？', '9:35', '9:25', '9:45', '在起始时间上加 25 分钟。'],
  ['完成 3 轮 20 分钟的专注，合计几分钟？', '60', '40', '80', '把每轮时长乘以轮数。'],
  ['计划完成 12 项任务，已完成 5 项，还剩几项？', '7', '6', '8', '用总数减去已完成的数量。']
].map(([prompt, answer, b, c, hint], i) => ({
  id: 'general-' + i, subject: '通用练习', prompt, options: [answer,b,c], answer, hint
}));

export function pickUnlockChallenge() {
  const combined = shuffle(REVIEW_QUESTIONS);
  const selected = combined.slice(0, 2).map((q) => ({
    id: q.id,
    subject: q.subject,
    prompt: q.prompt,
    options: shuffle([...q.options]),
    hint: q.hint
  }));
  const pledge = SOBER_PLEDGES[Math.floor(Math.random() * SOBER_PLEDGES.length)];
  return { questions: selected, pledge };
}

export function verifyChallengeAnswers(questionIds, answers) {
  let correct = 0;
  const details = [];
  for (let i = 0; i < questionIds.length; i += 1) {
    const q = REVIEW_QUESTIONS.find((item) => item.id === questionIds[i]);
    if (!q) continue;
    const ok = String(answers[i] || '').trim() === q.answer;
    if (ok) correct += 1;
    details.push({ id: q.id, ok, hint: ok ? '回答正确' : q.hint });
  }
  return { passed: correct >= 2, correct, total: questionIds.length, details };
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
