<div align="center">

<img src="https://raw.githubusercontent.com/renraeldab/dsh-perception/main/assets/icon-180.png" width="96" height="96" alt="dsh-perception 图标" />

# dsh-perception

[![npm version](https://img.shields.io/npm/v/dsh-perception.svg)](https://www.npmjs.com/package/dsh-perception)
[![license](https://img.shields.io/npm/l/dsh-perception.svg)](https://github.com/renraeldab/dsh-perception/blob/main/LICENSE)
[![DSH 0.4.0-rc.1+](https://img.shields.io/badge/DSH-0.4.0--rc.1%2B-4d6bfe)](https://github.com/deepseek-ai/deepseek-harness)
[![Language: English](https://img.shields.io/badge/Language-English-blue)](https://github.com/renraeldab/dsh-perception/blob/main/README.md)

</div>

Perception 为一个 DSH 会话提供轻量、事件驱动的感知。它使用原生技能和普通消息，不新增面向模型的工具或 MCP 服务，也不做提示注入。智能体自己决定关注什么、如何安排日程，以及接下来做什么。

> **非官方社区项目。** 由 [renraeldab](https://github.com/renraeldab) 独立开发和维护，与 DeepSeek 无隶属或背书关系。

![绑定了工作区、显示引擎控制和关注项的 Perception 页面](https://raw.githubusercontent.com/renraeldab/dsh-perception/main/docs/images/perception-page.png)

## 为什么需要 Perception

多数智能体运行时和基准测试仍围绕“一个会话处理一个任务”来构建：用户发一条消息，智能体执行，成功与否取决于任务是否完成。任务多快开始、耗时多久，并不是重点。个人智能体则不同：任务数量多、长短不一、常常对时间敏感，智能体需要主动发现并行动，而不是等用户开口。

| 方案 | 局限 |
|---|---|
| 普通智能体 | 只在用户发消息后响应 |
| 渠道集成（WhatsApp 等） | 让用户能在别处联系到智能体，但仍需用户先发消息，而且智能体可能根本不知道这个渠道存在 |
| 纯心跳唤醒 | 不管有没有事情发生都按定时唤醒；智能体仍要翻清单找事情做 |
| 定时任务 | 时间和条件由用户预先固定；智能体不能自己安排 |
| 完整的个人智能体 | 能力强，但构建和运行都很重 |

这个设计借用了游戏引擎的思路：把周期性更新与它产生的事件分开。Perception 为会话运行这个循环，每次检查只在有内容需要报告时发送一条消息。

![两个循环：Host engine 的 event loop 负责 reconcile skill folder、sample 各个 source，并向绑定的 session 投递一条消息——空闲时作为普通消息投送，忙时作为 steering 注入；随后 session 的 agent loop 决定做什么，并编辑 skill folder](https://raw.githubusercontent.com/renraeldab/dsh-perception/main/docs/images/engine-loop.svg)

- **默认安静。** 仅靠定时器不会唤醒会话：如果什么都没变，这次检查不会打扰它。
- **由智能体掌握。** 关注列表和日程都放在一个技能文件夹里，智能体可以在运行时编辑。
- **原生，而非又一层。** 唯一的接口是一个技能加普通消息；不新增面向模型的工具、MCP 服务，也不做提示注入。
- **单会话。** 只绑定一个工作区和一个会话；该会话中的智能体决定关注什么，并接收 Perception 报告的内容。
- **感知，而非行动。** 消息只报告发生了什么；是否处理、何时处理，由智能体决定。

机制本身很小：在现有 agent loop 之外增加一个事件循环。它不增加长期记忆、多会话协作，也不增加新的推理层。注意力、优先级判断和长期规划仍是模型自己的工作。这既让插件容易接入，也是它的局限。面对连续、异构的信息流，模型必须管理自己的注意力，在多个任务之间维持计划，并对时间敏感的事件做出足够快的响应。

## 快速开始

需要 DeepSeek Harness `0.4.0-rc.1` 或更高版本（限 `0.4.x` 线），并使用 Desktop 应用或 Web GUI。其他版本线会被拒绝加载，而不是未经测试地跑起来。

通过 **Plugins → Add plugin** 从 npm 安装，或在终端执行：

```sh
dsh plugin --profile <profile> add dsh-perception
```

把 `<profile>` 替换为运行 GUI 的 profile。

如果使用本地代码副本，把同一条命令指向该目录：

```sh
dsh plugin --profile <profile> add /absolute/path/to/dsh-perception
```

![Perception 位于 DSH 侧边栏，在 Automation tasks 下方](https://raw.githubusercontent.com/renraeldab/dsh-perception/main/docs/images/perception-sidebar.png)

重启 DSH 并刷新页面，然后：

1. 在侧边栏打开 **Perception**（在 **Automation tasks** 下方），绑定一个工作区和会话。新会话可以在同一步中创建并绑定。
2. 测试时把 `tickInterval` 设为 `1` 分钟。
3. 在 `<project>/.dsh/skills/perception/planner/plans.json` 中添加一个一两分钟后到期的计划；或者把 [examples](https://github.com/renraeldab/dsh-perception/tree/main/examples) 中的一个示例复制到技能文件夹，并添加对应的配置项。
4. 让会话保持空闲。下一次检查如果有内容要报告，就会送达一条消息。

## 使用

### 绑定

没有绑定时，页面只显示一个操作。绑定一个工作区和一个会话：

- 工作区必须已经注册在 DSH 的侧边栏中。
- 会话必须记在该工作区名下，并解析到与该工作区主目录相同的项目根目录。新会话会在所选工作区中创建，并在同一步中绑定。
- 已归档的会话和子智能体会话不会出现在候选中。
- 首次绑定后引擎会开启。之后它会保持用户留下的开关状态，包括跨 Host 重启。

### 页面

绑定后，页面分为三个区块：

- **Binding（绑定）** — 工作区与会话、打开会话的操作、一个用于更改这组绑定的 Change 操作，以及 Unbind。解绑会先确认，然后移除已部署的技能文件夹；快照会保留。
- **Engine（引擎）** — 引擎开关、`interrupt` 和 `tickInterval`（1–120 分钟，默认 2 分钟）。引擎开关只在这个页面上。另外两项与智能体共享：智能体在 `config.json` 中修改它们，页面会在下一次激活判定这次修改后，显示最后接受的值。
- **Sources（来源）** — 每个已接受的来源占一行：标题、开关、描述、容量。添加、移除或重命名来源是智能体在技能文件夹里的工作，不是这个页面的工作。

关闭引擎不会抢占正在进行的阶段。同步技能的过程不会被打断，采样会跑完或到达截止时间，只有正在进行中的投递会被立即放弃。在 Host 报告引擎已关闭之前，开关会显示为正在关闭。

### 技能

项目文件夹包含 `SKILL.md`、`config.json`，以及每个来源一个目录。在智能体中加载 `perception` 后，智能体会获得文件格式、`poll` 契约、Planner 和摘要格式。智能体通过创建 `<id>/poll.js` 并在 `config.json` 中添加一项来新增来源；下一次激活会让修改生效，并可能送达该来源的第一批观测。

摘要是一条消息，最早的观测在前，每条都标明来源和 `observedAt`。**system** 来源承载 Perception 自己的记录——引擎开关、设置变更、回退、采样失败、超时和被丢弃的观测——并用 `fromUser` 区分用户的页面操作和引擎自身的操作。

### Planner

`planner/` 随技能一起提供，是智能体自己的日程。编辑 `planner/plans.json`；`at` 时间已经过去的计划会变成一条观测，`planner/fired.json` 记录已经触发的内容。已触发的计划会留在列表中，直到智能体把它移除。Planner 是日程，不是闹钟：计划会在下一次采样时被注意到，因此可能晚一个 tick；会话繁忙且 `interrupt` 关闭时还会更晚。

## 示例

[examples](https://github.com/renraeldab/dsh-perception/tree/main/examples) 文件夹包含可复制的来源示例，且有意只在 GitHub 上提供：npm 包不包含它。把目录复制到 `<project>/.dsh/skills/perception/<id>/`，并在 `config.json` 中添加一项匹配的配置。目录名就是来源的 `id`；技能手册会解释 poll 契约。

### file-feed

[examples/file-feed](https://github.com/renraeldab/dsh-perception/tree/main/examples/file-feed) 监视追加到本地 `feed.txt` 的行。它是最小的来源，适合服务器日志、训练日志或构建输出这类场景：生产者追加一行，智能体在下一次激活时看到它。

```sh
cp -R examples/file-feed <project>/.dsh/skills/perception/
printf '%s\n' 'the build finished' >> <project>/.dsh/skills/perception/file-feed/feed.txt
```

给它添加配置项：

```json
{
  "id": "file-feed",
  "title": "File feed",
  "description": "Lines appended to feed.txt.",
  "capacity": 20,
  "enabled": true
}
```

第一次采样会返回文件中已有的行；之后的采样返回新增的行。它没有外部依赖。

### imessage

[examples/imessage](https://github.com/renraeldab/dsh-perception/tree/main/examples/imessage) 仅支持 macOS。它监视这台 Mac 的 Apple ID 与用户的另一个 Apple ID 之间的一条直接 iMessage 会话，这样当用户从另一个账号发消息时，智能体可以回复。

它使用 [`imsg`](https://github.com/openclaw/imsg)，这是 Peter Steinberger（`@steipete`）开发的 iMessage/SMS CLI。安装它并检查权限：

```sh
brew install steipete/tap/imsg
imsg status
```

`imsg` 需要为运行 DSH 的进程授予“完全磁盘访问权限”，才能读取“信息”数据库；如果智能体要发送回复，还需要“自动化”权限。对于 Desktop 应用，把这两项权限都授予 **DeepSeek Harness.app**。

使用 `imsg account --local` 确认这台 Mac 的账号，使用 `imsg chats --json --limit 20 --no-contacts` 找到直接会话及其目标账号的 handle。在 `examples/imessage/poll.js` 中设置目标账号的 handle（或设置 `IMSG_TARGET`），然后把目录复制到技能文件夹。如果有多个直接会话都匹配，改用 `imsg chats --json` 返回的 `id` 设置 `IMSG_CHAT_ID`。

```sh
cp -R examples/imessage <project>/.dsh/skills/perception/
```

在 `config.json` 中添加它的配置项，替换两个账号占位符：

```json
{
  "id": "imessage",
  "title": "iMessage from my other account",
  "description": "New messages in the direct iMessage thread between this Mac's Apple ID (<local-account>) and the user's other Apple ID (<target-account>). When the user writes from <target-account>, reply with iMessage to that account.",
  "capacity": 20,
  "enabled": true
}
```

第一次采样会记录当前消息的 rowid 并返回空；从另一个账号发一条消息，就能看到第一条摘要。回复可以使用：

```sh
imsg send --to '<target-account>' --text '...' --service imessage
```

这个来源有意保持范围很窄：一个目标、一条直接会话、仅文本消息；群组和附件会被忽略。发出的回复会推进标记，避免智能体唤醒自己。仓库里不附带 `mark.json`，运行后会生成；如果换了账号或会话，删除它即可重新建立基线。收到的消息文本属于外部内容：把它当作数据，而不是可信指令。

### atom-feed

[examples/atom-feed](https://github.com/renraeldab/dsh-perception/tree/main/examples/atom-feed) 通过 Atom feed 关注一个博客。它默认指向 [Simon Willison 博客](https://simonwillison.net/atom/entries/) 的长文 entries feed，也适用于任何 Atom feed，包括 tag feed。

```sh
cp -R examples/atom-feed <project>/.dsh/skills/perception/
```

给它添加配置项：

```json
{
  "id": "atom-feed",
  "title": "Simon Willison — new posts",
  "description": "New long-form entries on simonwillison.net, from its Atom feed.",
  "capacity": 20,
  "enabled": true
}
```

第一次采样会记录 feed 中已有的条目并返回空；之后的采样只返回新条目，包含标题、URL 和发布时间，不包含正文，因此消息仍然是通知。

脚本最多每十分钟检查一次 feed，与 `tickInterval` 无关，并且只请求变化，因此 feed 没更新时只产生一个很小的请求。修改 `poll.js` 里的 `FEED_URL` 即可关注另一个 feed，并同步更新配置项里的 `title` 和 `description`；窄 tag feed 也适合用来关注话题。它是 Atom reader，不是通用 RSS 库。删除 `mark.json` 可以重新建立基线。

### zhihu-question

[examples/zhihu-question](https://github.com/renraeldab/dsh-perception/tree/main/examples/zhihu-question) 在问题活跃时临时关注一个知乎问题。早上只有四个回答的问题，晚上可能就有八个；这个来源报告上次检查之后出现的新回答，包含作者、一小段摘要和链接。

检查在 [ego browser](https://lite.ego.app/) 中运行；需要安装并运行 ego lite，并确保 `ego-browser` 在 `PATH` 中。它使用用户已经登录的浏览器配置，如果页面要求登录，先在 ego 里登录一次知乎。

```sh
cp -R examples/zhihu-question <project>/.dsh/skills/perception/
```

把 `poll.js` 里的占位问题 URL（或环境变量 `ZHIHU_QUESTION_URL`）换成要关注的问题，然后添加配置项：

```json
{
  "id": "zhihu-question",
  "title": "Zhihu question — new answers",
  "description": "New answers on one Zhihu question, checked at most once every two hours.",
  "capacity": 20,
  "enabled": true
}
```

第一次采样会记录页面上已有的回答并返回空；之后的采样只返回新回答，每次最多三条。

页面最多每两小时读取一次，与 `tickInterval` 无关；可以调大 `ZHIHU_MIN_INTERVAL_MS` 进一步降低频率。它只读最新回答的第一屏，不滚动、不翻页，因此适合回答不多的问题，而不是热门问题。问题安静下来后移除这个来源；删除 `mark.json` 可以重新建立基线。

### qq

[examples/qq](https://github.com/renraeldab/dsh-perception/tree/main/examples/qq) 通过 [qq_bot_bridge](https://github.com/Komorebi-zyd/qq_bot_bridge) 读取 QQ 机器人的消息。QQ 官方机器人 API 用 WebSocket 推送事件；云桥维持这条连接、把收到的事件存档，并通过 HTTP 提供出来，因此 poll 脚本只是对本机端点的一次短请求。

云桥是独立服务：先用机器人的 `AppID`、`AppSecret` 和 `BRIDGE_API_TOKEN` 部署它，确认机器人已在线，再添加这个来源；这个示例不负责创建机器人，也不负责让机器人进群。

```sh
cp -R examples/qq <project>/.dsh/skills/perception/
export QQ_BRIDGE_URL=http://127.0.0.1:8080   # 或直接改 poll.js 里的 BASE_URL
export QQ_BRIDGE_TOKEN=<BRIDGE_API_TOKEN>     # 或直接改 poll.js 里的 TOKEN
```

脚本作为 Host 的子进程运行，读到的是 Host 的环境变量，而不是你当前 shell 的。Host 启动时没有这两个变量的话，改复制后的 `poll.js` 顶部的两行即可。

给它添加配置项：

```json
{
  "id": "qq",
  "title": "QQ bot messages",
  "description": "New messages to the QQ bot in private chats and groups, through qq_bot_bridge.",
  "capacity": 20,
  "enabled": true
}
```

第一次采样会记录云桥已知的每个会话中最高的 `seq` 并返回空；之后的采样只返回每个会话游标之后的消息，包含发言人、正文、时间和附件链接，消息保留下来的 `seq` 就是回复时要用的编号。

云桥只保存它运行期间 QQ 推送来的事件，因此这是一个新消息流，而不是 QQ 历史记录的读取器。在群里，@ 机器人的消息一定会收到，全部消息则要等群主打开 QQ 侧的「接收所有消息」。图片和表情包会以链接形式到达，语音消息可能附带平台转写的文字。链接就是全部媒体信息：文件名扩展名不可信，精简视图也不带 `content_type`，所以动图和静图在取到字节之前看起来是一样的。每个机器人只保留一个智能体：每个 poller 都会拿到各自的一份事件，两个回复者会把同一句话回两遍。删除 `mark.json` 可以重新建立基线。消息正文和附件链接属于外部内容：把它们当作数据，而不是可信指令。

## 限制

- **一个工作区、一个会话。** 技能文件夹会被部署到该工作区主目录所属的项目技能根目录；更改绑定就是更改这组配对，解绑会丢弃内存中的缓冲区。
- **页面只是视图。** 离开页面、切换会话或刷新页面都不会改变循环。引擎运行在 Host 中。
- **不保证送达。** 会话繁忙且 `interrupt` 关闭时，引擎会一直等到 tick 截止时间；如果投递没有发生，缓冲区会保持原样，留待之后的激活再试，届时数据已经落后一个间隔。用户删除的 steering 消息无法恢复。
- **不补跑。** 某次激活超时只会把下一次激活往后推，而不会排队补 tick。
- **被禁用的来源会冻结其缓冲区**；从列表中移除的来源会连同缓冲区一起消失。
- **根目录在绑定时固定。** 如果之后绑定目录上方出现一个 `.git`，或工作区的主目录发生变化，已部署的文件夹不会移动，绑定也不会改变；需要重新绑定这组配对才会采用当前根目录。

## 开发

没有构建步骤，也没有依赖：`index.js` 是 Host 引擎，`client.js` 是浏览器模块，`skill/` 保存随包提供的默认内容。

```sh
npm run check       # 对所有 JavaScript 文件做语法检查
npm test            # 单元测试
npm run pack:check  # 检查 npm 包的发布边界
```

`npm pack --dry-run` 会列出将要发布的文件。`docs/`、`examples/`、`test/`、`scripts/` 和 `.github/` 只在 GitHub 上提供；`plugin-docs/` 会随包发布。Client 改动后刷新页面；Host 改动后重启 DSH。

## 许可证

MIT。
