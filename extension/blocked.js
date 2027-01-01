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
  reasonEl.textContent = '护盾已阻止访问。拦截页不会显示原网址或标题。';
  if (params.get('test') === '1') {
    headingEl.textContent = '🐋 大肥鱼护盾自测通过';
    reasonEl.textContent = params.get('local') === '1' ? '本地护盾成功拦截了测试地址。桌面守护未连接。' : '桌面守护和浏览器扩展已成功拦截测试地址。';
  }
  tipEl.textContent = '压力大的时候随时双击桌面大肥鱼聊聊天，你不是一个人在扛哦。';
} else if (mode === 'pending') {
  iconEl.textContent = '⚖️🐋';
  headingEl.textContent = '这个页面已送进大肥鱼待审队列';
  reasonEl.textContent = reason || '大肥鱼不确定这个内容和当前状态的关系。你可以直接点击下方按钮呼叫桌面大肥鱼当场审理，也可以在 DeepSeek Harness 里说明理由！';
  metaEl.hidden = false;
  metaEl.textContent = `待审编号：${reviewId || '待同步'}\n页面标题：${title || '未命名页面'}`;
  askBox.hidden = false;

  const waitingMessage = '可在大肥鱼控制台的「待审队列」或 DSH 中处理，批准后自动返回。';
  const offlineMessage = '守护连接中断，正在重连…';
  let finished = false;
  async function checkReview() {
    if (!reviewId || !/^https?:/.test(returnUrl)) return;
    try {
      const res = await fetch('http://127.0.0.1:17430/ext/review-status?id=' + encodeURIComponent(reviewId), {
        headers: { Authorization: 'Bearer ' + globalThis.whaleKey },
        signal: AbortSignal.timeout(4000), cache: 'no-store'
      });
      if (res.status === 403 || res.status === 404) {
        askStatusEl.textContent = '请更新并重启大肥鱼，重新加载浏览器扩展。';
        return;
      }
      if (!res.ok) throw Error('offline');
      const { status } = await res.json();
      if (status === 'approved' || status === 'closed') {
        finished = true;
        askPetBtn.disabled = true;
        askReasonInput.disabled = true;
        if (status === 'approved') {
          askStatusEl.textContent = '大肥鱼已批准放行，正在返回原页面…';
          setTimeout(() => location.replace(returnUrl), 600);
        } else {
          askStatusEl.textContent = '本次申请已被拒绝或过期，未放行。';
          retryBtn.textContent = '重新申请';
        }
        return;
      }
      if (askStatusEl.textContent === offlineMessage) askStatusEl.textContent = waitingMessage;
    } catch {
      askStatusEl.textContent = offlineMessage;
    }
    setTimeout(checkReview, 2000);
  }
  askStatusEl.textContent = waitingMessage;
  checkReview();

  const submitToDesktopPet = async () => {
    if (finished || askPetBtn.disabled) return;
    askPetBtn.disabled = true;
    askPetBtn.textContent = '呼叫中…';
    askStatusEl.textContent = '正在呼叫桌面大肥鱼审理，请留意屏幕底边气泡～';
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
      if (finished) return;
      if (data && data.ok) {
        askStatusEl.textContent = '🐋 已发给桌面大肥鱼啦！看屏幕底边气泡回复；批准后这里会自动帮你跳回原页面~';
      } else {
        askStatusEl.textContent = `桌面大肥鱼暂时没连上 DeepSeek（${data?.error || '未配置 Key'}），请在 config.json 填写 DeepSeek API Key 或在 DeepSeek Harness 中审理～`;
        askPetBtn.disabled = false;
        askPetBtn.textContent = '🐋 呼叫大肥鱼审理';
      }
    } catch {
      if (finished) return;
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
      location.replace(returnUrl);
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
