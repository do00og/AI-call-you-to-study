# 🐋 AI Call You To Study — 大肥鱼专版（DeepSeek Harness v1.2.0）

本分支（`deepseek-harness-whale`）是 **AI Call You To Study** 面向 **DeepSeek Harness (DSH)** 与独立桌宠用户的专用版本，已与主分支 `antigravity-maomao` 的 **v1.2.0 核心专注守护引擎 1:1 同步**。

> **免 API Key 即可开箱使用！** 无需购买或填写 DeepSeek API Key，就能完整运行桌面大肥鱼、电脑+浏览器+手机三端专注守护、学习报告与 DSH Skill 联动；若额外填写 `DEEPSEEK_API_KEY`，还可解锁双击大肥鱼气泡直聊。

---

## ✨ v1.2.0 核心特性（与主分支完全对齐）

- **单进程写入者 + 异步原子持久化**：内存缓存 + 脏标记节流（常规 15 秒合批、关键事件立即异步串行落盘），彻底消除高频同步阻塞与多进程并发 `Lost Update`。
- **精确真实计时与跨午夜分桶**：基于真实时间差补偿跳 tick、防休眠暴增、前后台游戏分离（后台挂着 Steam 不误判）、非纸笔模式离座不虚增专注时长。
- **三档监督模式**：
  - `normal`（普通监督）：先温和提醒，再次命中前二次核对前台 PID 再干预；
  - `strict`（严格模式）：前台或后台游戏持续命中时，先提醒再干预；
  - `companion`（陪伴模式）：仅暖心提醒，绝不强杀进程。
- **隐私优先的单窗口安全快照**：默认关闭，支持暂停、按应用排除与防符号链接安全清空；彻底移除旧版裸端口，改用禁 `Origin` + `/ctrl/claim-snapshot` 一次性认领 + Electron 单窗口 IPC 通道，且仅守护进程落盘。
- **B 站源头净化 + 学习白噪音自动放行**：专注期自动隐藏 B 站推荐流与侧边栏，学习分区/白名单 UP 主直通；像《星际拓荒》篝火雨声这类标题含白噪音/环境音/学习 BGM 的伴音视频即使在游戏分区也会自动放行，同时拦截实况/解说/攻略钻空子。
- **学习成长报告与 24h 隐私护盾**：内置近 28 天学习成长等级、时长推荐与脱敏统计；手机端支持 USB / 无线 ADB 严格白名单守护。
- **独立端口零冲突**：大肥鱼专注守护默认 `127.0.0.1:17430`，桌宠默认 `127.0.0.1:17435`，可与猫猫版（`17420 / 17425`）同屏共存！

---

## 安装与平台支持

| 平台 | 可用范围 |
| --- | --- |
| Windows | 提供前台进程、空闲时间、游戏干预和可选单窗口快照。快照需要运行 Electron 桌宠。 |
| Linux | 提供基础计时、CLI 和浏览器联动。X11 活动采集依赖 xdotool、xprintidle 和 ps，通知依赖 notify-send。没有窗口快照，默认 Windows 游戏列表不适用于原生 Linux 进程。 |
| macOS | 提供基础计时、CLI 和浏览器联动。没有原生前台窗口、空闲检测或快照适配器。 |

缺少平台采集能力时，离开电脑的时间也可能计入专注。非 Windows 平台的桌宠显示效果取决于桌面环境。

前置要求：**Node.js >= 22.12.0**。Windows 建议使用 Node.js 24 LTS。

### Windows
直接双击仓库根目录的 **`install.cmd`**，或在终端运行：
```bash
node install.mjs
```

### macOS / Linux
```bash
node install.mjs
```

安装脚本会自动完成：
1. 检查 Node.js 版本，执行 npm ci，验证 Electron 运行文件、koffi 和 ws，再运行全套测试。安装前请退出旧进程。Electron 直连失败时默认重试 npmmirror，保留包内校验。
2. 从 [config.example.json](config.example.json) 生成本地 `config.json`（保留已有配置不覆盖）；
3. 自动注入当前项目真实路径并安装 DSH Skill 到 `~/.dsh/skills/whale-focus-companion/SKILL.md`；
4. 在扩展目录生成本机专用凭据，输出加载目录。首次安装或升级后请重启两个进程，在扩展管理页重新加载扩展。

### 本地访问和快照管理

