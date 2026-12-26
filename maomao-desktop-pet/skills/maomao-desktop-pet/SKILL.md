---
name: maomao-desktop-pet
description: 控制屏幕底边的哈基米猫猫桌面宠物（基于 Coopanion 桌宠引擎）：启动/关闭桌宠窗口、让桌宠冒气泡说话、做表情动作、走到屏幕指定位置、切换配色外观、设置头顶状态气泡，并查看与猫猫专注守护的自动联动状态。
---

# 猫猫桌面宠物（Maomao Desktop Pet）

Antigravity 主猫猫是桌面哈基米猫娘的唯一大脑（无需额外 API Key）。

## 常用工具

1. **`pet_window_control`**：启动（`start`）、停止（`stop`）或查询（`status`）桌面透明置顶猫猫窗口。
2. **`pet_say`**：让桌宠冒气泡说话，可选附带 `action`（如 `happy`、`wave`、`wink`、`love`、`angry`、`determined`、`sleepy`、`jump`、`spin`、`dance`、`shy`、`thinking`、`surprised`）。
3. **`pet_act`**：只做一串动作或表情（不冒气泡），支持哈基米猫娘全部 37 个原生词表动作。
4. **`pet_move_to`**：让桌宠走到或跑到屏幕横向位置（`left`、`center`、`right`、`cursor` 或 `0`–`1` 比例，可选 `run: true`）。
5. **`pet_set_look`**：切换形象（`kitten` 哈基米猫娘 / `whale` 大肥鱼 / `coo`）、配色（哈基米支持 `original` 紫蓝原版、`gemini`、`deepseek`、`claude`、`chatgpt`）、缩放比例（`scale`）或透明度。
6. **`pet_set_status`**：在桌宠头顶显示或清除活动状态气泡（例如正在复习某科目、正在审理网页等）。
7. **`pet_get_events`**：读取用户在桌面上戳猫猫、摸头、拎起或通过桌宠打字框发来的最近互动事件。

## 联动规则

- 桌宠守护进程默认自动监听 `maomao-focus-guard`（`http://127.0.0.1:17420`）：开启专注、检测到游戏分心、24h 陌生站门禁拦到新待审、24h 护盾脱敏拦截（不泄露具体网址）或完成一轮番茄钟时，桌宠会自动做出对应动作并冒气泡提醒！
- 在与用户互动、夸夸、提醒或完成任务时，若桌宠在线，可自然顺手调用 `pet_say` / `pet_act` 让屏幕底边的猫猫同步演绎！
