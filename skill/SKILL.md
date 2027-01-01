---
name: whale-focus-companion
description: 控制大肥鱼（DeepSeek Chan）桌面宠物与专注守护伴侣（v1.2.0）。支持倒计时、开始和手动结束自由专注、切换三档监督模式、查看学习报告与实时状态、审理待放行网站/B站/手机请求、让桌面大肥鱼冒气泡说话、做动作或切换配色（harness / deepseek）。当用户说“开始专注”、“不定时专注”、“结束这轮自由专注”、“看住我”、“审一下这个网站”、“查今天学习报告”、“切换监督模式”、“让大肥鱼说句话”、“切换大肥鱼配色”时使用。
---

# 大肥鱼专注守护与桌面宠物（DeepSeek Harness 专版 v1.2.0）

- 项目根目录：`{{WHALE_ROOT}}`（运行 `node install.mjs` 安装到 `~/.dsh/skills/whale-focus-companion/SKILL.md` 时会自动填入本机实际路径）
- 快照默认关闭，用户要求重试删除失败项时运行 `node "{{WHALE_ROOT}}/src/whale-cli.mjs" snapshots retry`。CLI 自动读取本机凭据，无需用户提供令牌。
- 默认端口：专注守护 `127.0.0.1:17430`，大肥鱼桌宠 `127.0.0.1:17435`（与猫猫版 `17420 / 17425` 完全隔离）
- 零 DeepSeek API Key 也可完整运行专注守护、桌宠联动与本 Skill 全部命令。

## 常用控制命令

当用户明确要求「一键启动大肥鱼」或「打开大肥鱼和控制台」时，运行一次以下命令。它会打开守护、桌宠和控制台，不会开始专注。只读查询不要启动任何服务。

```bash
node "{{WHALE_ROOT}}/src/whale-launch.mjs"
```

使用内置 CLI `src/whale-cli.mjs` 即可一键联动：

- **查看专注与大肥鱼实时状态**。默认使用精简查询，避免返回浏览记录和窗口标题。桌宠服务在线与桌宠窗口已连接是两项独立状态。未授权时请提示用户确认守护服务和本技能来自同一安装目录，未知状态不要当作关闭。
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" status --brief
  ```
- **查看学习成长与专注报告（近 28 天统计与建议）**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" report
  ```
常用科目默认为空，可直接用任意任务名开始专注，无需先保存。只在用户要求时保存或修改常用科目。同名保存会更新关键词，省略关键词时保留原值。改名和移除不会重写正在进行的任务或历史记录。

```bash
node "{{WHALE_ROOT}}/src/whale-cli.mjs" subjects list
node "{{WHALE_ROOT}}/src/whale-cli.mjs" subjects save "阅读" "精读,泛读"
node "{{WHALE_ROOT}}/src/whale-cli.mjs" subjects rename "阅读" "每日阅读"
node "{{WHALE_ROOT}}/src/whale-cli.mjs" subjects delete "每日阅读"
```

- **开启一轮专注模式（默认 50 分钟，纸笔刷题可加 `--paper`）**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" start "科目名称" 50
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" start "自选任务" 50 --paper
  ```
- **自由专注**。用户明确说“不定时”“正计时”“手动结束”或“自由专注”时，用 `--free` 代替分钟数，可加 `--paper`。已有专注时不要覆盖。
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" start "阅读" --free
  ```
- **结束自由专注**。仅当用户明确要求结束当前这轮时执行。正常完成并按返回的有效时长汇报。倒计时仍须在控制台申请提前结束。
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" finish
  ```
- **开关纸笔模式（暂停电脑空闲误报）**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" paper on
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" paper off
  ```
- **切换三档监督模式（`normal` 普通 / `strict` 严格 / `companion` 陪伴不强杀）**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" mode normal
  ```
- **查看待审灰区网站 / B 站 / 手机 App 请求**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" pending
  ```
- **批准或驳回待审请求（加 `--whitelist` 可同时加入长期学习白名单）**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" approve <review_id> 30
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" approve <review_id> 30 --whitelist
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" reject <review_id> "先完成本轮专注再看哦"
  ```
- **管理黑白名单与规则**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" rules add_whitelist_domain docs.python.org
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" rules add_whitelist_uploader "教学UP主名"
  ```
- **让桌面大肥鱼冒气泡说话、做动作、走动或换装**：
  ```bash
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" say "加油呀，大肥鱼陪你一起冲！" determined
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" act dance happy
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" move center --run
  node "{{WHALE_ROOT}}/src/whale-cli.mjs" look deepseek
  ```
