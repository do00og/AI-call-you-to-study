---
name: whale-focus-companion
description: 控制大肥鱼（DeepSeek Chan）桌面宠物与专注守护伴侣：开启专注模式、查看学习足迹与实时状态、审理待放行网站/B站请求、让桌面大肥鱼冒气泡说话、做动作或切换配色（harness / deepseek）。当用户说“开始专注”、“看住我”、“审一下这个网站”、“让大肥鱼说句话”、“切换大肥鱼配色”时使用。
---

# 大肥鱼专注守护与桌面宠物（DeepSeek Harness 专版）

本项目默认安装于 `C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion`（大肥鱼专注守护监听 `127.0.0.1:17430`，大肥鱼桌宠监听 `127.0.0.1:17435`）。

## 常用控制命令

使用内置 CLI `src/whale-cli.mjs` 即可一键联动：

- **查看专注与大肥鱼实时状态**：
  ```bash
  node "C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion\src\whale-cli.mjs" status
  ```
- **开启一轮专注模式（如 50 分钟）**：
  ```bash
  node "C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion\src\whale-cli.mjs" start "科目名称" 50
  ```
- **查看待审灰区网站 / B 站请求**：
  ```bash
  node "C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion\src\whale-cli.mjs" pending
  ```
- **批准或驳回待审请求**：
  ```bash
  node "C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion\src\whale-cli.mjs" approve <review_id> 30
  node "C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion\src\whale-cli.mjs" reject <review_id>
  ```
- **让桌面大肥鱼冒气泡说话并做动作**：
  ```bash
  node "C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion\src\whale-cli.mjs" say "加油呀，大肥鱼陪你一起冲！" determined
  ```
- **切换大肥鱼配色（`harness` / `deepseek`）**：
  ```bash
  node "C:\Users\sjg\.gemini\antigravity\scratch\whale-focus-companion\src\whale-cli.mjs" look deepseek
  ```
