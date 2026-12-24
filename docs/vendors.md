# 供应商清单

2026-12-24。“通过”只指真实模型双向跑通了 `anest trial`。

| 供应商 | 接入方式 | 账号 | 状态 |
|---|---|---|---|
| Anthropic | Claude Code | 有（Max） | 待真实测试，目前只有模拟测试 |
| OpenAI | Codex | 有（另一台电脑） | **通过**，与 DeepSeek 双向，Windows |
| DeepSeek | OpenCode 免费模型 `deepseek-v4.1-flash-free` | 不需要 | **通过**，与 Codex、混元双向，Windows |
| 腾讯混元 | OpenCode 免费模型 `hy4-flash-free` | 不需要 | **通过**，与 DeepSeek 双向，Windows |
| OpenCode 免费模型 big-pickle、mimo-v2.6、muse-ember-1.1、nemotron-3.5-lightning、nemotron-3.5-super-vl | OpenCode | 不需要 | **通过**，与 DeepSeek 双向，Windows |
| flint-v1.1 | OpenCode 免费模型 | 不需要 | 未通过：只能接手，不能开头。两次都没有按要求留下交接 |
| iceman、subq-savant-1.4 | OpenCode 免费模型 | 不需要 | 未能测试：对方服务过载或报错 |
| Google、xAI、Mistral、Moonshot、智谱、MiniMax 等 | OpenCode | 缺 | 有账号后可测 |
| Azure、Amazon Bedrock、Google Vertex | OpenCode | 缺 | 有账号后可测 |
| 本地模型（Ollama、LM Studio 等） | OpenCode | 不需要 | 需要在电脑上安装，未测 |
| 阿里云 | 无 | 按要求禁用 | 不测 |

每个模型每方向只测了 1 次。Codex 的沙箱也能写入临时目录以外的共享记忆，额度用完后的续跑也能用。
