const el = (id) => document.getElementById(id);
const goal = el('goal');
for (const n of [25, 50, 60, 90, 120, 180, 240, 300, 360, 480]) {
  goal.add(new Option(n + ' 分钟', n));
}
goal.value = localStorage.getItem('dailyGoal') || '120';
if (!goal.value) goal.value = '120';
let seconds = 0;
let selected;
function progress() {
  const target = Number(goal.value) * 60;
  const percent = Math.floor((seconds * 100) / target);
  el('ring').style.setProperty('--progress', Math.min(100, percent) + '%');
  el('percent').textContent = percent + '%';
  el('left').textContent =
    seconds >= target
      ? '今日目标已达成'
      : '还差 ' + Math.ceil((target - seconds) / 60) + ' 分钟';
}
goal.onchange = () => {
  progress();
  localStorage.setItem('dailyGoal', goal.value);
};
function render(data) {
  const { days, subject, paper, pending, purify, minutes, rest } = data;
  el('status').removeAttribute('data-warning');
  const label = value => value == null ? '未知' : value ? '已开启' : '已暂停';
  el('protection').textContent = '24 小时护盾' + label(data.shield) + ' · 陌生站点送审' + label(data.unknownGate);
  const today = days.at(-1);
  seconds = today.seconds;
  el('status').textContent = subject
    ? '专注中 · ' + subject + (paper ? ' · 纸笔模式' : '')
    : '守护在线 · 暂未专注';
  el('time').textContent = Math.floor(seconds / 60);
  el('rounds').textContent = ' · 完成 ' + today.rounds + ' 轮';
  progress();
  el('pending').textContent = '待审理 ' + pending + ' 条';
  el('purify').textContent = 'B 站净化 · ' + (!purify ? '关闭' : subject ? '开启' : '专注时开启');
  el('tip').textContent =
    '下轮建议专注 ' + minutes + ' 分钟，休息 ' + rest + ' 分钟。';
  el('total').textContent =
    '累计 ' +
    Math.floor(days.reduce((sum, d) => sum + d.seconds, 0) / 60) +
    ' 分钟';
  const peak = Math.max(1, ...days.map((d) => d.seconds));
  const bars = el('bars');
  const focused = bars.contains(document.activeElement)
    ? document.activeElement.dataset.date
    : null;
  bars.replaceChildren();
  if (!days.some((d) => d.date === selected)) selected = today.date;
  for (const day of days) {
    const button = document.createElement('button');
    const track = document.createElement('i');
    const bar = document.createElement('em');
    bar.style.height = Math.max(2, (78 * day.seconds) / peak) + 'px';
    if (!day.seconds) bar.style.opacity = '0.3';
    track.append(bar);
    button.append(
      track,
      day === today ? '今天' : day.date.slice(5).replace('-', '/'),
    );
    button.dataset.date = day.date;
    button.title =
      day.date +
      ' · ' +
      Math.floor(day.seconds / 60) +
      ' 分 ' +
      Math.floor(day.seconds % 60) +
      ' 秒 · 完成 ' +
      day.rounds +
      ' 轮';
    button.onclick = () => {
      selected = day.date;
      for (const child of bars.children)
        child.setAttribute('aria-pressed', String(child === button));
      el('detail').textContent = button.title;
    };
    button.setAttribute('aria-pressed', 'false');
    bars.append(button);
    if (selected === day.date) button.click();
    if (focused === day.date) button.focus();
  }
}
async function load() {
  if (el('refresh').disabled) return;
  el('refresh').disabled = true;
  try {
    const data = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (!data?.days?.length) throw new Error(String(data?.error));
    render(data);
    document.querySelector('main').hidden = false;
  } catch (error) {
    document.querySelector('main').hidden = true;
    el('status').setAttribute('data-warning', '');
    const {rules} = await chrome.storage.local.get('rules');
    el('protection').textContent = (rules?.nsfw24hShieldEnabled === false ? '护盾已暂停。' : '仅本地护盾生效。') + '陌生站点送审和专注联动需要桌面守护。';
    el('status').textContent =
      error.message === '404'
        ? '请更新并重启守护进程。'
        : error.message === '403'
          ? '配对失败，请确认扩展和桌面守护来自同一目录。'
          : '守护未连接，请双击「启动大肥鱼.bat」后刷新。';
  } finally {
    el('refresh').disabled = false;
  }
}
el('refresh').onclick = load;
el('shield-test').onclick = () => chrome.tabs.create({url: 'https://whale-shield-test.invalid/'});
load();
setInterval(load, 15000);
