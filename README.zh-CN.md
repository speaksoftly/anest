# Anest

![Orca 里的 Anest 面板（示例项目）](assets/panel.png)

一个人带领一群自己协作的智能体。公开测试版。

智能体没有固定岗位，也没有经理。大家共用一张**目标地图**：要做成什么、已经知道什么、还缺什么，以及怎样检查每一块真的做完了。智能体自己认领缺口，各自在独立的文件夹里工作，只有通过检查的成果才会合并。

目标地图也是**共享记忆**。不同厂商的智能体都能读写同一份事实、走不通的路、决定和交接记录，还能接手没做完的文件。换一家模型继续做，不用搬对话。一家的额度用完时，它的半成品会交给别家接着做。

[English](README.md) · [设计说明](docs/design.md) · [各家模型的实测结果](docs/vendors.md)

## 在 Orca 里使用

需要 Orca 1.4.276、Node 22.18 或更新版本，以及 Git。

```sh
orca plugin install speaksoftly/anest
orca plugin install /path/to/anest      # 或者从文件夹安装
```

1. 看清插件要求的权限，再批准。
2. 打开右侧的 Anest 面板，写下你想要的结果，填上要用的智能体，比如 `claude:2,codex+low` 或 `opencode/模型名:2`，按“开始规划”。第一个智能体也负责规划。
3. 智能体会写好计划和测试，活大时拆成几块。每个测试都会先试跑，一开始就能通过的测试会被拒绝。
4. 按“启动”。
5. 只有你能决定的事会显示在面板里，也会发通知。
6. 做完后按“打开成果”查看，或者写下要改什么，继续做。

在用过 Anest 的项目里，从 Orca 启动的每个智能体都会带上共享记忆工具。其他项目不受影响。

## 用命令行

```sh
/path/to/anest/bin/anest plan "给我的面包店做一个网页" claude claude:2
/path/to/anest/bin/anest ui        # 看进度，回答问题
/path/to/anest/bin/anest run all claude:2   # 依次做完所有目标；等你回答的先跳过，不耽误别的
/path/to/anest/bin/anest always "文案用中文"   # 所有项目、所有厂商的智能体都要遵守的事
/path/to/anest/bin/anest report <目标编号>   # 该知道的事：智能体替你做的决定、留下的问题、改了什么
```

其他能从标准输入接任务的命令行智能体也能加入。在 `.anest/agents.json` 里起个名字，例如 `{"mine": ["my-agent", "--some-option"]}`，然后像别的智能体一样写 `claude:1,mine:2`。用 `anest trial claude mine` 可以检查两者能不能真正共享记忆。

Windows 上请安装 Git for Windows，并改用 `bin\anest.cmd`。

## 什么时候值得用多个智能体

在同一个任务上，我们让一个智能体、一个经理带五个，以及目标地图上的五个智能体各做了六次，用的都是 Claude Code（Sonnet）。任务有十块，几块大活可以同时做。三种方式都全部做对。

| | 平均用时 | token |
|---|---|---|
| 一个智能体 | 273 秒 | 约 12 万 |
| 经理带五个 | 205 秒 | 约 36 万 |
| 目标地图，五个 | 182 秒 | 约 35 万 |

活大、又能同时做时，多个智能体更快，但 token 约为三倍。几十秒就能做完的小活，一个智能体更快也更省，所以规划时小目标只交给一个智能体。这只是一个任务的结果；[全部四次实验](bench/README.md)都公开，包括目标地图没有赢的那几次。

## 使用前要知道

- 由 Anest 启动的 Claude Code 不会连接你的邮箱、聊天等外部服务。
- 成果放在 `anest/<目标>/result` 分支。你自己的分支不会被改动。
- 智能体会自己运行命令，不会逐项问你。独立文件夹只是把文件分开，不是安全沙箱。只运行你信得过的目标。
- 它使用你自己安装并登录的 Claude Code、Codex 或 OpenCode，会消耗你自己的额度。可以用 `anest budget <目标> <tokens>` 设上限。Claude 和 Codex 的套餐默认给你留最后 10%，用 `anest keep codex 30` 可以改成留 30%。
- 共享记忆会拒绝常见格式的密钥，但认不出所有密钥。不要让智能体记录密码。
- 想限制一次运行，加 `--stop-at 50`（任一额度用到 50% 就全部停下，干到一半也停）、`--stop-at "5h=50,week=65"`（5 小时和每周额度分开设）或 `--minutes 60`。
- 用 Git 仓库在两台电脑之间同步时，仓库必须是私有的，因为共享记忆和半成品都会经过它。公开项目请另建一个私有仓库：`anest host git <地址>`。主机会运行加入的电脑交上来的成果和检查，所以只邀请你完全信任的电脑。
- 核心功能、真实智能体和 Orca 面板都在 Windows 上跑过。在 Mac 上只跑过自动测试，全部通过；还没有在 Mac 的 Orca 里用真实智能体跑过。
- 真实模型里，Claude 和 Codex，以及 Codex、DeepSeek、腾讯混元之间，都在小任务上测过互相接手；大任务还没测。详见 [docs/vendors.md](docs/vendors.md)。

## 许可

[MIT](LICENSE)。官网字体都使用 OFL 许可证：[Geist](website/geist-LICENSE.txt)、[得意黑](website/smiley-LICENSE.txt)、[Noto Sans SC](website/noto-LICENSE.txt)，后两种只保留了用到的字并改了名。Anest 是独立项目，不是 Orca 官方出品。
