# 🐋 AI Call You To Study — 大肥鱼专版（DeepSeek Harness v1.2.0）

本分支（`deepseek-harness-whale`）是 **AI Call You To Study** 面向 **DeepSeek Harness (DSH)** 与独立桌宠用户的专用版本，已与主分支 `antigravity-maomao` 的 **v1.2.0 核心专注守护引擎 1:1 同步**。

> **免 API Key 即可开箱使用！** 无需购买或填写 DeepSeek API Key，就能完整运行桌面大肥鱼、电脑+浏览器+手机三端专注守护、学习报告与 DSH Skill 联动；若额外填写 `DEEPSEEK_API_KEY`，还可解锁双击大肥鱼气泡直聊。

---

## ✨ v1.2.0 核心特性（与主分支完全对齐）

- **单进程写入者 + 异步原子持久化**：内存缓存 + 脏标记节流（常规 15 秒合批、关键事件立即异步串行落盘），彻底消除高频同步阻塞与多进程并发 `Lost Update`。
- **精确真实计时与跨午夜分桶**：基于真实时间差补偿跳 tick、防休眠暴增、前后台游戏分离（后台挂着 Steam 不误判）、非纸笔模式离座不虚增专注时长。
- **三档监督模式**：
  - `normal`（普通监督）：先温和提醒，再次命中前二次核对前台 PID 再干预；
  - `strict`（严格模式）：命中游戏或黑名单立即干预；
  - `companion`（陪伴模式）：仅暖心提醒，绝不强杀进程。
- **隐私优先的单窗口安全快照**：默认关闭，支持暂停、按应用排除与防符号链接安全清空；彻底移除旧版裸端口，改用禁 `Origin` + `/ctrl/claim-snapshot` 一次性认领 + Electron 单窗口 IPC 通道，且仅守护进程落盘。
- **B 站源头净化 + 学习白噪音自动放行**：专注期自动隐藏 B 站推荐流与侧边栏，学习分区/白名单 UP 主直通；像《星际拓荒》篝火雨声这类标题含白噪音/环境音/学习 BGM 的伴音视频即使在游戏分区也会自动放行，同时拦截实况/解说/攻略钻空子。
- **学习成长报告与 24h 隐私护盾**：内置近 28 天学习成长等级、时长推荐与脱敏统计；手机端支持 USB / 无线 ADB 严格白名单守护。
- **独立端口零冲突**：大肥鱼专注守护默认 `127.0.0.1:17430`，桌宠默认 `127.0.0.1:17435`，可与猫猫版（`17420 / 17425`）同屏共存！

---

## 🚀 一键安装（Windows / macOS / Linux）

前置要求：**Node.js >= 20**。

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
1. 检查 Node.js 版本并安装 `npm` 依赖；
2. 从 [config.example.json](config.example.json) 生成本地 `config.json`（保留已有配置不覆盖）；
3. 自动注入当前项目真实路径并安装 DSH Skill 到 `~/.dsh/skills/whale-focus-companion/SKILL.md`；
4. 输出浏览器扩展加载目录。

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
```bash
# 查看实时专注状态与大肥鱼状态
npm run cli -- status

# 查看学习成长报告（近 28 天统计与建议）
npm run cli -- report

# 开启 50 分钟专注（纸笔刷题可加 --paper）
npm run cli -- start "机械制造基础" 50
npm run cli -- start "微机原理" 50 --paper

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