守护端和桌宠端每次启动分别生成令牌，CLI 自动读取。浏览器扩展使用单独的凭据，仅可调用扩展相关接口。健康检查无需凭据。桌宠直聊和扩展审理合计每分钟最多 6 次请求。仅在可信用户目录安装，不要分享 runtime-data、config.json 或 extension/local-auth.js。重新打包请使用 Git 跟踪的源码。扩展使用默认端口 17430 和 17435。

快照默认关闭。清空时只删除受管目录下符合命名规则的普通文件。异常路径或符号链接仅移除索引并记录提示。权限或占用导致删除失败时保留记录，后台定期重试，也可只重试失败项。

```bash
npm run cli -- snapshots on
npm run cli -- snapshots pause
npm run cli -- snapshots exclude "WeChat.exe,chrome.exe"
npm run cli -- snapshots off
npm run cli -- snapshots clear --confirm
npm run cli -- snapshots retry
```

清空不会关闭后续采集。排除应用只影响图片，窗口标题等原有活动记录独立工作。

---

## 🎮 启动与日常使用

### 1. 启动大肥鱼桌宠 + 专注守护
```bash
npm start
```
（等价于 `node src/whale-pet-daemon.mjs --auto-window --with-guard`）

### 2. 加载浏览器扩展（Edge / Chrome）
打开 `edge://extensions` 或 `chrome://extensions` -> 开启右上角「开发者模式」-> 点击「加载解压缩的扩展」-> 选择本仓库的 `extension/` 目录即可。

### 3. CLI / DeepSeek Harness 控制命令

常用科目默认为空，可直接用任意任务名开始专注，无需先保存。只在用户要求时保存或修改常用科目。同名保存会更新关键词，省略关键词时保留原值。改名和移除不会重写正在进行的任务或历史记录。

```bash
npm run cli -- subjects list
npm run cli -- subjects save "阅读" "精读,泛读"
npm run cli -- subjects rename "阅读" "每日阅读"
npm run cli -- subjects delete "每日阅读"
```

```bash
# 查看实时专注状态与大肥鱼状态
npm run cli -- status

# 查看学习成长报告（近 28 天统计与建议）
npm run cli -- report

# 开启 50 分钟专注（纸笔刷题可加 --paper）
npm run cli -- start "自选科目" 50
npm run cli -- start "自选任务" 50 --paper

# 切换三档监督模式：normal / strict / companion
npm run cli -- mode normal

# 审理待放行网页 / B 站 / 手机请求
npm run cli -- pending
npm run cli -- approve <review_id> 30 --whitelist
npm run cli -- reject <review_id> "先完成本轮专注再看哦"

# 控制桌面大肥鱼说话、做动作、走动或换装
npm run cli -- say "加油呀，大肥鱼陪你一起冲！" determined
npm run cli -- look deepseek
```

### 4. （可选）开启双击大肥鱼 DeepSeek 直聊
编辑 `config.json` 中的 `deepseek.apiKey`（或设置环境变量 `DEEPSEEK_API_KEY`），重启 `npm start` 后双击屏幕底边的大肥鱼即可直接对话并自动触发工具调用。

---

## 🧪 自动化测试

本项目自带完整的单元测试与集成测试（覆盖核心计时、并发写入、快照隐私安全、白噪音规则、大肥鱼桌宠与守护闭环）：

```bash
npm test
```

## 浏览器专注控制台

更新后重启守护进程，在扩展管理页重新加载大肥鱼，点击工具栏图标打开控制台。打开时每 15 秒刷新一次。点击近七天的任意柱子查看当天时长与轮次，日期按电脑本地时间计算。每日目标默认 120 分钟，保存在当前浏览器扩展中，只用于显示进度。开启专注与放行审理仍在桌宠中操作。

## 大肥鱼桌面控制台

首次安装按上方项目说明安装依赖，确认 Electron 已安装。先启动大肥鱼，再双击 Whale-Console.bat 或运行 npm run console。控制台关闭后，守护仍继续运行。断开时每五秒重连。

点击学习总览的目标分钟数可修改目标。桌面目标与扩展各自保存。学习日历统计最近 28 天，悬停查看分钟数。科目分布按归档日计算，每日最多保留十轮。待审队列支持手动放行 25 分钟或拒绝。提前结束仍需通过原冷静期和验证。
