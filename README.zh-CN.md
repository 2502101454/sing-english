# Sing English

[English](README.md) | **简体中文**

像唱歌一样练英语：选一段喜欢的播客或自己的文本，按段落模仿、录音，再用语音识别和文本比对找到值得重练的地方。

**Connection, not perfection.** 目标是更容易被听懂，不是追求完美口音。

这是一个个人开发、在本机运行的英语跟读练习网页。新建流程是「准备全文 → 核对修改 → Send → 审核 Tasks 和背景 → 创建章节 → 逐段录音、转写比对与重练」。所有应用界面文字使用 English，用户提供的标题、正文和标签保留原文。

## 两种输入模式

两种输入模式只在全文来源上不同：

| 模式 | 全文来源 |
| --- | --- |
| **Podcast PDF** | 上传 PDF，由本地工具按页序提取为可编辑全文；章节标题默认文件名，也可修改 |
| **Custom text** | 用户填写章节标题，粘贴自己的全文 |

两种模式共用「核对、编辑全文 → 明确点击 `Send` → 一次 LLM 请求完成 Tasks 整理与 `Recognition context` 生成 → 核对、编辑 Tasks 和背景 → `Create chapter →` 保存」。修改全文会使旧生成结果失效，需要重新 `Send`；精确恢复为上次成功发送的全文可以复用对应结果。创建只保存已审核的结果，不再重复生成。

共享 `Send` 流程已实现，测试与运行验收记录详见 [开发进度](docs/PROGRESS.md)。

一份材料是一个 **Chapter（章节）**，一个原稿段落或连续发言是一个 **Task**。两种模式均保留这些原有边界；一个 Task 可以包含多句话，不按句号切成许多小练习，也不需要先录完整章。

角色与时间显示在标签里，例如 **`Task 01 · 00:18 · Lindsay`**，不需要读出来，也不参与文本评分。原稿没有的信息会留空，不自行补造时间或角色。

自定义文本用**空行分段**；普通段内换行保留在同一个 Task。明确的新角色或时间标记也可以开始新 Task，例如：

```text
[00:18] Lindsay: Welcome back. Today we are talking about travel.
You can start with a short conversation.

[00:42] Michelle: That sounds good. What would you like to talk about?
```

上面的内容生成两个 Tasks，第一段的三句话仍在一起。没有分段或发言标记的文本会作为一个 Task。

`Custom text` 的段落正文、角色与时间由本地解析保留。点击 `Send` 后，LLM 读取这些段落，生成背景并返回完整、有序的 Task 引用；服务端核验引用后从原文组装 Tasks，不要求模型重新抄写全文，因此原有口语重复、拼写和标点不会因模型纠正而改变。顺序号用于区分段落，相同时间戳的不同发言仍分别保留。

## 基本功能

每个章节包含有序的 Tasks、自己的录音、比对结果、背景简介和练习记录。

| 功能 | 目前可以做什么 |
| --- | --- |
| 章节管理 | 创建、改名、编辑、删除章节；查看 Tasks 总数、已练数量、通过数量和最近练习时间 |
| 输入审核 | 两种模式均先编辑全文，点击 `Send` 后核对首尾与全部 Tasks、角色、时间和转录背景 |
| Task 编辑 | PDF 与 Custom text 的 `Edit chapter` 均显示完整 Task 列表，可逐项改正文、角色与时间，或添加、删除段落 |
| 长页跳转 | 章节详情与编辑页提供固定的 `Top` / `Bottom` 按钮，一键回到页面顶部或底部，保留当前编辑内容 |
| PDF 全文参考 | 在 `Edit chapter` 的 Tasks 上方查看创建时审核过的 PDF 全文；只读保留换行，不随 Task 修改而覆盖 |
| 逐段练习 | 用浏览器麦克风录一个完整 Task；停止后保存到本地，默认先回听、练习，准备好后手动发送转写 |
| 转写提交方式 | 每章的 `Auto-transcribe recordings` 默认关闭；详情页与练习页同步，开启后新保存的录音自动转写 |
| 连读练习 | 勾选多个 Tasks 一次读完；沿用同一提交设置，一次转写后分别更新所选段落，PDF 与自定义文本都支持 |
| 具体反馈 | 查看 Task 匹配率、未匹配词和额外识别词；按 `All`、`Not practiced`、`Needs practice`、`Passed` 筛选 |
| 继续与重练 | 使用 `Continue practice` 返回最近 Task，或用前后导航逐段练习，不强制通过后才能继续 |
| 录音回听 | 播放每个 Task 最新的录音；未发送时用 `Send for transcription`，已发送录音可重新转写 |
| 转录背景 | LLM 按材料长度与信息量生成话题、关键词；`Key terms` 只保留原稿出现的词或连续短语；统一显示为可编辑的 `Recognition context`，总计最多 300 words |
| 练习记录 | 在 `Practice log` 查看已完成比对的 Task 结果与当时的角色、时间标签 |
| 安装与迁移 | macOS 使用 Finch；本地导出镜像、数据库、录音和配置，用户自行传到新电脑 |

