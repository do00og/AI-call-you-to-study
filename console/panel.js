const MOOD_INFO = {
  happy: {
    emoji: '🐋✨',
    label: '大肥鱼开心陪伴中',
    desc: '跟着节奏，陪你一步一步稳稳推进～',
  },
  proud: {
    emoji: '🌟😺',
    label: '大肥鱼超骄傲夸夸',
    desc: '今天已经顺利完成专注轮次啦，给你大大的赞！',
  },
  alert: {
    emoji: '👀🐾',
    label: '大肥鱼歪头盯紧中',
    desc: '发现待审灰区请求或轻微波动，快回来把关一下哦～',
  },
  strict: {
    emoji: '🛡️😾',
    label: '大肥鱼鼓腮严防中',
    desc: '护盾/拦截已触发！深呼吸十秒，别被多巴胺带跑啦！',
  },
};

let currentState = null;
let selectedSubject = '';
let editingSubject = '';
let keywords = '';
let selectedMinutes = 50;
const drafts = {};
let confirmClear = false;
let revision = 0;
const editing = () => document.activeElement?.matches('input, select');

let statusMessage = '';
let unlockMode = 'quiz';
let unlockAnswers = ['', ''];
let unlockPledgeInput = '';

function fmtMMSS(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function focusClock(focus) {
  if (!focus.openEnded) return fmtMMSS(Math.ceil((focus.endsAt - Date.now()) / 1000));
  const elapsed = Math.max(0, Math.floor((Date.now() - focus.startedAt) / 1000));
  const hours = Math.floor(elapsed / 3600);
  return (hours ? hours + ':' : '') + fmtMMSS(elapsed % 3600);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setFeedback(msg) {
  statusMessage = msg || '';
  render();
}

async function callTool(name, args = {}) {
  if (busy) return;
  try {
    busy = true;
    revision++;
    const res = { structuredContent: await whale.request(name, args) };
    if (res?.isError) throw new Error(res.content?.[0]?.text || '操作未完成');
    if (res?.structuredContent) {
      currentState = res.structuredContent;
    }
    const text =
      res?.structuredContent?.message || res?.structuredContent?.feedback || '';
    if (text) statusMessage = text;
    render();
    return res;
  } catch (err) {
    setFeedback(`操作失败：${err?.message || err}`);
    return null;
  } finally {
    busy = false;
    revision++;
  }
}

function studyCards({ report: r, rules: prefs = {}, focus }) {
  if (!r) return '';
  const active = prefs.snapshotsEnabled && !prefs.snapshotsPaused;
  const btn = (act, value, label, disabled = false) =>
    `<button class="btn ghost sm" data-action="${act}" data-value="${value}" ${disabled ? 'disabled' : ''}>${label}</button>`;
  const modes = { companion: '陪伴', normal: '普通', strict: '严格' };
  return `<section class="card">
    <div class="card-head"><h3>学习复盘</h3><span class="badge ok">Lv.${r.level} · ${r.xp} XP</span></div>
    <div style="white-space:pre-line;line-height:1.8">${escapeHtml(r.summary)}</div>
    <div class="row gap-sm wrap-row mt-sm">
      ${!focus.active ? btn('recommend', '', '采用建议时长') : ''}
    </div>
    <div class="muted small mt-sm">每专注 1 分钟积累 1 XP，距下一级还差 ${60 - (r.xp % 60)} XP</div>
    <progress style="width:100%;accent-color:#9176ef" max="60" value="${r.xp % 60}"></progress>
    <div class="row gap-sm wrap-row mt-xs">
    </div>
  </section>
  <section class="card">
    <div class="card-head"><h3>游戏与手机监督</h3></div>
    <div class="chips">${Object.entries(modes)
      .map(
        ([key, label]) =>
          `<button class="chip ${prefs.supervision === key ? 'active' : ''}" data-action="mode" data-value="${key}">${label}</button>`,
      )
      .join('')}</div>
    <p class="small muted">陪伴只提醒，不关游戏或操作手机。普通只尝试关闭持续在前台的游戏。严格还会尝试关闭后台游戏和启动器。普通和严格沿用手机规则，浏览器规则独立生效。</p>
    <div class="card-head"><h3>本地窗口快照</h3><span class="badge">${active ? '已开启' : prefs.snapshotsEnabled ? '已暂停' : '已关闭'}</span></div>
    <div class="muted small">开启后，专注期间和平时都会定时或在切窗后记录前台窗口。最多保留 24 小时、200 张。排除名单只影响快照，窗口足迹仍会记录。</div>
    <div class="row gap-sm wrap-row mt-sm">
      ${active ? btn('capture', 'pause', '暂停') : btn('capture', 'on', prefs.snapshotsEnabled ? '继续' : '开启快照')}
      ${prefs.snapshotsEnabled ? btn('capture', 'off', '关闭') : ''}
      ${btn('clear', 'confirm', confirmClear ? '确认删除全部已记录快照' : '清空快照')}
      ${confirmClear ? btn('cancel-clear', '', '取消') : ''}
      ${btn('retry', 'confirm', '重试删除失败项')}
    </div>
    <label class="small">排除应用（用逗号分隔进程名）
      <input class="input" style="width:100%" maxlength="2000" id="exclude" placeholder="例如 WeChat.exe, chrome.exe" value="${escapeHtml(drafts.exclude ?? prefs.snapshotExcludedApps.join(', '))}" />
    </label>
    ${btn('exclude', '', '保存排除名单')}
  </section>`;
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  if (!currentState) {
    root.innerHTML = `<div class="loading">✨ 大肥鱼正在唤醒专注守护面板...</div>`;
    return;
  }

  const s = currentState;
  const focus = s.focus || {};
  const live = s.live || {};
  const today = s.today || {};
  const rules = s.rules || {};
  const unlock = s.unlockFlow || {};
  const pending = s.pendingReviews || [];
  const mood = MOOD_INFO[live.mood] || MOOD_INFO.happy;

  const focusMin = Math.round((today.focusSeconds || 0) / 60);
  const distMin = Math.round((today.distractionSeconds || 0) / 60);

  const subjectChips = (rules.subjects || [])
    .map((item) => item.name)
    .map(
      (sub) =>
        `<button class="chip ${selectedSubject === sub ? 'active' : ''}" data-action="pick-subject" data-value="${escapeHtml(sub)}">${escapeHtml(sub)}</button>`,
    )
    .join('');

  const pendingHtml =
    pending.length === 0
      ? `<div class="muted small">当前没有灰区视频/网页等待审理，非常自律～</div>`
      : pending
          .map(
            (r) => `
        <div class="pending-item">
          <div class="pending-title">《${escapeHtml(r.title)}》</div>
          <div class="muted small">${escapeHtml(r.kind === 'bilibili' ? `B站 · ${r.zone || '未分区'} · UP: ${r.uploader || '未知'}` : `网页 · ${r.zone || ''}`)}</div>
          <div class="row gap-sm mt-xs">


            <button class="btn primary sm" data-action="approve" data-id="${escapeHtml(r.id)}">放行 25 分钟</button><button class="btn ghost sm" data-action="reject-review" data-id="${escapeHtml(r.id)}">算了，确实摸鱼</button>
          </div>
        </div>`,
          )
          .join('');

  let unlockHtml = '';
  if (unlock.active && unlock.challenge) {
    const left = unlock.remainingSeconds || 0;
    const ready = left <= 0;
    const quizFields = (unlock.challenge.questions || [])
      .map(
        (q, idx) => `
        <div class="quiz-box">
          <div class="quiz-q">${idx + 1}. [${escapeHtml(q.subject)}] ${escapeHtml(q.prompt)}</div>
          <div class="quiz-opts">
            ${(q.options || [])
              .map(
                (opt) => `
              <button class="chip ${unlockAnswers[idx] === opt ? 'active' : ''}" data-action="pick-answer" data-qidx="${idx}" data-val="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`,
              )
              .join('')}
          </div>
        </div>`,
      )
      .join('');

    unlockHtml = `
      <section class="card warn-card">
        <div class="card-head">
          <h3>⏳ 高摩擦冷静冷却期</h3>
          <span class="badge ${ready ? 'ok' : 'warn'}">${ready ? '冷却完成' : `还需冷静 ${fmtMMSS(left)}`}</span>
        </div>
        <p class="muted small">冲动往往只持续几分钟。等倒计时归零后，答对 2 道复习题或完整手打清醒语即可理性退出；现在回心转意随时可以点取消哦！</p>
        <div class="row gap-sm mt-xs">
          <button class="chip ${unlockMode === 'quiz' ? 'active' : ''}" data-action="set-unlock-mode" data-val="quiz">复习题解锁</button>
          <button class="chip ${unlockMode === 'pledge' ? 'active' : ''}" data-action="set-unlock-mode" data-val="pledge">手打清醒语解锁</button>
        </div>
        ${
          unlockMode === 'quiz'
            ? quizFields
            : `<div class="pledge-box">
                <div class="small muted">请一字不差手打以下句子：</div>
                <div class="pledge-target">${escapeHtml(unlock.challenge.pledge)}</div>
                <input id="pledge-input" class="input" type="text" value="${escapeHtml(unlockPledgeInput)}" placeholder="在这里手打清醒承诺语..." />
              </div>`
        }
        <div class="row gap-sm mt-sm">
          <button class="btn danger" ${ready ? '' : 'disabled'} data-action="verify-unlock">${ready ? '提交校验并解锁' : `冷却中 (${fmtMMSS(left)})`}</button>
          <button class="btn primary" data-action="cancel-unlock">算了，继续专注！</button>
        </div>
      </section>`;
  }

  root.innerHTML = `
    <div class="wrap">
      <header class="hero">
        <div class="hero-top">
          <div>
            <div class="title">🐋 大肥鱼专注守护台</div>
            <div class="subtitle">${mood.emoji} ${mood.label} · ${mood.desc}</div>
          </div>
          <span class="pill ${focus.active ? 'live' : ''}">${focus.active ? '专注守护中' : '24h 常驻护盾'}</span>
        </div>
        ${
          focus.active
            ? `<div class="timer-box">
                <div class="timer-subject">当前目标：${escapeHtml(focus.subject)}${focus.paperMode ? ' · ✍️ 纸笔模式' : ''}</div>
                ${focus.openEnded ? '<div class="timer-subject">自由专注 · 已用时间</div>' : ''}
                <div class="timer-digits" id="timer-digits">${focusClock(focus)}</div>
                <div class="row gap-sm">
                  <button class="btn ghost sm" data-action="toggle-paper">${focus.paperMode ? '关闭纸笔模式' : '切换纸笔做题模式'}</button>
                  ${focus.openEnded
                    ? '<button class="btn primary sm" data-action="finish-focus">结束并记录</button>'
                    : '<button class="btn danger-outline sm" data-action="begin-early-exit">申请提前结束（3分钟冷却）</button>'}
                </div>
              </div>`
            : ''
        }
      </header>

      ${statusMessage ? `<div class="banner">${escapeHtml(statusMessage)}</div>` : ''}
      ${unlockHtml}

      <section class="card">
        <div class="card-head">
          <h3>📡 三端实时感知</h3>
          <span class="muted small">守护端口 ${escapeHtml(s.daemonUrl || '127.0.0.1:17420')}</span>
        </div>
        <div class="grid-3">
          <div class="stat-tile">
            <div class="dot ${live.pcCategory === 'game' ? 'red' : 'green'}"></div>
            <div class="tile-k">电脑前台</div>
            <div class="tile-v" title="${escapeHtml(live.pcWindowTitle)}">${escapeHtml(live.pcProcessName || '等待守护')}</div>
            <div class="muted tiny">空闲 ${Math.floor((live.pcIdleSeconds || 0) / 60)}m ${(live.pcIdleSeconds || 0) % 60}s</div>
          </div>
          <div class="stat-tile">
            <div class="dot ${live.extensionConnected ? 'green' : 'amber'}"></div>
            <div class="tile-k">浏览器扩展</div>
            <div class="tile-v">${live.extensionConnected ? '在线守卫中' : '未连接'}</div>
            <div class="muted tiny">${escapeHtml(live.browserDomain || '加载 extension/')}</div>
          </div>
          <div class="stat-tile">
            <div class="dot ${live.adbConnected ? (live.adbScreenOn ? 'amber' : 'green') : 'gray'}"></div>
            <div class="tile-k">安卓手机 ADB</div>
            <div class="tile-v">${live.adbConnected ? (live.adbScreenOn ? '亮屏使用中' : '已插线·息屏') : '未插线'}</div>
            <div class="muted tiny">${escapeHtml(live.adbConnected ? live.adbForegroundLabel || live.adbDeviceId : '已启用空闲点名兜底')}</div>
          </div>
        </div>
      </section>

      ${
        !focus.active
          ? `<section class="card">
              <div class="card-head"><h3>🚀 开启一轮专注</h3></div>
              <div class="chips">${subjectChips}</div>
              <div class="row gap-sm mt-sm">
                <input id="custom-subject" class="input" value="${escapeHtml(selectedSubject)}" placeholder="自定义科目或任务..." />
                <select id="duration-select" class="select" aria-label="专注时长">
                  <option value="0" ${selectedMinutes === 0 ? 'selected' : ''}>自由专注（手动结束）</option>
                  <option value="25" ${selectedMinutes === 25 ? 'selected' : ''}>25 分钟</option>
                  <option value="50" ${selectedMinutes === 50 ? 'selected' : ''}>50 分钟</option>
                  <option value="90" ${selectedMinutes === 90 ? 'selected' : ''}>90 分钟</option>
                </select>
              </div>
              <input class="input mt-sm" id="subject-words" maxlength="1000" value="${escapeHtml(keywords)}" placeholder="可选关键词，用逗号分隔" />
              <div class="row gap-sm mt-xs wrap-row">
                <button class="btn ghost sm" data-action="subject-save">保存为常用科目</button>
                ${editingSubject ? '<button class="btn ghost sm" data-action="subject-rename">改名</button><button class="btn ghost sm" data-action="subject-delete">移除所选科目</button>' : ''}
              </div>
              <div class="checks mt-sm">
                <label class="check"><input id="chk-phone" type="checkbox" ${drafts.phone === true ? 'checked' : ''} /> 手机已插线托管或放到够不着的地方</label>
                <label class="check"><input id="chk-paper" type="checkbox" ${(drafts.paper ?? focus.paperMode) ? 'checked' : ''} /> 纸笔做题模式（看教材算题不误报空闲）</label>
              </div>
              <button class="btn primary full mt-sm" data-action="start-focus">开始专注，让大肥鱼看住我 ✨</button>
            </section>`
          : ''
      }

      ${studyCards(s)}

      <section class="card">
        <div class="card-head">
          <h3>⚖️ 灰区待审队列</h3>
          <span class="badge ${pending.length > 0 ? 'warn' : 'ok'}">${pending.length} 条</span>
        </div>
        ${pendingHtml}
      </section>

      <section class="card">
        <div class="card-head">
          <h3>📊 今日自律统计（${escapeHtml(today.date || '')}）</h3>
        </div>
        <div class="grid-4">
          <div class="kpi"><div class="kpi-n">${focusMin}m</div><div class="kpi-l">累计专注</div></div>
          <div class="kpi"><div class="kpi-n">${today.completedSessions || 0}</div><div class="kpi-l">完成轮次</div></div>
          <div class="kpi"><div class="kpi-n">${today.shieldBlockedCount || 0}</div><div class="kpi-l">护盾挡下(脱敏)</div></div>
          <div class="kpi"><div class="kpi-n">${(today.escapeEvents || []).length}</div><div class="kpi-l">逃逸记录</div></div>
        </div>
        <div class="muted tiny mt-xs">今日游戏/分心累计约 ${distMin} 分钟。护盾仅记次数，不存具体网址。</div>
      </section>

      <section class="card">
        <div class="card-head"><h3>🛡️ 快捷规则与隐私护盾</h3></div>
        <div class="row gap-sm">
          <input id="rule-input" value="${escapeHtml(drafts.rule)}" class="input" placeholder="输入域名（如 example.com）或 UP 主名..." />
        </div>
        <div class="row gap-sm mt-xs wrap-row">
          <button class="btn ghost sm" data-action="rule-add" data-kind="add_whitelist_uploader">+ 教学 UP 主白名单</button>
          <button class="btn ghost sm" data-action="rule-add" data-kind="add_whitelist_domain">+ 学习站点白名单</button>
          <button class="btn ghost sm" data-action="rule-add" data-kind="add_personal_nsfw_domain">+ 个人严禁域名(SHA-256脱敏)</button>
        </div>
        <div class="muted tiny mt-xs">
          已启用：B站源头净化(${rules.bilibiliPurifyEnabled ? '开' : '关'}) · 24h护盾(${rules.nsfw24hShieldEnabled ? '开' : '关'}) · 自定义脱敏严禁域名 ${rules.customNsfwCount || 0} 条 · 白名单 UP 主 ${(rules.whitelistUploaders || []).length} 位
        </div>
      </section>
    </div>
  `;

  arrange(root, s);
  bindEvents(root);
}

function bindEvents(root) {
  root.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const act = el.getAttribute('data-action');
      if (act === 'approve')
        await callTool('review_pending_request', {
          review_id: el.dataset.id,
          decision: 'approve',
          allow_minutes: 25,
        });
      else if (act === 'recommend') {
        selectedMinutes = currentState.report.minutes;
        setFeedback(
          '已选择 ' + selectedMinutes + ' 分钟，确认科目后即可开始。',
        );
      } else if (act === 'clear' && !confirmClear) {
        confirmClear = true;
        render();
      } else if (act === 'cancel-clear') {
        confirmClear = false;
        render();
      } else if (
        ['mode', 'capture', 'clear', 'retry', 'exclude', 'reward'].includes(act)
      ) {
        confirmClear = false;
        const value =
          act === 'exclude'
            ? document.getElementById('exclude').value
            : el.dataset.value;
        await callTool('app_preferences', { action: act, value });
      } else if (act === 'pick-subject') {
        selectedSubject = editingSubject = el.dataset.value;
        keywords =
          currentState.rules.subjects
            .find((item) => item.name === selectedSubject)
            ?.keywords.join(', ') || '';
        render();
      } else if (act.startsWith('subject-')) {
        const name = selectedSubject.trim();
        const value = act === 'subject-save' ? name : editingSubject;
        const extra = act === 'subject-rename' ? name : keywords;
        if (!value || (!name && act !== 'subject-delete'))
          return setFeedback('请填写科目名称');
        if (
          act === 'subject-rename' &&
          currentState.rules.subjects.some((s) => s.name === name)
        ) {
          return setFeedback('请输入未使用的新名称');
        }
        const result = await callTool('app_preferences', {
          action: act,
          value,
          extra,
        });
        if (result?.structuredContent) {
          selectedSubject = editingSubject =
            act === 'subject-delete' ? '' : name;
          keywords =
            currentState.rules.subjects
              .find((item) => item.name === selectedSubject)
              ?.keywords.join(', ') || '';
          render();
        }
      } else if (act === 'start-focus') {
        const sub =
          document.getElementById('custom-subject')?.value?.trim() ||
          '自主学习';
        const dur = Number(
          document.getElementById('duration-select')?.value || selectedMinutes,
        );
        const phoneIso = Boolean(document.getElementById('chk-phone')?.checked);
        const paper = Boolean(document.getElementById('chk-paper')?.checked);
        delete drafts.paper;
        selectedSubject = sub;
        selectedMinutes = dur;
        await callTool('start_focus', {
          subject: sub,
          ...(dur === 0 ? { open_ended: true } : { duration_minutes: dur }),
          phone_isolated: phoneIso,
          paper_mode: paper,
        });
      } else if (act === 'finish-focus') {
        if (busy) return;
        el.disabled = true;
        el.textContent = '正在记录…';
        await callTool('finish_focus', { started_at: currentState.focus.startedAt });
      } else if (act === 'toggle-paper') {
        await callTool('toggle_paper_mode', {
          enabled: !currentState?.focus?.paperMode,
        });
      } else if (act === 'begin-early-exit') {
        unlockAnswers = ['', ''];
        unlockPledgeInput = '';
        await callTool('request_early_exit', {
          action: 'begin',
          purpose: 'early_exit',
        });
      } else if (act === 'cancel-unlock') {
        await callTool('request_early_exit', { action: 'cancel' });
      } else if (act === 'set-unlock-mode') {
        unlockMode = el.getAttribute('data-val') || 'quiz';
        render();
      } else if (act === 'pick-answer') {
        const idx = Number(el.getAttribute('data-qidx'));
        unlockAnswers[idx] = el.getAttribute('data-val') || '';
        render();
      } else if (act === 'verify-unlock') {
        const pledgeVal =
          document.getElementById('pledge-input')?.value || unlockPledgeInput;
        unlockPledgeInput = pledgeVal;
        await callTool('request_early_exit', {
          action: 'verify',
          mode: unlockMode,
          answers: unlockAnswers,
          pledge_text: pledgeVal,
        });
      } else if (act === 'reject-review') {
        const id = el.getAttribute('data-id');
        await callTool('review_pending_request', {
          review_id: id,
          decision: 'reject',
          maomao_note: '主动放弃摸鱼，乖乖回去复习！',
        });
      } else if (act === 'rule-add') {
        const kind = el.getAttribute('data-kind');
        const input = document.getElementById('rule-input');
        const val = input?.value?.trim();
        if (!val) {
          setFeedback('先在输入框里填上域名或 UP 主名哦～');
          return;
        }
        drafts.rule = '';
        await callTool('manage_rules', { action: kind, value: val });
        if (input) input.value = '';
      }
    });
  });

  for (const input of root.querySelectorAll('input, select')) {
    input.oninput = () => {
      if (input.id === 'custom-subject') selectedSubject = input.value;
      if (input.id === 'subject-words') keywords = input.value;
      if (input.id === 'duration-select') selectedMinutes = Number(input.value);
      if (input.id === 'chk-phone') drafts.phone = input.checked;
      if (input.id === 'chk-paper') drafts.paper = input.checked;
      if (input.id === 'exclude') drafts.exclude = input.value;
      if (input.id === 'rule-input') drafts.rule = input.value;
    };
  }
  const pledgeInput = document.getElementById('pledge-input');
  if (pledgeInput) {
    pledgeInput.addEventListener('input', (e) => {
      unlockPledgeInput = e.target.value;
    });
  }
}

let busy = false,
  page = 0,
  goal = 120;
try {
  goal = Number(localStorage.whaleGoal) || 120;
} catch {}
const net = document.querySelector('output');
const labels = [
  '学习总览',
  '专注计划',
  '学习数据',
  '待审队列',
  '监督与快照',
  '规则设置',
];
const nav = document.querySelector('nav');
labels.forEach((label, i) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = () => {
    page = i;
    confirmClear = false;
    render();
    window.scrollTo(0, 0);
  };
  nav.append(b);
});
function arrange(root, s) {
  const wrap = root.firstElementChild;
  Array.from(nav.children).forEach((b, i) =>
    b.classList.toggle('chosen', page === i),
  );
  nav.children[3].textContent = '待审队列  ' + s.pendingReviews.length;
  for (const card of wrap.querySelectorAll('section')) {
    const title = card.querySelector('h3')?.textContent || '';
    const pages = {
      三端: [0, 4],
      开启一轮: [0, 1],
      学习复盘: [1, 2],
      游戏与手机: [4],
      窗口快照: [4],
      灰区: [3],
      今日自律: [0, 2],
      快捷规则: [5],
    };
    for (const [word, visible] of Object.entries(pages))
      if (title.includes(word) && !visible.includes(page)) card.remove();
  }
  if (page !== 0 && page !== 2) return;
  const days = s.days,
    week = days.slice(-7),
    peak = Math.max(1, ...week.map((d) => d.seconds));
  const min = Math.floor(days.at(-1).seconds / 60),
    pct = Math.floor((min * 100) / goal);
  const block = document.createElement('div');
  block.className = 'charts';
  block.innerHTML =
    '<article><h3>今日目标 · ' +
    (s.today.completedSessions || 0) +
    ' 轮完成</h3><div class="circle" style="--p:' +
    Math.min(pct, 100) +
    '%"><b>' +
    pct +
    '%</b></div>' +
    min +
    ' 分钟 / <input id="target" type="number" min="1" max="1440" value="' +
    goal +
    '"> 分钟</article><article><h3>近七天 · ' +
    Math.floor(week.reduce((v, d) => v + d.seconds, 0) / 60) +
    ' 分钟</h3><div class="week">' +
    week
      .map(
        (d) =>
          '<div>' +
          Math.floor(d.seconds / 60) +
          '<i style="height:' +
          Math.max(2, (94 * d.seconds) / peak) +
          'px"></i>' +
          d.date.slice(5) +
          '</div>',
      )
      .join('') +
    '</div></article>';
  block.querySelector('input').onchange = (e) => {
    if (!e.target.value || !e.target.checkValidity()) return;
    goal = +e.target.value;
    try {
      localStorage.whaleGoal = goal;
    } catch {}
    render();
  };
  if (page === 2) {
    const sums = new Map(),
      hours = Array(24).fill(0);
    for (const d of days) {
      hours.forEach((v, i) => (hours[i] += d.hours[i] || 0));
      for (const row of d.sessions)
        sums.set(
          row.subject,
          (sums.get(row.subject) || 0) + (row.focusSeconds || 0),
        );
    }
    const tiles = (values, names, cols) =>
      '<div class="tiles" style="grid-template-columns:repeat(' +
      cols +
      ',1fr)">' +
      values
        .map(
          (v, i) =>
            '<span title="' +
            names[i] +
            ' · ' +
            Math.floor(v / 60) +
            ' 分钟" style="background:rgba(40,192,179,' +
            (0.09 + (0.6 * v) / Math.max(1, ...values)) +
            ')">' +
            names[i] +
            '</span>',
        )
        .join('') +
      '</div>';
    block.insertAdjacentHTML(
      'beforeend',
      '<article><h3>近 28 天 · 学习日历</h3>' +
        tiles(
          days.map((d) => d.seconds),
          days.map((d) => d.date.slice(5)),
          7,
        ) +
        '<h3>按小时累计 · 颜色越深时长越长</h3>' +
        tiles(
          hours,
          hours.map((_, i) => i),
          8,
        ) +
        '</article><article><h3>近 28 天 · 科目分布</h3><p>每日最多统计最近 10 条已归档记录</p>' +
        ([...sums]
          .sort((a, b) => b[1] - a[1])
          .map(
            ([k, v]) =>
              '<p>' +
              escapeHtml(k) +
              ' · ' +
              Math.floor(v / 60) +
              ' 分钟</p><progress max="' +
              Math.max(1, ...sums.values()) +
              '" value="' +
              v +
              '"></progress>',
          )
          .join('') || '还没有归档记录') +
        '</article>',
    );
  }
  wrap.querySelector('header').after(block);
}
let loading = false;
async function refresh() {
  if (loading || busy) return;
  loading = true;
  const start = revision;
  try {
    const state = await whale.request('app_poll_state', {});
    if (start !== revision) return;
    net.textContent = window.demo
      ? '示例数据 · 仅预览'
      : '● 守护在线 · Lv.' + state.report.level;
    if (!editing()) {
      currentState = state;
      render();
    }
  } catch (error) {
    net.textContent = '连接失败';
    document.getElementById('app').textContent =
      '请先启动大肥鱼，控制台会自动重连。 ' + error.message;
    currentState = null;
  } finally {
    loading = false;
  }
}
refresh();
setInterval(refresh, 5000);
setInterval(() => {
  const timer = document.getElementById('timer-digits');
  if (timer && currentState) timer.textContent = focusClock(currentState.focus);
}, 1000);
