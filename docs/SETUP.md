# 安装与运行

项目统一使用 Finch 准备、运行和迁移本地应用环境，完整操作见 [Finch 环境说明](FINCH.md)。下文也保留原生 Node.js 开发与测试命令。

## (a) 前置条件

日常使用不需要单独安装 Node.js、npm 或 SQLite。macOS 支持 Intel / Apple Silicon，使用 Finch 1.19 或以上；已有安装会直接复用，不重新安装、升级或覆盖。Linux 入口复用已经准备好的 Finch；当前没有 Windows 原生 Finch 脚本。

首次源码构建需要联网下载基础镜像和依赖；完整迁移包在同架构且 Finch VM 已就绪时可直接载入本地镜像。项目目录、资料和导出位置需要在 Finch 可访问的共享范围内。

开发者若选择原生运行，需要 Node.js **20.19 或以上**和 npm。确认：

```sh
node --version
npm --version
```

原生运行的 PDF 导入还需要 PATH 中可执行的 Poppler `pdfinfo`、`pdftoppm` 和 Tesseract `tesseract`，并安装英语识别数据；`tesseract --list-langs` 应包含 `eng`。Finch 镜像已包含这些工具与英语数据，无需在 Mac 宿主机安装。

## (b) 安装

在项目根目录执行：

```sh
bash setup-finch.sh --check
bash setup-finch.sh
```

检查模式不安装或启动 VM。setup 保留已有 `.env`，初次使用才从 `.env.example` 创建；按需准备 VM，在本机构建应用镜像，或校验并载入迁移包中的 `finch-image.tar`，然后初始化数据库。不上传环境或资料，不修改现有 VM 共享配置。

开发者原生安装：

```sh
npm install
cp -n .env.example .env
```

原生模式使用 SQLite 模块。若 npm 无法下载与你的 Node.js / 系统匹配的预编译模块，会尝试编译，需要系统 C++ 编译工具。macOS 可使用 `xcode-select --install` 安装命令行工具。Finch 环境的这些依赖由镜像提供。

## (c) 启动

安装脚本成功后执行：

```sh
bash sing-english-finch.sh start
```

浏览器打开 **http://127.0.0.1:3000**。停止或查看状态时，将命令末尾的 `start` 换为 `stop` 或 `status`。配置修改后使用 `stop`、`start` 重启。

开发者原生模式：

```sh
npm start
```

修改服务端代码后自动重启的开发模式：

```sh
npm run dev
```

原生服务端口如有修改，以终端输出为准；只监听 `127.0.0.1`，关闭时在终端按 Ctrl+C。Finch 容器内端口固定 3000，宿主机只发布 `127.0.0.1:3000`，不需要账号。

首次启动会自动初始化数据。原生端口被占用时可修改 `.env` 中的 `PORT` 后重启；Finch 的宿主端口由 `finch-compose.yaml` 指定，修改时保留 loopback 地址。程序不会自动切换端口。

原生服务和 Finch 不要同时使用同一份 `data/`。安装、启动、导出入口使用本地 Finch 运行时，不执行镜像上传。完整迁移、跨 CPU 重建与离线恢复条件见 [PORTABILITY.md](PORTABILITY.md)。

## (d) 数据存放位置

```text
data/
├── trainer.sqlite       # 台词、简介、转写、比对与练习记录
├── trainer.sqlite-wal   # SQLite 运行时文件，可能存在
├── trainer.sqlite-shm   # SQLite 运行时文件，可能存在
└── recordings/          # 每个 Task、每章最新连读，以及旧版整章录音
```

再次启动会使用已有数据。每个 Task 只保留最新单段录音，每章另保留最新连读录音；两者互不替换，已完成比对的历史保留。旧数据库会迁移至 schema v5，保留原有句子、录音与历史，不在升级时重新分组。v5 增加每章自动转写设置与录音待提交状态；新建及已有章节的自动转写均默认关闭。

服务和导出共用带心跳的数据目录锁。出现 `data directory is in use` 时先停止其他实例；异常退出后等待最多约 60 秒再试。Finch 环境迁移执行 `bash sing-english-finch.sh export /path/to/new-folder`。导出会停止本项目容器，保存本地镜像、SQLite 快照、录音与配置；默认清空 Key，只写本地目录，传输由用户完成。原生开发者仍可使用 `npm run portable:export -- ../sing-english-source`，这条开发命令不含应用镜像；完整迁移统一使用 Finch 导出入口。详细说明见 [PORTABILITY.md](PORTABILITY.md)。请勿只复制正在运行中的 SQLite 主文件。

## (e) Env_File 配置方法

编辑根目录 `.env`，保存后**重启服务**。Finch 环境使用 `bash sing-english-finch.sh stop`、`bash sing-english-finch.sh start`；原生模式重新运行 `npm start`。设置页只展示实际生效的配置和 Key 是否存在。迁移包应先运行 setup 完成初始校验，再修改 `.env`。