## 快速启动（Windows 11 x64 + Finch）

确认已开启硬件虚拟化，在项目目录双击 `setup-finch.cmd`。首次运行需要联网，安装 WSL 2 和 Finch 时可能弹出管理员授权窗口。如果 Windows 提示重启，重启后再次双击脚本。脚本会构建镜像、启动应用并打开 [Sing English](http://127.0.0.1:3000)。

新安装默认使用 `E:\DevTools`。如需换盘，请先查看 [Windows 安装说明](docs/WINDOWS.md)。要使用 AI 功能，请在本地 `.env` 中填写 `OPENAI_API_KEY`，然后停止并重新启动应用。请勿公开 `.env` 和 `data/`。

在项目目录打开 PowerShell，按需执行以下命令。

```powershell
.\setup-finch.cmd start  # 使用已有镜像启动
.\setup-finch.cmd stop   # 停止应用，保留录音和数据库
.\setup-finch.cmd setup  # 修改代码后重新构建并启动
.\setup-finch.cmd check  # 检查 Finch 和 Compose
.\setup-finch.cmd logs   # 查看应用日志
```

## 快速启动（macOS + Finch）

项目统一使用 Finch 安装、运行和迁移。在项目目录打开终端，先检查已有运行环境：

```sh
bash setup-finch.sh --check
```

然后准备并启动应用：

```sh
bash setup-finch.sh
bash sing-english-finch.sh start
```

在浏览器访问 **http://127.0.0.1:3000**。

`setup-finch.sh` 优先复用已安装的 Finch，**不会重新安装、升级或覆盖已检测到的 Finch**，也不修改现有运行时配置或 VM 共享目录。它按需启动已有 VM；VM 不存在时才初始化，然后构建或载入应用镜像、初始化数据库。已有 `.env`、数据库和录音会保留。

自定义安装路径可通过 `SING_ENGLISH_FINCH_COMMAND` 指定已有 Finch 可执行文件的绝对路径；检测到的客户端即使运行检查失败，也不会改走重装或升级。未安装 Finch 时，脚本可通过已有 Homebrew 安装官方 cask；没有 Homebrew 时提供官方安装指引。

项目目录和导出位置放在自己的用户主目录下，例如 `~/IdeaProjects/sing_english/`，以便 Finch VM 访问。如果之前在终端运行原生 `npm start` / `npm run dev`，切换前先在原终端按 Ctrl+C 停止，避免同时使用同一份资料。

日常启动、停止与查看状态：

```sh
bash sing-english-finch.sh start
bash sing-english-finch.sh stop
bash sing-english-finch.sh status
```

检查模式 `--check` 不安装或启动 VM。首次构建可能联网下载基础镜像与依赖，但应用和资料都留在本机。macOS Apple Silicon + Finch v1.19.0 已完成真实镜像构建、容器启动和资料一致性验证；详细操作见 [Finch 环境说明](docs/FINCH.md)。

## API Key 与模型配置

**没有 API Key 也能使用本地功能**：PDF 全文提取、输入或修改新章节草稿，以及已有章节的编辑、录音、回听、背景编辑和结果查看。两种模式的新建章节都需要先 `Send` 成功，不能离线直接创建。新建流程的 `Send`、手动或自动转写、背景重新生成需要在 `.env` 配置自己的 OpenAI API Key，并能连接服务：

```dotenv
OPENAI_API_KEY=your_api_key_here
```

已有 `.env` 直接沿用，Key 不需要重新填写。修改后用 Finch 的 `stop`、`start` 命令重启应用。打开 `Settings` 可查看 Key 是否已配置及实际生效的模型；这个页面只展示配置，修改仍需编辑 `.env`。

通过 `TRANSCRIBE_MODEL`、`CHAT_MODEL` 等变量调整模型。配置模板见 [.env.example](.env.example)，变量含义见 [配置参考](docs/SETUP.md#e-env_file-配置方法)。

## 一次完整练习怎么做

1. **准备想模仿的内容。** 在你常用的播放器里听一小段原版播客，准备对应的英文台词。当前应用负责台词、自己的录音和反馈，原版音频需要在外部播放。
2. **准备输入。** 点击 `＋ New chapter`。PDF 上传后只在本地提取全部页面，按页序保留换行，显示在大的可编辑文本框中；标题默认 PDF 文件名，也可以自行修改。先核对正文、角色与时间，修正 OCR 错字。`Custom text` 则直接填写标题与自己的文本。
3. **明确发送并审核。** 两种模式的全文确认后都点击单独的 `Send`，此时才把编辑后的文本交给 LLM，用一次请求完成 Tasks 整理与转录背景生成；自定义文本的 Tasks 由服务端按核验后的模型引用从本地原文组装。核对首尾与全部 Tasks、角色和时间；背景统一显示在 `Recognition context` 输入框，可点击 `Edit` 修改，总计最多 300 words。背景编辑须先 `Save context` 或 `Cancel`，再发送或创建。修改全文会使旧结果失效，需要重新 `Send`；精确撤销到成功发送的全文可以复用对应结果。确认后点击 `Create chapter →`。审核凭证 30 分钟有效，过期或服务重启后重新 `Send`；PDF 的来源凭证同时失效时需重新上传，自定义文本无需上传文件。
4. **查看背景并进入第一段。** 两种模式都保存已审核的 Tasks 和背景，不额外重复生成。章节页可查看、编辑或重新生成同一个 `Recognition context`。点击 `Start first task` 或某段的 `Practice this task →`；角色、时间和完整正文会显示在练习页。
5. **只录当前 Task。** 点击 `Start recording`，允许浏览器使用麦克风，读完这一段后点击 `Stop recording`。录音先保存到本机。默认关闭 `Auto-transcribe recordings`，此时可以反复录制与回听，尚未提交不算转写失败。
6. **准备好再发送。** 点击 `Play recording` 回听最新录音；满意后点击这条录音的 `Send for transcription`，完成转写与本地比对。开启本章的自动转写后，新保存的录音会直接进入这一步。已完成转写时可查看原始转写与词级差异，再重录或点击 `Next task →`。
7. **回顾进度，下次接着练。** 章节页显示已练、通过的 Tasks 数量和 `Practice log`。筛选 `Needs practice` 集中练难段，或通过 `Continue practice` 回到该浏览器记住的最近 Task。

想先熟悉输入操作，可以在 `Custom text` 点击 **`Use a sample text`**，核对全文后仍需 `Send`。未配置 Key 时，可以对已有章节录音和回听；配置后可手动发送保留的录音。只保存和回听不会产生新的转写与评分。

PDF 导入先在私有临时目录用 Poppler 检查页数并逐页渲染，再用 Tesseract 英语 OCR 提取文字，保留换行并按页码顺序拼成全文。上传阶段不调用 LLM；只有点击 `Send` 后，才调用一次 `CHAT_MODEL`，发送用户确认的全文，整理 Tasks 并生成转录背景。标题取文件名，不依赖模型猜测。程序以用户编辑后的文本为依据，核对角色、时间标记及正文覆盖规模；任何页面提取失败或生成结果明显遗漏时，不接受部分成功。主持人的推广、订阅提醒和告别等口播保留，只去掉未朗读的版面元素。Finch 镜像包含所需 PDF 工具，无需在 Mac 宿主机另装。临时 PDF 与页图处理后清理，不写入 `data/` 或数据库。单次处理最长 5 分钟，浏览器等待 330 秒；OCR 和覆盖检查仍需人工核对。

新建 PDF 章节会保存送给 LLM 前审核过的全文。之后点击 `Edit chapter`，可在 Tasks 上方的只读区域查看这份参考文本；改标题或 Tasks 不会覆盖它，查看也不请求模型。旧 PDF 章节如果没有留存这份文本，会显示已保存的章节全文，并明确提示原始提取文本未保存。保留的全文随 SQLite 一起本地导出和恢复，原 PDF 与页图仍不保存。

创建后的 PDF 与 Custom text 都使用相同的 Task 编辑器：点击 `Edit chapter`，逐项修改正文、角色和时间，也可添加或删除段落，再点击 `Save chapter`。保存现有章节无需重新 `Send`，不会把已编辑的 Tasks 再按全文重新分段。只改标题或保存未变的 Tasks 会保留练习资料；改变内容时沿用下方的练习重置规则。旧版 `legacy` 章节继续保留全文编辑与明确重建入口；PDF 全文参考区仅在 PDF 章节显示。

## 先练习，再决定转写

`Auto-transcribe recordings` 是每个章节自己的开关，在章节详情、单个 Task 和连读练习页同步显示并自动保存。新建章节和升级后的已有章节都默认关闭。

- **关闭：** 录音保存为待提交状态，可回听或重新录制；点击该条录音的 `Send for transcription` 才发送它并生成比对结果。
- **开启：** 此后新保存的录音自动发送转写。开启本身不会补发之前已保存、待提交的录音；已开始的转写继续完成。
- 设置和待提交录音保存在本地数据库及录音目录，重启后保留，并随现有本地导出一起迁移。每个 Task／每章连读仍只保留最新一条录音，新录音会替换同类旧音频，并非保存历次练习音频。

这个开关只控制录音提交，不影响新建章节的 `Send`、背景生成或 `Regenerate`。减少尚未准备好录音的转写请求即可减少云端音频处理；实际费用取决于所配置的服务与发送量。评分仍由转写文本与原稿在本地进行确定性比对，语音识别器仍不能看到台词答案。

## 进阶：一次连读多个 Tasks

两种输入模式都可以在章节页勾选多个 Tasks，使用 `Select all tasks` 或 `Clear selection` 调整选择。

1. 至少选两个 Tasks，点击 `Read selected tasks` 进入连读。可以跳过中间段落，阅读顺序始终按原稿排序。
2. 页面依次显示所选正文、角色与时间，点击 `Start recording` 一口气朗读，结束时停止。
3. 系统先保存一条共享录音；默认由用户回听后手动发送，开启自动转写时则直接发送。一次转写后在本地把结果分别归到选中的 Tasks，未选段落的结果不变。
4. 可以回听整段录音、重录同一组选项，或回章节对某个 Task 单独重练。共享音频不会假装已切成单段录音；已有单段录音仍保留。

每章只保留最新连读录音，历史结果继续保留。整段录音沿用 30 分钟和 25 MB 转写限制；选择大量内容时可以分几组练习。

## 本地导出与换 Mac 恢复

在已完成 Finch setup 的原电脑上，进入项目目录，指定一个尚不存在的导出位置。父目录需要已经存在，推荐放在用户主目录下：

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-export"
```

脚本停止本项目的 Finch 应用容器，把本地镜像 `finch-image.tar`、数据库快照、录音、配置和校验清单写入该目录。**只保存本地文件，不上传镜像仓库，也不替用户向其他机器传输资料。**

默认不带 API Key；自己的受控迁移如需带完整 `.env`，显式加上：

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-private" --include-env
```

自行把整个导出目录复制到另一台已安装 Finch 的 Mac，在新目录执行：

```sh
bash setup-finch.sh
# 首次校验完成后，如迁移包未带 Key，再编辑 .env 填入自己的 Key
bash sing-english-finch.sh start
```

然后访问同一个本地网址。同 CPU 架构时载入随包镜像；Intel 与 Apple Silicon 之间迁移，需要将 setup 命令换成 `bash setup-finch.sh --rebuild`，在目标 Mac 联网重建。

导出结束后，原电脑的应用保持停止；需要继续练习时再运行 `bash sing-english-finch.sh start`。导出的是应用环境与资料，不包含 Finch 安装程序或整台 VM。完整目录内容、共享目录要求与校验机制见 [Finch 环境说明](docs/FINCH.md)。

## 识别器不能看答案

两种来源的 Tasks 整理和背景生成可以读取原稿；**语音转写只接收本次录音与统一的转录背景**，不接收当前 Task 原文、章节台词、前后段原文、历史转写或预期答案。背景包含话题与关键词，合计最多 300 words，不能复述台词；生成、手动保存及实际转写前都有本地检查。转写结束后，原文与识别文本的比对在本地完成。

`Key terms` 只能选自当前台词中实际出现的完整词或连续短语，不能用近义词、其他词形或拼接不同段落中的词来扩展。例如原稿没有 `interpersonal`，就不会保留 `interpersonal relationships`。Topic／Context 的背景说明仍可使用独立措辞。自动生成会在本地移除不符合来源的关键词，不为此追加模型请求；服务端保存手动修改时会拒绝这类词条。旧背景不会被自动改写，但实际转写前也会过滤未在当前台词出现的关键词。

自动生成背景的长度随材料长度与信息密度调整：短材料的提示更短，长材料通常以 180–260 words 为目标，模型可在软目标范围内选择合适的信息量，总上限始终是 300 words。较长材料的自动生成另有生成最低词数检查，避免长稿只得到寥寥几句；这不限制用户手动缩短、清空背景，也不追溯要求旧背景补足字数。完整字数规则见 [配置参考](docs/SETUP.md#e-env_file-配置方法)。

## 怎么理解结果

这里的 **Text match** 是台词与语音识别文本的词级匹配比例，由本地算法计算，不是 AI 给出的发音评价。

- 比对前会统一大小写、标点和已收录的缩写、数字等写法，减少表达形式不同造成的误判。
- Task 分数按匹配到的原稿词数计算，角色与时间标签不参与。章节用已练与通过数量展示进度，不要求整章录音。
- `Passed` 表示规范化后的这一段里的词，都在转写中按顺序匹配到了。额外识别的词会单独展示，当前不会直接扣分。
- 分数也会受麦克风、背景噪声和识别错误影响。它适合帮助定位重练位置，不代表真实听者理解程度，也不评价音素、重音、语调或口音。

## 数据与使用边界

无需注册账号，服务仅监听本机 `127.0.0.1`。数据保存在：

```text
data/
├── trainer.sqlite   # 章节、自动转写设置、待提交状态、PDF 全文参考、转写和练习记录
└── recordings/      # 各 Task、每章最新连读，以及旧版整章录音
```

- 每个 Task 只保留最新录音，新录音成功保存后替换旧音频。已完成的练习结果仍以快照保留在日志中；日志不是历次音频档案。
- 未提交的新录音可继续回听和重录；它不会自动产生判决，也不会清空此前已评分的练习结果。界面按结果来源区分旧结果与这条待提交录音。
- 修改 PDF／Custom text 的 Tasks 或旧版章节正文会重新建立 Tasks，清空当前比对和 Task 录音，保留练习日志及旧版整章录音。仅改标题或保存未变内容不会重置练习。
- 旧版章节会保留原句子边界、录音与记录；只有明确编辑正文或选择重建，才改为段落 Tasks，不会在升级时自动重分。
- API Key 只在本地服务端使用，不返回浏览器、不写入数据库。转写会把录音及背景简介发送给配置的 AI 服务；生成简介会发送台词，PDF 分段会发送本机提取的完整文本。这些云端功能需要联网，并使用你的 API 额度。
- 录音最短 1 秒、最长 30 分钟；超过 25 MB 的录音可保存在本地，但不能发送转写。PDF 上限为 32 MB、1–100 页，由本地检查；提取结果需要人工核对。
- 当前没有内置原版音频导入、TTS 示范朗读、实时字幕或发音专项评分。真实 API 效果与不同浏览器的录音兼容性仍需继续验证。
- 同一份 `data/` 只运行一个服务实例，数据目录锁会阻止第二个实例或运行中导出。迁移推荐使用便携导出命令。
- 最近访问的 Task 位置保存在当前浏览器中；章节、录音、结果与日志由本地服务持久保存。

## 项目资料

技术结构：Node.js / Express 提供本地服务，SQLite 保存数据，原生浏览器页面负责录音和交互，OpenAI Provider 负责云端转写与文本处理。

| 位置 | 内容 |
| --- | --- |
| `public/` | 英文界面、浏览器录音和回放 |
| `src/core/` | 段落 Task 解析、标签识别、文本规范化、词对齐和评分 |
| `src/services/`、`src/http/` | 训练流程、API 和状态更新 |
| `src/providers/` | 转写、简介生成与 PDF 提取调用 |
| `setup-finch.sh`、`sing-english-finch.sh` | Finch 环境准备、启停、状态查询和本地导出 |
| `Dockerfile`、`.dockerignore`、`finch-compose.yaml` | Finch 使用的镜像构建文件与容器配置 |
| `test/` | 单元、属性和集成测试 |
| `.kiro/specs/english-shadowing-trainer/` | 原始 Kiro 需求、设计与任务清单 |

- [Finch 环境准备、运行与本地迁移](docs/FINCH.md)
- [产品哲学：为什么像唱歌一样学英语](docs/PHILOSOPHY.md)
- [实现进度、已知限制与后续验证](docs/PROGRESS.md)
- [面试问题集：PDF 漏文与流程拆分案例](docs/INTERVIEW-QUESTIONS.md)
- [双模式与段落 Task 设计](.kiro/specs/english-shadowing-trainer/task-modes.md)
- [连读与便携环境设计](.kiro/specs/english-shadowing-trainer/continuous-and-portability.md)
