const params = new URLSearchParams(location.search);
const mode = params.get('mode') || 'block';
const title = params.get('title') || '';
const reason = params.get('reason') || '';
const reviewId = params.get('id') || '';
const returnUrl = params.get('returnUrl') || '';

const iconEl = document.getElementById('cat-icon');
const headingEl = document.getElementById('heading');
const reasonEl = document.getElementById('reason');
const metaEl = document.getElementById('meta');
const tipEl = document.getElementById('tip');
const retryBtn = document.getElementById('btn-retry');
const backBtn = document.getElementById('btn-back');
const askBox = document.getElementById('ask-box');
const askReasonInput = document.getElementById('ask-reason');
const askPetBtn = document.getElementById('btn-ask-pet');
const askStatusEl = document.getElementById('ask-status');

if (mode === 'shield') {
  iconEl.textContent = '🛡️🐋';
  headingEl.textContent = '大肥鱼 24 小时护盾已经温柔挡下啦';
  reasonEl.textContent = '先别自责，也别继续点下去了～深呼吸十秒，喝一口水，离开这个页面。本次拦截已完全脱敏，不会记录任何网址或画面。';
  tipEl.textContent = '压力大的时候随时双击桌面大肥鱼聊聊天，你不是一个人在扛哦。';
} else if (mode === 'pending') {
  iconEl.textContent = '⚖️🐋';
  headingEl.textContent = '这个页面已送进大肥鱼待审队列';
  reasonEl.textContent = reason || '大肥鱼不确定这个内容和当前状态的关系。你可以直接点击下方按钮呼叫桌面大肥鱼当场审理，也可以在 DeepSeek Harness 里说明理由！';
  metaEl.hidden = false;
  metaEl.textContent = `待审编号：${reviewId || '待同步'}\n页面标题：${title || '未命名页面'}`;
  askBox.hidden = false;

  const pollForApproval = () => {
    if (!returnUrl || !/^https?:/.test(returnUrl)) return;
    let host = '';
    try { host = new URL(returnUrl).hostname.replace(/^www\./i, '').toLowerCase(); } catch {}
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started > 65_000) {
        clearInterval(timer);
        return;
      }
      try {
        const res = await fetch('http://127.0.0.1:17430/ext/passes', {headers:{Authorization:'Bearer ' + globalThis.whaleKey}});
        if (!res.ok) return;
        const data = await res.json();
        const passes = data?.passes || [];
        const approved = passes.some((p) => {
          const k = String(p.targetKey || '').toLowerCase();
          return k && (host.includes(k) || k.includes(host) || returnUrl.toLowerCase().includes(k));
        });
        if (approved) {
          clearInterval(timer);
          askStatusEl.textContent = '✨ 大肥鱼已批准放行！正在自动为你打开页面…';
          setTimeout(() => { location.href = returnUrl; }, 600);
        }
      } catch {}
    }, 2000);
  };

  const submitToDesktopPet = async () => {
    askPetBtn.disabled = true;
    askPetBtn.textContent = '呼叫中…';
    askStatusEl.textContent = '正在呼叫桌面大肥鱼通过 DeepSeek Harness 审理，请留意屏幕底边气泡～';
    try {
      const res = await fetch('http://127.0.0.1:17435/ext/review', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + globalThis.whaleKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'review',
          reviewId,
          title,
          url: returnUrl,
          reason: askReasonInput.value.trim()
        })
      });
      const data = await res.json();
      if (data && data.ok) {
        askStatusEl.textContent = '🐋 已发给桌面大肥鱼啦！看屏幕底边气泡回复；批准后这里会自动帮你跳回原页面~';
        pollForApproval();
      } else {
        askStatusEl.textContent = `桌面大肥鱼暂时没连上 DeepSeek（${data?.error || '未配置 Key'}），请在 config.json 填写 DeepSeek API Key 或在 DeepSeek Harness 中审理～`;
        askPetBtn.disabled = false;
        askPetBtn.textContent = '🐋 呼叫大肥鱼审理';
      }
    } catch {
      askStatusEl.textContent = '未检测到桌面大肥鱼运行（127.0.0.1:17435），请先双击「启动大肥鱼.bat」～';
      askPetBtn.disabled = false;
      askPetBtn.textContent = '🐋 呼叫大肥鱼审理';
    }
  };

  askPetBtn.addEventListener('click', submitToDesktopPet);
  askReasonInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitToDesktopPet();
  });

  if (returnUrl && /^https?:/.test(returnUrl)) {
    retryBtn.hidden = false;
    retryBtn.addEventListener('click', () => {
      location.href = returnUrl;
    });
  }
  tipEl.textContent = '如果其实只是顺手想摸鱼，点蓝色按钮关掉就好，大肥鱼会为你骄傲的！';
} else {
  iconEl.textContent = '🐾😾';
  headingEl.textContent = '抓到你啦！现在还在专注时间哦';
  reasonEl.textContent = reason || '当前处于学习/工作专注模式，娱乐与分心页面已被拦截。';
  if (title) {
    metaEl.hidden = false;
    metaEl.textContent = `被拦内容：${title}`;
  }
  tipEl.textContent = '坚持完成这一轮番茄钟，休息时间再痛痛快快放松吧～';
}

backBtn.addEventListener('click', () => {
  window.close();
  if (history.length > 1) history.back();
});