| 变量名称 | 含义 | 必填 | 空值时的默认值 |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | OpenAI API Key | 否；云端功能需要 | 未配置 |
| `TRANSCRIBE_MODEL` | 转写模型 | 否 | `gpt-transcribe` |
| `TRANSCRIBE_URL` | 转写请求地址 | 否 | `https://api.openai.com/v1/audio/transcriptions` |
| `CHAT_MODEL` | 两种输入的 Tasks 整理与转录背景生成模型；本地 PDF 提取不使用模型 | 否 | `gpt-4o-mini` |
| `CHAT_URL` | Chat 请求地址 | 否 | `https://api.openai.com/v1/chat/completions` |
| `PORT` | 本机监听端口，1–65535 | 否 | `3000` |

`.env.example` 中的变量全部留空，空值会使用上述默认值。不配置 API Key 也能启动、提取 PDF、编辑新章节的全文草稿，以及编辑已有章节、录音、回听和查看已有结果。新建章节的两种模式都需要联网 `Send` 成功后再创建；不能通过粘贴文本跳过生成与审核。API Key 不会返回给浏览器，也不会保存到 SQLite。

转写模型可配置为任意模型名。`whisper-1`、`gpt-4o-transcribe` 与 `gpt-4o-mini-transcribe` 的兼容窗口按原规格为 2027-02-26 之前；这些旧模型的请求使用 `language=en` 并省略不支持的 `keywords[]`，默认 `gpt-transcribe` 使用 `languages[]=en` 和 `keywords[]`。只有话题简介与关键词用于识别上下文，台词原文不会作为转写提示发送。

使用自定义请求地址时，API Key 会随请求发送到该地址，请仅填写你认可的服务地址。请求不会跟随重定向。

新建章节分为 `Podcast PDF` 与 `Custom text`。两者只在全文来源上不同：PDF 本地提取全文并以文件名作为可编辑标题，Custom text 由用户填写标题、粘贴全文；之后均先编辑核对全文，明确点击 `Send`，用一次 `CHAT_MODEL` 请求完成 Tasks 整理与统一的 `Recognition context` 生成，审核、编辑结果后创建。编辑全文会使已生成结果失效；精确恢复为成功发送的全文可以复用对应审核结果。创建保存已审核的 Tasks 和背景，不再重复生成。

两种模式使用相同的全文、首尾 Tasks 和完整任务审核、背景 `Edit` / `Save context` / `Cancel` 操作。背景编辑未保存时须先保存或取消，再 `Send` 或创建。未 Send、生成失败或源文已改变时不能创建。离开页面或切换模式会取消生成，失败保留草稿，由用户选择重试，不自动追加付费请求。

PDF 上传只在本地检查 32 MB、1–100 页限制，由 Poppler 渲染、Tesseract 英语 OCR，按页序保留换行拼成可编辑全文，不调用模型，也不上传 PDF 或页图。用户核对后点击 `Send` 才发送确认的全文，生成 Tasks 和背景。上传凭证不能直接创建章节；两种模式的审核凭证均绑定输入模式与发送全文，创建时重新验证，成功后只消费一次。凭证 30 分钟有效；审核过期、重启或被淘汰后需重新 `Send`，PDF 本地来源凭证失效时需重新上传，自定义模式无需 PDF 凭证。每次处理最长 5 分钟，浏览器等待 330 秒；临时 PDF 与页图处理后清理，不进入数据库。OCR 与 AI 结果仍需人工核对。

两种模式都以原有段落或连续发言作为 Task，保留明确的角色与时间标签；普通段内换行和句号不把同一次发言拆碎。自定义文本以原有空行或明确的新角色、时间标记为依据，没有这些边界时整份文本作为一个 Task。每个 Task 可以包含多句话。角色与时间只作标签，不进入转写提示或匹配正文。完整使用流程见根目录 `README.md`。

`Custom text` 的段落边界、正文和标签由本地解析确定。一次 `Send` 只让模型生成背景并返回原稿段落的有序引用，不让模型重新抄写全文。服务端检查引用完整、无重复且顺序一致后，从本地原文组装 Tasks，保留原有措辞、标点、角色和时间；相同时间戳的不同发言用段落顺序区分。缺失、重复、乱序或无效引用均不接受部分结果。

若看到 `Some dialogue could not be fully processed`，表示生成结果未通过完整性检查，章节尚未创建，全文草稿仍保留。核对全文的空行、角色与时间标记后可再次点击 `Send`；系统不会自动追加付费请求。该提示本身不能定位到具体被改动或遗漏的词。

