// 内置 6 门期末复习科目 + RoboMaster 的高摩擦解锁复习题库与清醒承诺语

export const SOBER_PLEDGES = [
  '我知道此刻只是大脑想逃避压力，我决定先回到当下把这一小节完成。',
  '刷完只会更空虚更自责，我现在先深呼吸十秒，继续专注手头的事。',
  '把手机和娱乐留到休息时间，我现在要为自己的目标负起责任。'
];

export const REVIEW_QUESTIONS = [
  {
    id: 'mp-1',
    subject: '微机原理',
    prompt: '8086 CPU 中，用于存放下一条待执行指令偏移地址的寄存器是？',
    options: ['IP', 'SP', 'BP', 'DI'],
    answer: 'IP',
    hint: 'Instruction Pointer，指令指针寄存器，与 CS 配合形成物理地址。'
  },
  {
    id: 'mp-2',
    subject: '微机原理',
    prompt: '8086 CPU 的物理地址宽度是多少位，最大直接寻址空间为多大？',
    options: ['20位 / 1MB', '16位 / 64KB', '24位 / 16MB', '32位 / 4GB'],
    answer: '20位 / 1MB',
    hint: '物理地址 = 段地址 × 16 + 偏移地址，共 20 位地址总线。'
  },
  {
    id: 'cir-1',
    subject: '电路原理',
    prompt: '一阶线性动态电路三要素法中，时间常数 τ 对 RC 电路和 RL 电路分别是？',
    options: ['RC 与 L/R', 'R/C 与 RL', 'RC 与 RL', '1/(RC) 与 R/L'],
    answer: 'RC 与 L/R',
    hint: '注意 RL 电路时间常数是 L/R，不是 RL！'
  },
  {
    id: 'cir-2',
    subject: '电路原理',
    prompt: '戴维南等效电路的等效电阻 Req 求法，需要将内部独立电源如何处理？',
    options: ['电压源短路、电流源开路', '电压源开路、电流源短路', '全部短路', '全部开路'],
    answer: '电压源短路、电流源开路',
    hint: '独立源置零：U=0 即短路，I=0 即开路；受控源必须保留！'
  },
  {
    id: 'ctrl-1',
    subject: '控制原理',
    prompt: '在波特图（Bode Plot）中，一个惯性环节 1/(Ts+1) 在转折频率 ω=1/T 之后，对数幅频特性的斜率变化是？',
    options: ['-20 dB/dec', '+20 dB/dec', '-40 dB/dec', '0 dB/dec'],
    answer: '-20 dB/dec',
    hint: '一阶极点使幅频斜率下降 20 dB/dec，相角从 0° 趋向 -90°。'
  },
  {
    id: 'ctrl-2',
    subject: '控制原理',
    prompt: '二阶欠阻尼系统阻尼比 ζ 减小时，阶跃响应的超调量 σ% 会如何变化？',
    options: ['增大', '减小', '不变', '先减小后增大'],
    answer: '增大',
    hint: '阻尼越小振荡越剧烈，超调量越大。'
  },
  {
    id: 'ft-1',
    subject: '流体力学与传热学',
    prompt: '圆管内流动雷诺数 Re 的临界值（判断层流与湍流的分界）通常取多少？',
    options: ['2300', '500', '10000', '100'],
    answer: '2300',
    hint: '圆管内部流动 Rec ≈ 2300（部分教材写作 2000~2320）。'
  },
  {
    id: 'ft-2',
    subject: '流体力学与传热学',
    prompt: '计算静水总压力时，平面总压力公式 P = ρ g h_C A 中的 h_C 代表什么？',
    options: ['受压面形心淹没深度', '受压面最底端深度', '压力中心淹没深度', '液面高度'],
    answer: '受压面形心淹没深度',
    hint: '别忘了乘以受压面积 A！h_C 是形心深度，不是压力中心深度。'
  },
  {
    id: 'md-1',
    subject: '机械设计',
    prompt: '闭式软齿面（≤350 HBS）齿轮传动的主要失效形式和常规设计准则是？',
    options: ['齿面点蚀 / 按接触疲劳强度设计', '轮齿折断 / 按弯曲疲劳强度设计', '齿面胶合 / 按热平衡设计', '塑性变形 / 按静强度设计'],
    answer: '齿面点蚀 / 按接触疲劳强度设计',
    hint: '闭式软齿面先按齿面接触疲劳强度设计，再校核齿根弯曲疲劳强度。'
  },
  {
    id: 'mm-1',
    subject: '机械制造基础',
    prompt: '在基孔制配合中，基准孔的下极限偏差（EI）固定为多少？',
    options: ['0', '+0.01', '-0.01', '随公差等级变化'],
    answer: '0',
    hint: '基孔制基本偏差代号 H，下极限偏差 EI = 0。'
  },
  {
    id: 'rm-1',
    subject: 'RoboMaster',
    prompt: '在自瞄视觉解算中，已知装甲板四个角点的 3D 物理坐标和 2D 像素坐标，求相机到装甲板位姿的核心算法是？',
    options: ['PnP (Perspective-n-Point)', 'ICP', 'RANSAC-Line', 'FFT'],
    answer: 'PnP (Perspective-n-Point)',
    hint: 'solvePnP 解算旋转矩阵 R 与平移向量 t，再结合弹道模型做 Pitch/Yaw 补偿。'
  }
];

export function pickUnlockChallenge(subject = '') {
  const pool = REVIEW_QUESTIONS.filter((q) => subject && q.subject.includes(subject));
  const others = REVIEW_QUESTIONS.filter((q) => !pool.includes(q));
  const combined = [...shuffle(pool), ...shuffle(others)];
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
