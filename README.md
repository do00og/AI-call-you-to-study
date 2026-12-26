# 🐋 大肥鱼专注守护伴侣（DeepSeek Harness 版）

把 **大肥鱼（DeepSeek Chan）透明置顶无白条桌面宠物** 与 **全维度学习专注守护** 合二为一，既可以作为 **DeepSeek Harness** 的原生 Skill 使用，也可以直接填入一个 DeepSeek API Key 独立运行！

## 快速开始（发给朋友 3 步上手）

1. **安装依赖**（需要 Node.js 18+）：
   ```bash
   npm install
   ```
2. **可选：配置 DeepSeek API Key（用于双击大肥鱼直接聊天 + 审站）**：
   - 复制 `config.example.json` 为 `config.json`，填入你的 `deepseek.apiKey`（官网几块钱能聊很久）。
   - 如果使用 DeepSeek Harness 客户端，也可以把 `skill/SKILL.md` 复制到 `~/.dsh/skills/whale-focus-companion/SKILL.md`。
3. **一键启动**：
   - 双击 **`启动大肥鱼.bat`**（或运行 `npm start`）；
   - 如需网页/B站净化拦截，在 Chrome/Edge 扩展页开启开发者模式，加载本目录下的 `extension/` 文件夹即可。

## 特色能力
- **默认大肥鱼（`whale`）+ `DeepSeek Harness` 配色**：支持切换 `deepseek` 蓝鲸配色与多套服装，Win11 透明置顶彻底无白条；
- **双击大肥鱼直接聊**：内置 DeepSeek Function Calling Harness，大肥鱼能直接调工具帮你开专注、查状态、审网站；
- **全维度陪伴与安全护盾**：后台歌名识别、专注足迹统计、游戏拦截、无线手机 ADB 联动与 24h 脱敏护盾。