服务端共用 `POST /api/text/structure`，请求为 `{ inputMode, sourceText, importId? }`；PDF 的 `importId` 是本地上传凭证，自定义模式不需要。返回的 `importId` 是审核凭证。旧 `POST /api/pdf/structure` 保留为兼容入口。两种模式创建时都提交输入模式、标题、审核后的 Tasks、`recognitionContext`、对应的 `sourceText` 与审核凭证；服务端拒绝跨模式、过期或源文不一致的凭证。

已有 PDF 与 Custom text 章节点击 `Edit chapter` 后均显示完整 Task 列表，可改每段正文、角色、时间以及添加、删除段落；保存通过 `PATCH /api/chapters/:id { title, tasks }` 直接采用编辑后的任务，不重新 Send，也不从全文重新分段。只改标题或保存未变 Tasks 保留练习结果与录音；实际内容变化沿用保存确认及练习重置规则。PDF 来源全文只读区域仍仅对 PDF 显示，legacy 保留全文编辑和明确重建入口；未编辑旧资料及 ASR 参数隔离规则保持。

每章的 `Auto-transcribe recordings` 默认关闭，在章节详情、单段练习及连读练习页共用同一设置。停止录音会先保存到本地，关闭时保持 `pending`（待提交），用户回听后点击录音上的 `Send for transcription` 才调用转写；这不是失败状态。开启时新保存的录音自动转写，切换开关本身不发送已有待提交录音，也不取消已开始的请求。只修改该设置不重建 Tasks、不重置练习或生成背景；新建章节的 `Send` 与背景 `Regenerate` 独立于此设置。

待提交音频和开关会在重启及本地迁移后保留。每个 Task、每章连读仍仅保留最新的同类录音；反复练习会替换旧音频。未提交的新录音没有新的转写与比对结果，之前已评分的结果继续按其来源显示。手动发送和自动发送都需要 Key、网络及不超过 25 MB 的音频，ASR 只接收录音与经过检查的背景，不接收台词答案。

`Recognition context` 把话题、必要背景与关键表达放在同一个可编辑字段中，合计硬上限为 300 words。

其中 `Key terms`／旧结构 `keywords` 只能包含当前台词实际出现的完整词或连续短语。匹配忽略大小写及常规标点、引号和排版空白差异，不接受近义词、词形改写或跨 Task 拼接；Topic／Context 背景仍可独立措辞。生成时先在本地移除无来源词条，再检查背景长度与防复制规则，不自动重试模型。服务端保存手动修改时拒绝无来源词条；实际 ASR 前也过滤旧背景中的无来源关键词，但不改写数据库中已有背景。原有总量和答案隔离限制继续适用。

自动生成时按发送的全文长度给模型以下软目标，模型仍需结合信息密度选择内容，不能靠复述原稿或重复词语凑字数：

| 全文长度（words） | 自动生成背景的软目标（words） |
| --- | --- |
| 少于 200 | 30–80 |
| 200–799 | 80–140 |
| 800–1499 | 140–220 |
| 1500 或以上 | 180–260 |

自动生成还须通过长材料的生成最低词数检查：全文至少 800 words 时，背景至少 80 words；全文至少 1500 words 时，背景至少 100 words。上述软目标和最低值只用于自动生成，不作为手动编辑或已有背景的最低字数限制；用户可点击 `Edit` 缩短或清空背景，保存时仍检查 300 words 上限与原稿泄漏。两种模式的 `Send` 和章节背景重新生成复用同一规则。

两种模式都支持在章节页勾选多个 Tasks 连读。一次共享录音沿用本章手动／自动提交设置；发送后只转写一次，按原稿顺序分别更新所选 Task 的结果，不改动未选段落。整段音频保留为共享录音，不自动切成逐 Task 音频文件。

## (f) 重置全部数据

此操作会删除全部章节、录音和历史，无法在应用内撤销。**先关闭正在运行的服务**；如需保留，先备份。

Finch 用户先运行 `bash sing-english-finch.sh stop`，备份后删除 `data/`，再运行 `bash setup-finch.sh` 初始化和 `bash sing-english-finch.sh start`。原生开发者在项目根目录执行：

```sh
rm -rf data/
npm start
```

删除后不存在 `data/trainer.sqlite` 或任何录音文件；下次启动自动初始化空库。若数据文件损坏，不要直接重置：先把完整 `data/` 目录复制到其他位置，再尝试恢复备份。程序遇到无法打开的库会拒绝启动，不会删除或覆盖已有文件。

## (g) 运行测试

```sh
npm test
```

测试使用临时目录、SQLite 和假语音/文本服务，不使用真实 API Key，不调用 OpenAI，不修改你的 `data/`。测试失败会以非零状态退出。

浏览器的实际麦克风权限、声音质量、四种浏览器录音兼容性以及真实 API 的识别效果仍需手动验证，检查表见 `docs/PROGRESS.md`。
