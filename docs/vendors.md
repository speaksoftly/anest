# 供应商清单

2026-12-24。“通过”只指真实模型双向跑通了 `anest trial`。

| 供应商 | 接入方式 | 账号 | 状态 |
|---|---|---|---|
| Anthropic | Claude Code | 有（Max） | 单独使用已通过：2 个 Claude Code 在 Windows 上做完官网，6 块都一次通过检查。**与 Codex 双向接力通过**，Windows（范围见下） |
| OpenAI | Codex | 有（另一台电脑） | **通过**，与 DeepSeek 双向，Windows |
| DeepSeek | OpenCode 免费模型 `deepseek-v4.1-flash-free` | 不需要 | **通过**，与 Codex、混元双向，Windows |
| 腾讯混元 | OpenCode 免费模型 `hy4-flash-free` | 不需要 | **通过**，与 DeepSeek 双向，Windows |
| OpenCode 免费模型 big-pickle、mimo-v2.6、muse-ember-1.1、nemotron-3.5-lightning、nemotron-3.5-super-vl | OpenCode | 不需要 | **通过**，与 DeepSeek 双向，Windows |
| flint-v1.1 | OpenCode 免费模型 | 不需要 | 未通过：只能接手，不能开头。两次都没有按要求留下交接 |
| iceman、subq-savant-1.4 | OpenCode 免费模型 | 不需要 | 未能测试：对方服务过载或报错 |
| Google、xAI、Mistral、Moonshot、智谱、MiniMax 等 | OpenCode | 缺 | 接口已用假模型测过（见下），真实模型有账号后可测 |
| Azure、Amazon Bedrock、Google Vertex | OpenCode | 缺 | 有账号后可测 |
| 本地模型（Ollama、LM Studio 等） | OpenCode | 不需要 | 需要在电脑上安装，未测 |
| 阿里云 | 无 | 按要求禁用 | 不测 |

上表的“通过”指两个智能体能接上彼此的记忆。Claude 与 Codex 的双向接力只测了一个很小的示例任务，每个方向一次，都没有重跑：2026-12-27，Windows，Anest d56b341，Claude Code 2.1.358（`claude-sonnet-5-6`，强度 medium），Codex 0.180.0（`gpt-6.3-astra`，强度 medium）。Claude 交给 Codex 用了 49 秒、29,039 token；Codex 交给 Claude 用了 36 秒、28,574 token（两个智能体合计，不含缓存读取）。没有测过大任务，也没有测过一家额度用尽时由另一家接着做。

用 OpenCode 的真实模型从一句话一直走到做完，**两次里通过一次**：2026-12-27 在 Windows 上用 `deepseek-v4.1-flash-free` 做一个分账网页，都只有一块、一个智能体。第一次（Anest 781799c）自动检查 13/13，但成果双击打不开，因为用了 `type="module"` 的脚本。改了规划要求后，同一句话再做一次（9e80874）通过：规划 110 秒，其中第一轮没写出计划文件，自动重写后成功；制作 41 秒，115,246 token，双击打开能正常计算。

每个模型每方向只测了 1 次。Codex 的沙箱也能写入临时目录以外的共享记忆，额度用完后的续跑也能用。

## 接入方式的模拟测试

2026-12-24，Linux。用真实的 OpenCode 1.19.6 和本机的假模型服务跑 `anest trial`，双向接力都通过。假模型按各家的接口格式回话，由它发出运行命令的请求，再由 OpenCode 真的执行。

| OpenCode 里的接入包 | 对应的厂商或服务 | 接口格式 |
|---|---|---|
| openai-compatible | DeepSeek、Moonshot、智谱、MiniMax、Ollama、LM Studio 等兼容 OpenAI 的服务 | Chat Completions |
| openai、azure | OpenAI、Azure | Responses |
| anthropic | Anthropic | Messages |
| google | Google Gemini | generateContent |
| openrouter、groq、mistral、xai | 同名服务 | 各自的接入包，由同一个假服务回答 |

这只说明 Anest 经过这些接口能正常传递任务、记忆和文件，**不代表这些厂商的真实模型已经通过**：模型会不会按要求记录和交接，只有真实运行才知道。Cohere、Amazon Bedrock 和 Google Vertex 的接口还没有模拟过。
