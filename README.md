# 🐱 AI-call-you-to-study · Antigravity 紫蓝猫猫专注陪伴版

> 本仓库包含两个独立分支：
> - **`antigravity-maomao`**（当前分支）：Antigravity 专属双插件版（紫蓝猫猫桌宠 + 猫猫专注守护 v2）
> - **`deepseek-harness-whale`**：DeepSeek Harness / 独立 DeepSeek API 大肥鱼开箱版（适合发给未安装 Antigravity 的朋友使用）

---

## 核心特性（Antigravity 紫蓝猫猫版）

### 1. `maomao-focus-guard`（猫猫专注守护 v2）
- **专注模式与分级干预**：支持番茄钟倒计时、纸笔做题模式、游戏进程自动提醒与关闭、高摩擦防反悔解锁（3 分钟冷却 + 复习小题/承诺语）。
- **浏览器守护扩展（`extension/`）**：B 站源头净化、灰区视频/陌生网站首次准入待审队列、24 小时脱敏 NSFW 护盾（离线 64,336 条单向哈希库，绝不留存明文）。
- **全维度陪伴与视觉足迹**：后台网易云歌名识别、电脑切窗/网页/截题细粒度时间线、学习状态自动推断、无线手机 ADB 全天候 App 统计、以及基于 Electron `desktopCapturer` 的智能双触发轻量本地快照（每 2 分钟 + 切窗防抖，滚动保留 24h / 200 张，自动跳过护盾与密码/支付窗口）。

### 2. `maomao-desktop-pet`（哈基米桌面宠物）
- **Win11 彻底无白条**：基于 `electron@44` + `koffi` Win32 `WS_CAPTION` 剥离，透明置顶、鼠标点击穿透丝滑。
- **灵动陪伴型微反应**：切新歌、翻开学习文档、Snipaste 截题、深度沉浸满 20 分钟、手机亮屏时自动用动作与短气泡回应（90 秒防打扰冷却）。
- **零弹窗直连 Antigravity 对话 + 拦截页快捷审站**：双击桌面小猫猫即可直接聊天（带 30 分钟内最近 8 轮短期记忆、自动归档不弄乱对话列表），或在浏览器拦截页点击「🐾 呼叫桌面猫猫审理」免切窗口完成放行/驳回并自动跳回原网页。

---

## 快速安装

1. 将 `maomao-focus-guard/` 和 `maomao-desktop-pet/` 复制到 `~/.gemini/config/plugins/`；
2. 分别进入两个目录执行 `npm install`；
3. 在 Chrome / Edge 扩展管理页开启开发者模式，加载 `maomao-focus-guard/extension/`；
4. 在 Antigravity 插件管理中启用两个插件即可使用。
