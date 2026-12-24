# 供应商清单

2026-12-24。“通过”只指真实模型双向跑通了 `anest trial`。

| 供应商 | 接入方式 | 账号 | 状态 |
|---|---|---|---|
| Anthropic | Claude Code | 有（Max） | 待真实测试，目前只有模拟测试 |
| OpenAI | Codex | 有（另一台电脑） | **通过**，与 DeepSeek 双向，Windows |
| DeepSeek | OpenCode 免费模型 `deepseek-v4.1-flash-free` | 不需要 | **通过**，与 Codex、混元双向，Windows |
| 腾讯混元 | OpenCode 免费模型 `hy4-flash-free` | 不需要 | **通过**，与 DeepSeek 双向，Windows |
| OpenCode 的其他免费模型 | OpenCode | 不需要 | 待真实测试，只用示例数据 |
| Google、xAI、Mistral、Moonshot、智谱、MiniMax 等 | OpenCode | 缺 | 有账号后可测 |
| Azure、Amazon Bedrock、Google Vertex | OpenCode | 缺 | 有账号后可测 |
| 本地模型（Ollama、LM Studio 等） | OpenCode | 不需要 | 需要在电脑上安装，未测 |
| 阿里云 | 无 | 按要求禁用 | 不测 |

测试项目建在系统临时目录里，所以还不能证明 Codex 的沙箱在普通项目目录里也能写入共享记忆，这一点正在另外验证。
