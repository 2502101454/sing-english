# Design Document

> 2026-12-13 录音提交修订：当前以本文“录音提交设置与状态”及 [输入与练习设计](task-modes.md) 为准。每章默认关闭自动转写，录音保存为待提交状态；用户选择手动发送，或开启设置让之后新保存的录音自动转写。早期无条件自动转写描述由当前契约覆盖。

> 2026-12-13：共享流程见 [输入来源与审核设计](task-modes.md)：PDF 本地提取或 Custom text 手动输入，之后都经全文审核 → Send 一次生成 Tasks 与背景 → 审核 → 创建，不在创建后再生成背景。两种来源使用相同结构整理接口、审核凭证与源文哈希校验。背景生成按原文长度调整篇幅，长文目标 180–260 words，总量最多 300 words；旧固定 30–80 words 策略不再适用。最终测试和运行验收见 [开发进度](../../../docs/PROGRESS.md)。

> 2026-12-12：当前输入、数据迁移与主练习流程见 [两种输入模式与段落 Task](task-modes.md)。本文其余涉及 Sentence_Splitter、整章优先界面及 PDF 纯文本表单的细节为早期设计，由该文件覆盖。

> 同日 PDF 与背景修订以 [两种输入模式与段落 Task](task-modes.md) 为准：本地 Poppler 与 Tesseract 提取全文，标题默认文件名；Custom text 由用户输入全文与标题。两者都在大文本框审核后主动点击 `Send`，一次 LLM 请求生成 Tasks 和统一的字符串 `recognitionContext`（话题与关键词合计最多 300 words）。创建保存已审核背景，不重复生成。编辑全文会使旧结果失效，审核凭证绑定模式与正文哈希。本文后续涉及自动发送、自定义本地预览后直接创建、模型决定标题、分开的 60 词摘要／40 条关键词编辑器以及旧 PDF 文件直传的描述均由当前设计覆盖；临时 PDF 与页图处理后清理，不进入数据库或迁移包。

> 同日扩展：[连读与便携环境](continuous-and-portability.md) 定义多 Task 共享录音、schema v3、本地镜像与数据导出、数据目录锁及恢复流程，适用于两种输入模式。当前 macOS 入口见 [Finch 环境](finch-environment.md)。迁移只产生本地文件，由用户传输，不上传镜像仓库。

## Overview

英语跟读训练器（english-shadowing-trainer）是一个单用户本地 Web 应用：macOS 运行 `bash setup-finch.sh` 和 `bash sing-english-finch.sh start`，在桌面浏览器打开 `http://127.0.0.1:3000`。运行依赖由 Finch 镜像提供，结构化数据与录音保留在本机项目的 `data/` 中；需要 AI 时由服务端调用配置的接口。

系统的闭环是"模仿—录音—机器识别—逐 Task 比对—重练"：

1. PDF 或 Custom text 先取得可编辑全文，审核后共用 Send，一次生成带角色和时间的 Tasks 与统一背景，审核创建直接保存。PDF 默认标题来自文件名，自定义标题由用户填写。背景按材料长度调整，上限 300 words；每段可以含多句，不按句号切分，没有分段的自定义全文保持一个 Task。
2. 用户选择一个 Task 跟读并录音；浏览器用 MediaRecorder 采集，把音频上传到 Local_Server，不要求先录完整章。
3. Local_Server 先保存音频。默认由用户回听后点击 `Send for transcription`，或按本章已开启的自动转写设置发送新保存录音。发送给 Transcription_Provider 时，统一背景经过防复制和总词数检查后进入 `prompt`；旧 keywords 数据兼容读取。请求不携带 Script、Task 原文、标签或历史转写。
4. Comparator 用确定性的 LCS 单词对齐把 Transcript 与当前 Task 的纯正文比对，给出通过状态、未匹配单词与 Task text match。角色与时间不参与评分。
5. 用户回听、重练当前 Task 或进入下一段；每个 Task 只保留最新录音。章节汇总已练和通过数量，原整章录音结果仅作为兼容数据保留。

所有评分都是"被识别对的词 ÷ 总词数"的确定性文本比例（见 `docs/PHILOSOPHY.md` 原则 1），不涉及任何发音评价。

### 当前共享 Send 接口与状态

- PDF 先调用 `POST /api/pdf/extract` 取得本地全文与上传凭证；Custom text 直接在同一个全文编辑界面输入，不需要 PDF 文件。
- 两种模式调用 `POST /api/text/structure`，载荷为 `{ inputMode, sourceText, importId? }`。PDF 附本地上传凭证，Custom text 无此要求。旧 `/api/pdf/structure` 是兼容入口。
- 两种模式各发一次模型请求：PDF 返回 `{ tasks, recognitionContext }`；Custom text 返回 `{ taskIds, recognitionContext }`，其中 `taskIds` 必须完整对应本地原稿段落清单的顺序索引，服务端核验后从原文组装完整 Tasks，不让模型重新抄写台词或标签。公共接口仍统一返回 `{ tasks, recognitionContext }`；审核凭证包含模式、源文哈希和有效期，只在内存保存。Tasks 与背景仍需人工核对、编辑，首尾摘要使用通用 Task 标签。
- 创建传入模式、标题、Tasks、背景、`sourceText` 与审核凭证，校验来源和正文后保存；创建不再生成第二次背景。两种模式未 Send、源文已变化或凭证失效时都不能创建。
- 源文修改取消请求并阻止旧响应覆盖；精确恢复为成功发送的全文可复用对应结果。背景编辑须先 Save 或 Cancel，再 Send 或创建；仅改标题不使审核失效。
- 无 Key 或外网时仍可准备全文草稿、提取 PDF，并使用已有章节的本地功能；不能直接通过粘贴创建新章。已有章节编辑不要求新建审核凭证，旧资料与 ASR 读取规则保持。

### 创建后的共用 Task 编辑

- `inputMode=pdf` 与 `custom` 的 `Edit chapter` 共用完整 Task 列表编辑器，允许逐项修改正文、角色、时间及添加、删除段落。保存使用 `PATCH /api/chapters/:id { title, tasks }`，服务端校验并直接采用这些任务边界，不再从全文重新解析；无需重新 Send。
- 前端按最终 Tasks 与已保存 Tasks 比较变化；只改标题或内容未变时只提交标题，不重建任务或清空练习。实际内容变化沿用已有保存确认、任务重建、练习重置及自动背景重新生成流程。
- PDF 只读来源全文参考保持独立，仅 PDF 章节显示；Custom text 使用共用 Task 列表。`legacy` 保留全文编辑器与明确重建入口，未编辑资料不自动转换。

### 录音提交设置与状态

- schema v5 在 `chapters` 增加 `auto_transcribe INTEGER NOT NULL DEFAULT 0`（仅 0／1），公共章节详情返回 `autoTranscribe: boolean`。`PATCH /api/chapters/:id { autoTranscribe }` 可独立更新设置，不经过正文重置或背景生成。
- `Auto-transcribe recordings` 在章节详情、单段及连读页读取同一持久值；新建和已有章节迁移后默认关闭。只切换开关不批量发送已保存录音。
- 新音频总是先写入本地文件和数据库。服务端读取保存时的本章设置：关闭时以 `transcribe_status='pending'` 保存，供回听、重新录制；开启时以 `transcribing` 保存，并在本地事务提交后启动转写。
- 手动按钮复用 `POST /api/recordings/:id/retranscribe`：首次发送 `pending` 录音或对既有录音重试／重新转写，共用 Key、大小、并发及版本保护。状态流为 `pending → transcribing → done / failed`。开启开关不改变旧 pending；关闭开关也不取消已发送请求。
- `recordingBlock` 明确区分待提交、正在转写、已转写和失败；待提交音频不阻止再次录音。已有评分保持其来源，不把新的待提交录音当作已获得新结果。
- 迁移重建录音状态约束时保留原标识、引用、序列及旧数据；启动修复只把中断的 `transcribing` 标为失败，`pending` 保留。开关和待提交音频随现有 SQLite／录音快照导出，不依赖浏览器缓存。
- 该设置只控制录音转写，不控制全文 Send、背景生成或 Regenerate。减少尚未准备好音频的云端发送量，不改变模型配置、背景来源约束或本地评分方式。

以下实现细节保留早期设计记录；涉及旧新建接口、自动生成、PDF 直传与句子单位的部分由本节和 task-modes.md 覆盖。

### 技术栈与选型理由

| 层 | 选择 | 理由 |
|---|---|---|
| 运行时 | Node.js ≥ 20.19，ESM | 本机已装 20.19；全局 `fetch`/`FormData`/`Blob` 可直接调 OpenAI，无需 SDK；`node --watch` 替代 nodemon；`node:test` 内置测试运行器。推荐 Node.js 22/24。 |
| HTTP 框架 | Express 5 + multer（仅 PDF 上传） | 异步错误进入统一中间件；录音用 `express.raw()` 接收。PDF 先由 multer 接收，再进入私有临时目录供本地工具处理，完成或取消后清理。 |
| PDF 工具 | Poppler + Tesseract 英语 OCR | Finch 镜像内检查、渲染并识别全部页面，拼接可编辑全文，不依赖异常的 PDF Unicode 映射。 |
| 数据库 | better-sqlite3 | 同步 API 让事务与"文件 + 行"的组合写入易于推理；提供主流平台预编译二进制。`node:sqlite` 需 Node ≥ 22.5 且仍为实验/RC 阶段（[Node.js 文档](https://nodejs.org/api/sqlite.html)），与本机 Node 20 不兼容，暂不采用；DAO 层做成薄封装，日后可切换。 |
| 配置 | dotenv | Node 20 的 `--env-file` 在文件不存在时报错，而需求允许 `.env` 缺失（Req 3.1）。 |
| 测试 | `node:test` + `fast-check` | 零额外运行器；fast-check 是 JS 生态最成熟的 PBT 库。 |
| 前端 | 单页 `index.html` + 原生 ES Module JS + CSS，无构建步骤 | 需求只有 4 个视图、无复杂状态；ES Module 让前端纯函数（排序、筛选、时长格式化）可被 `node:test` 直接导入测试。 |
| 异步状态推送 | Server-Sent Events（`GET /api/events`） | 见"组件与接口 → 实时事件"。 |

运行时依赖为 `express`、`multer`、`better-sqlite3`、`dotenv`、`proper-lockfile`；后者提供服务与便携导出共用的跨进程心跳锁。开发依赖为 `fast-check`。不引入任何 PDF 解析库（Req 17.3）。

### 来自调研的关键约束

- **转写模型 `gpt-transcribe`**（[Speech to text 指南](https://developers.openai.com/api/docs/guides/speech-to-text)）：`/v1/audio/transcriptions` 接受 `prompt`（自由文本提示）、`keywords[]`（逐条关键词，用于提高专有名词的识别稳定性）与 `languages[]`（语言列表，取代旧模型的单数 `language` 字段）；单个音频文件上限 **25 MB**；接受 webm/mp4 等常见容器。本设计把 Brief_Summary 原样放入 `prompt`、Brief_Keywords 逐条放入 `keywords[]`，**不做任何截断**（Req 6.5）：Brief 的长度上限（60 词 / 40 条）由 Requirement 5 在生成与编辑两侧保证。若 Provider 仍以"提示过长"拒绝，Transcriber 对同一 Recording 立即重试一次，重试时省略 `prompt`、保留 `keywords[]`；再失败按"其他错误"处理，不再自动重试。响应只读取 `text`，忽略 `languages` 等其余字段（Req 16.5）。
- 默认模型为 `gpt-transcribe`；原规格中旧模型的兼容窗口为 **2027-02-26** 之前。选用 `whisper-1`、`gpt-4o-transcribe` 或 `gpt-4o-mini-transcribe` 时，Transcriber 使用 `language=en` 并省略 `keywords[]`，确保模型配置可以实际工作。默认模型仍严格使用 `languages[]` 与 `keywords[]`。
- **25 MB 文件上限**在 Local_Server 本机校验：Recording_File 大小超过 25 MB 时不向 Provider 发送，Recording 置为 `failed/too_large`（Req 6.14）。30 分钟 webm/opus 录音通常约 15 MB，本条为边界情形。
- 浏览器 MediaRecorder 的默认容器不统一：Chrome/Edge/Firefox 产出 `audio/webm;codecs=opus`，Safari 产出 `audio/mp4`。两者 OpenAI 均接受，服务端按上传的 `Content-Type` 决定文件扩展名。
- **OpenAI Chat Completions 支持把 PDF 作为文件输入**：消息内容部分为 `{ type: "file", file: { filename, file_data: "data:application/pdf;base64,…" } }`，模型同时读取每页的文字与页面图像；单次请求限制为 **不超过 100 页、文件总大小不超过 32 MB**，`gpt-4o-mini` 等支持视觉输入的模型可用（[File inputs 指南](https://platform.openai.com/docs/guides/pdf-files)）。需求 17 的 32 MB / 100 页上限即来自这里。由于不允许本地 PDF 解析库，**页数上限不在本机校验，而是依赖 Chat_Provider 对超过 100 页的文件返回错误**，Local_Server 把该错误映射为"其他错误"并在提示中注明 100 页上限（见"错误类别映射"）。

### 已确认的设计决策

以下三处在早期草稿中标注为待确认，现已与用户确认并按下述方式落实：

| 决策 | 结论 | 落实位置 |
|---|---|---|
| 仅含说话人标记的行（如单独一行的 `Lindsay:`） | 丢弃，不生成 Sentence_Item，也不并入相邻行；切句 round-trip 属性以"参考文本"（删除被丢弃行后的 Script）为基准 | Sentence_Splitter 算法、Property 11 |
| 等价形式对照表 | 采用方案 A：单个源文件 `src/core/equivalenceTable.js` 导出 `{ surface, canonical }` 行数组，覆盖缩略、0–100 数词、英美拼写、口语变体四类；紧贴的标点视为词边界；启动时校验唯一性与闭包 | Normalizer 算法、Property 15、Property 28 |
| LCS 对齐内存 | 保留完整 `Uint16Array` 表；30 分钟录音上限把实际最坏情形限制在约 4,500 × 4,500 词 ≈ 40 MB，v1 不做线性空间变体 | Aligner 算法 |

## Architecture

### 系统结构

```mermaid
flowchart LR
  subgraph Browser["桌面浏览器 (Web_UI)"]
    UI[视图层<br/>index.html + app.js]
    NEW[新建 Chapter 表单<br/>粘贴文本 / 上传 PDF]
    REC[Recorder<br/>MediaRecorder]
    PLY[Player<br/>HTMLAudioElement]
    API[api.js<br/>fetch + EventSource]
    UI --> NEW
    UI --> REC
    UI --> PLY
    UI --> API
    NEW --> API
  end

  subgraph Server["Local_Server (Node.js, 127.0.0.1:PORT)"]
    HTTP[Express 路由 + multer(memory) + SSE]
    SVC[Services<br/>chapter / recording / transcription / brief / pdfExtraction / comparison / practiceLog]
    CORE[Core 纯函数<br/>Sentence_Splitter · Normalizer(+Equivalence_Table) · Aligner · Comparator · Score]
    PROV[Providers<br/>openaiTranscriber · openaiChat · openaiPdfExtractor]
    STORE[Storage<br/>SQLite DAO · recordingsStore · sweep]
    HTTP --> SVC
    SVC --> CORE
    SVC --> PROV
    SVC --> STORE
  end

  subgraph Disk["data/"]
    DB[(trainer.sqlite)]
    FILES[recordings/*.webm|m4a]
  end

  subgraph OpenAI["外部 (仅 Local_Server 可达)"]
    STT[Transcription_Provider<br/>/v1/audio/transcriptions]
    CHAT[Chat_Provider<br/>/v1/chat/completions<br/>Brief 生成 + Pdf_Extraction]
  end

  API -- "HTTP + SSE（同源）" --> HTTP
  PLY -- "GET /api/recordings/:id/audio" --> HTTP
  STORE --> DB
  STORE --> FILES
  PROV -- "Bearer API Key" --> STT
  PROV -- "Bearer API Key" --> CHAT
```

边界约束：

- 浏览器只与提供页面的同源 Local_Server 通信（Req 1.3）；页面不引用任何 CDN 资源。
- Local_Server 只向 `TRANSCRIBE_URL` 与 `CHAT_URL` 两个地址发出站请求（Req 1.4）；API Key 只出现在这两类请求的 `Authorization` 头里，从不写入日志、DB 或任何响应（Req 3.2、3.3）。
- 外部 AI 服务只在三类场景被调用：Brief 生成、语音转写、Pdf_Extraction（Req 16.6）；前两类走 `TRANSCRIBE_URL`/`CHAT_URL`，第三类同样走 `CHAT_URL`。比对、评分、切句与规范化全部在本机以确定性算法完成。
- `core/` 目录是纯函数，不依赖 I/O、不引用 DB 或网络；这是正确性属性测试的主要对象。
- PDF 文件字节只存在于一次 `POST /api/pdf/extract` 请求的处理过程中（multer 内存 Buffer → base64 请求体），不写入 `data/`、Local_DB 或日志；响应返回后 Buffer 随请求上下文被释放（Req 17.8）。

### 仓库布局

```
sing_english/
├── package.json               # scripts: start / dev / test
├── .env.example
├── .gitignore                 # .env, data/, node_modules/
├── README.md
├── docs/
│   ├── PHILOSOPHY.md
│   └── SETUP.md               # 七个小节，见 Req 2.1
├── src/
│   ├── server.js              # 入口：加载配置 → 初始化存储 → 一致性检查 → 监听
│   ├── config.js              # 读取并校验 .env，产出 Settings
│   ├── db/
│   │   ├── schema.sql
│   │   └── database.js        # 打开 SQLite、PRAGMA、建表、DAO 工厂
│   ├── storage/
│   │   ├── recordingsStore.js # Recording_File 原子写入 / 删除
│   │   └── sweep.js           # 启动一致性检查（孤儿文件/孤儿行、转写中→失败）
│   ├── core/                  # 纯函数，无 I/O
│   │   ├── normalizer.js
│   │   ├── equivalenceTable.js # Equivalence_Table：{ surface, canonical } 行数组 + 校验函数
│   │   ├── sentenceSplitter.js
│   │   ├── aligner.js         # LCS 顺序对齐
│   │   ├── comparator.js      # 逐句归因 + 评分
│   │   ├── score.js
│   │   ├── briefText.js       # sanitizeBrief（解析 + 整理）、validateBrief、countWords、truncateWords
│   │   └── validation.js      # 标题、Script、Brief、PDF 上传元数据校验
│   ├── providers/
│   │   ├── openaiTranscriber.js
│   │   ├── openaiChat.js      # Brief 生成
│   │   ├── openaiPdfExtractor.js # Pdf_Extraction（chat completions 文件输入）
│   │   └── providerError.js   # HTTP/网络错误 → 四类错误
│   ├── services/
│   │   ├── chapterService.js
│   │   ├── recordingService.js
│   │   ├── transcriptionService.js
│   │   ├── briefService.js
│   │   ├── pdfExtractionService.js
│   │   ├── comparisonService.js
│   │   └── practiceLogService.js
│   └── http/
│       ├── app.js             # createApp({ settings, db, dataDir, providers })
│       ├── routes/            # chapters.js recordings.js pdf.js settings.js events.js
│       ├── sse.js             # 事件总线 → SSE 连接
│       └── errors.js          # 统一错误响应 + API Key 脱敏
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js                 # hash 路由 + 状态 + 渲染
│   ├── api.js                 # fetch 封装（10 秒超时；PDF 上传 70 秒）、EventSource
│   ├── recorder.js
│   ├── player.js
│   ├── views/                 # home.js newChapter.js chapter.js retry.js settings.js
│   └── lib/                   # 纯函数：sortChapters、filterItems、formatDuration、countWords、validatePdfFile
├── test/
│   ├── unit/
│   ├── property/
│   └── integration/           # 启动真实 app（端口 0）+ 假 OpenAI 服务
└── data/                      # 运行时生成，不入库
    ├── trainer.sqlite
    └── recordings/
```

### 核心流程：整章录音 → 转写 → 比对

```mermaid
sequenceDiagram
  participant U as 用户
  participant W as Web_UI
  participant S as Local_Server
  participant F as data/recordings
  participant D as SQLite
  participant P as Transcription_Provider

  U->>W: 点击"开始录音"
  W->>W: getUserMedia + MediaRecorder.start()
  U->>W: 点击"停止录音"
  W->>W: 时长 < 1s? → 提示过短并丢弃
  W->>S: POST /api/chapters/:id/recordings?kind=chapter&durationMs=…（raw audio）
  S->>F: 写临时文件 → fsync → rename
  S->>D: BEGIN; 删除旧 Chapter_Recording 行 + 其 comparison_result; 插入新行; COMMIT
  S->>F: 删除旧 Recording_File（失败则留给启动 sweep）
  S-->>W: 201 { recording }
  S-->>W: SSE chapter.changed
  S->>S: API Key 已配置? 否 → 标记 failed/auth
  S->>S: 文件 > 25 MB? 是 → 标记 failed/too_large，不出站
  S->>D: transcribe_status = transcribing
  S->>P: multipart: file, model, languages[]=en, prompt=Brief_Summary（非空时）, keywords[]=Brief_Keywords（非空时）
  P-->>S: 400 "prompt too long"? → 立即重试一次：省略 prompt，保留 keywords[]
  P-->>S: { text }（忽略 languages 等其余字段）
  S->>D: 事务：保存 transcript；若 script_version 一致 → Comparator → 写 comparison_result、更新 sentence_items、追加 practice_log
  S-->>W: SSE chapter.changed
  W->>S: GET /api/chapters/:id
  W->>U: 逐句状态、未匹配单词高亮、Chapter_Score
```

### 流程：PDF 导入台词本（Req 17）

```mermaid
sequenceDiagram
  participant U as 用户
  participant W as Web_UI（新建 Chapter 表单）
  participant S as Local_Server
  participant C as Chat_Provider

  U->>W: 选择 PDF 文件
  W->>W: 校验扩展名 .pdf / 类型 application/pdf / ≤ 32 MB，失败则提示并停止
  W->>S: POST /api/pdf/extract（multipart，field=file，70 秒客户端超时）
  S->>S: multer memoryStorage → Buffer；再次校验扩展名/类型/大小
  S->>S: API Key 未配置? → 409 API_KEY_MISSING，不出站
  S->>C: POST CHAT_URL：model + [file part(base64 PDF), text part(提取指令)]，60 秒超时
  C-->>S: { choices[0].message.content }
  S->>S: trim；空 → 502 PROVIDER_ERROR(other，提示可能为扫描件)
  S-->>W: 200 { text }（Buffer 随请求结束释放，不写 DB / data/ / 日志）
  W->>U: 文本填入 Script 文本框（可编辑），清除"PDF 解析中"
  U->>W: 编辑后提交表单
  W->>S: POST /api/chapters { title, script }（与粘贴方式完全相同）
```

这是系统中唯一一个**同步等待外部 AI 的 HTTP 接口**：用户停留在表单上等待结果，一次请求对应一次结果，没有后台状态需要跨页面同步，因此不走"状态写库 + SSE 通知"模式，而是直接在 HTTP 响应里返回文本或四类错误。

### Recording 转写状态机

```mermaid
stateDiagram-v2
  [*] --> pending: 录音已保存到本地
  pending --> pending: 默认手动模式 / 回听 / 重启 / 仅切换开关
  pending --> transcribing: 新录音自动提交或用户手动发送，Key 与大小合规
  pending --> failed_auth: 新录音自动提交但 API Key 未配置
  pending --> failed_too_large: 新录音自动提交但文件超过 25 MB（不出站）
  transcribing --> done: Provider 成功（含空文本）
  transcribing --> failed_auth: 401/403
  transcribing --> failed_quota: 429
  transcribing --> failed_network: 网络错误 / 60s 超时
  transcribing --> failed_other: 其他错误 / 响应格式异常 / 省略 prompt 的重试仍失败
  transcribing --> failed_other: Local_Server 重启时仍为 transcribing
  done --> transcribing: 用户点击"重新转写"
  failed_auth --> transcribing: 用户点击"重新转写"
  failed_quota --> transcribing: 用户点击"重新转写"
  failed_network --> transcribing: 用户点击"重新转写"
  failed_other --> transcribing: 用户点击"重新转写"
  failed_too_large --> failed_too_large: 用户点击"重新转写"（409 AUDIO_TOO_LARGE，提示不变）
```

手动发送时无 Key 或超过 25 MB 会在启动前拒绝请求，录音仍保持待提交并可回听；打开开关不会使已有 `pending` 自动离开该状态。转写期间重复发送返回 BUSY。

`transcribing` 内部有一个不落库的子步骤：Provider 以"提示过长"拒绝首次请求时，Transcriber 在同一状态内立即发起一次省略 `prompt`、保留 `keywords[]` 的重试（Req 6.5）；重试成功进入 `done`，重试失败按其类别进入 `failed_*`（提示过长再次出现归为 `failed_other`）。

`done` 之后 Comparator 的结果记录在 `recordings.compare_status`：`compared`（已生成 Comparison_Result / 已更新单句）、`stale`（Script 已变更，Req 10.14）、`failed`（比对或写入失败，Req 10.13）。

## Components and Interfaces

### Local_Server 组件

#### config.js — Settings

从 `.env`（dotenv，文件缺失不报错）与 `process.env` 读取并校验：

| 环境变量 | 含义 | 必填 | 默认值 | 校验 |
|---|---|---|---|---|
| `OPENAI_API_KEY` | API Key | 否 | （未配置） | 去首尾空白；空 → `apiKeyConfigured=false` |
| `TRANSCRIBE_MODEL` | 转写模型 | 否 | `gpt-transcribe` | 非空字符串；可填已弃用的 `whisper-1`/`gpt-4o-transcribe`/`gpt-4o-mini-transcribe`（2027-02-26 前可用） |
| `TRANSCRIBE_URL` | 转写请求地址 | 否 | `https://api.openai.com/v1/audio/transcriptions` | `new URL()` 成功且协议为 http/https、有 host |
| `CHAT_MODEL` | Chat 模型 | 否 | `gpt-4o-mini` | 非空字符串 |
| `CHAT_URL` | Chat 请求地址 | 否 | `https://api.openai.com/v1/chat/completions` | 同上 |
| `PORT` | 监听端口 | 否 | `3000` | 1–65535 的整数 |

`loadSettings(env) → { ok: true, settings } | { ok: false, errors: [{ variable, message }] }`。错误信息只含变量名与原因，不回显任何值（避免把 API Key 打到 stderr）。

`Settings` 结构：

```ts
interface Settings {
  apiKey: string | null;        // 仅 providers 与 config 可见；永不序列化
  apiKeyConfigured: boolean;
  transcribeModel: string;
  transcribeUrl: string;
  chatModel: string;
  chatUrl: string;
  port: number;
  dataDir: string;              // 固定为 <repo>/data；测试可注入临时目录
}
```

`publicSettings(settings)` 返回去掉 `apiKey`/`dataDir` 的子集，供 `GET /api/settings`。

#### db/database.js

- 打开：`new Database(path)`；`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000`。`synchronous=FULL` 保证事务提交返回时数据已落盘（Req 15.4）。
- 建表：`PRAGMA user_version` 为 0 时执行 `schema.sql`（`CREATE TABLE IF NOT EXISTS`），然后设 `user_version = 1`；已有库直接使用（Req 2.7）。
- 打开失败或 `PRAGMA integrity_check` 报错时抛出 `StorageInitError`，由 `server.js` 打印路径与原因并以退出码 1 退出，不触碰任何文件（Req 2.10、15.7）。
- DAO：每张表一组预编译语句（`prepare`），所有多表写入包在 `db.transaction(fn)` 内。

#### storage/recordingsStore.js

```ts
writeRecordingFile(dataDir, fileName, bytes): Promise<void>   // 写 .tmp-<fileName> → fsync → rename → fsync 目录
deleteRecordingFile(dataDir, fileName): Promise<void>         // ENOENT 视为成功
listRecordingFiles(dataDir): Promise<string[]>
```

保存 Recording 的组合写入（Req 15.5）：

1. `writeRecordingFile`（失败 → 直接返回 500，DB 未改动）。
2. 事务：删除同目标的旧 Recording 行（及其 `comparison_results`）、插入新行。失败 → `deleteRecordingFile(new)`，返回 500。
3. 事务提交后删除旧文件；失败只记日志，启动 sweep 会清理。

#### storage/sweep.js — 启动一致性检查（Req 15.8、6.13）

1. 列出 `data/recordings/` 全部文件；查询 `recordings` 全部 `file_name`。
2. 删除未被引用的文件（含残留的 `.tmp-*`）；删除引用了不存在文件的 Recording 行及其 `comparison_results`（`practice_log.recording_id` 置 NULL 由外键 `ON DELETE SET NULL` 完成）。
3. `UPDATE recordings SET transcribe_status='failed', transcribe_error='other' WHERE transcribe_status='transcribing'`。
4. `UPDATE chapters SET brief_status='failed', brief_error='other' WHERE brief_status='generating'`。
5. 在 stdout 打印 `sweep: removed N orphan files, M orphan recording rows`（为 0 也打印）。

#### core/ 纯函数接口

```ts
// normalizer.js
normalize(text: string): string
tokenize(text: string): string[]            // normalize 后按单个空格切分，去空片段

// sentenceSplitter.js
splitScript(script: string): SentenceItemDraft[]
interface SentenceItemDraft { seq: number; displayText: string; compareText: string }

// aligner.js
alignWords(s: string[], t: string[]): Array<[sIndex: number, tIndex: number]>

// comparator.js
compareChapter(items: {id, compareText}[], transcript: string): ChapterComparison
compareItem(item: {id, compareText}, transcript: string): ItemComparison
interface ItemComparison {
  itemId: number; passed: boolean; score: number;      // 0..100
  totalWords: number; matchedWords: number;
  unmatchedWords: string[];                           // 按 Sentence_Item 内顺序，重复逐个记录
  recognizedWords: string[];                          // 对应片段中未匹配的 T 单词，按 T 顺序
}
interface ChapterComparison { items: ItemComparison[]; chapterScore: number; passedCount: number; totalCount: number }

// score.js
sentenceScore(matched: number, total: number): number
chapterScore(items: Array<{matched, total, passed}>): number

// briefText.js
interface Brief { summary: string; keywords: string[] }
const BRIEF_SUMMARY_MAX_WORDS = 60, BRIEF_KEYWORDS_MAX = 40, KEYWORD_MIN_WORDS = 1, KEYWORD_MAX_WORDS = 4
truncateWords(text: string, maxWords: number): string         // 按空白切分，保留前 N 词（单词边界）
countWords(text: string): number                              // 按空白切分后的非空片段数
sanitizeBrief(raw: string): { ok: true, brief: Brief } | { ok: false, reason: 'unparsable' | 'empty' }
                                                              // Chat_Provider 返回文本 → 解析 + 整理（Req 5.3），见算法节
validateBrief(input: { summary: string, keywords: string[] })
  → { ok: true, value: Brief } | { ok: false, rule: 'summary_words' | 'keywords_count' | 'keyword_words' | 'keyword_chars' | 'keyword_duplicate', message }
                                                              // 用户编辑保存时校验（Req 5.9），message 含上限或违规条目
normalizeKeywordLines(text: string): string[]                 // Web_UI 多行文本框 → 去各行首尾空白、删空行

// equivalenceTable.js
export const EQUIVALENCE_ROWS: Array<{ surface: string; canonical: string }>
validateEquivalenceTable(rows): { ok: true } | { ok: false, violations: Array<{ row: number; surface: string; reason: string }> }
buildEquivalenceIndex(rows): EquivalenceIndex          // Map<surface, canonical> + 最大词数

// validation.js
validateTitle(raw) / validateScript(raw) → { ok, value } | { ok: false, code, message }   // Brief 校验在 briefText.js
validatePdfUpload({ originalName, mimeType, sizeBytes })
  → { ok: true } | { ok: false, limit: 'extension' | 'contentType' | 'size', message }
```

#### providers/

```ts
// openaiTranscriber.js
const MAX_AUDIO_BYTES = 25 * 1024 * 1024
transcribe({ settings, audio: Buffer, mimeType, brief: Brief }): Promise<{ text: string }>
  // 内部：首次请求含 prompt（summary 非空时）；若 classify 得到 hint='prompt_too_long' → 立即以 { omitPrompt: true } 重试一次
buildTranscriptionForm({ settings, audio, mimeType, brief, omitPrompt = false }): FormData   // 纯构造，便于属性测试
// openaiChat.js
generateBrief({ settings, script }): Promise<{ rawText: string }>            // 返回 choices[0].message.content，解析交给 briefText.sanitizeBrief
buildBriefRequestBody({ settings, script }): object                         // 纯构造：model、response_format、messages
// openaiPdfExtractor.js
extractPdfText({ settings, pdf: Buffer, filename }): Promise<{ text: string }>
buildPdfExtractionBody({ settings, pdf, filename }): object                 // 纯构造，便于属性测试
// providerError.js
class ProviderError extends Error { category: 'auth' | 'quota' | 'network' | 'other'; status?: number; hint?: 'page_limit' | 'no_text' | 'prompt_too_long' }
```

三者都用全局 `fetch` + `AbortController`（60 秒超时），每次请求新建 `FormData`/JSON body，不携带 Cookie、不复用任何会话标识（Req 5.8、6.4、17.12）。响应体的文本在进入错误对象前经过 `redactSecret(text, apiKey)` 处理（Req 3.2）。

#### services/

- **chapterService**：创建/读取/更新/删除 Chapter；Script 修改时 `script_version += 1`，重建 `sentence_items`，删除 Item_Recording（行 + 文件 + comparison_results），保留 Chapter_Recording 与 practice_log，然后触发 `briefService.generate`（Req 7.6）。
- **recordingService**：保存 Recording（上面的三步组合写入），替换旧录音（Req 13.1、13.2），返回新行并触发 `transcriptionService.start`。
- **transcriptionService**：维护内存中的 `inFlight: Set<recordingId>`；`start(recordingId)` 依次判定：API Key 未配置 → 直接写 `failed/auth`（Req 6.12）；`size_bytes > 25 MB` → 直接写 `failed/too_large`，不出站（Req 6.14）；否则置 `transcribing`，读取该 Chapter **当前已保存**的 `brief_summary`/`brief_keywords`（不等待进行中的 Brief 生成，Req 6.6）并调用 `openaiTranscriber.transcribe`（含提示过长的一次重试，Req 6.5）；回调时若 Recording 行已不存在（被替换/Chapter 被删）则丢弃结果；成功 → 事务内保存 transcript 并调用 `comparisonService.onTranscriptSaved`。`retranscribe(recordingId)` 对 `failed/too_large` 的 Recording 直接返回 409 `AUDIO_TOO_LARGE`（含实际大小），状态不变。
- **briefService**：`inFlight: Map<chapterId, { scriptVersion, controller }>`；成功响应到达时先比较 `chapter.script_version === job.scriptVersion`，不一致则丢弃（Req 5.11）；一致则 `sanitizeBrief(rawText)`，`ok:false` → `brief_status='failed'`、`brief_error='other'`、现有 Brief 不变；`ok:true` → 事务内同时覆盖 `brief_summary` 与 `brief_keywords`（JSON）、`brief_status='done'`（Req 5.3、5.7）。新 Script 保存时 `controller.abort()` 旧请求并发起新请求。`update(chapterId, { summary, keywords })`（用户编辑）：`validateBrief` 失败 → 400 `VALIDATION_ERROR`，`field='brief'`、`rule=<违反的规则>`；成功写入去首尾空白后的 summary 与整理后的 keywords（Req 5.6、5.9）。
- **pdfExtractionService**：`extract({ buffer, originalName, mimeType })`：`validatePdfUpload` 失败 → 抛 `VALIDATION_ERROR`（含 `limit`）；API Key 未配置 → 抛 `API_KEY_MISSING`，不出站（Req 17.11）；否则调用 `openaiPdfExtractor.extractPdfText`，结果 `trim()` 后为空 → 抛 `ProviderError(other, hint='no_text')`（Req 17.10）；成功返回 `{ text }`。无状态、不触碰 DB、不发 SSE 事件；不持有 Buffer 的任何引用，函数返回后 Buffer 可被回收（Req 17.8）。请求被客户端中途放弃（用户离开表单、关闭页面）时，服务端仍等待 Provider 返回或超时，然后丢弃结果（Req 17.13）。
- **comparisonService**：`onTranscriptSaved(recording)`：若 `recording.script_version !== chapter.script_version` → `compare_status='stale'`；否则 Chapter_Recording 走 `compareChapter`，事务内写 `comparison_results`、更新 `sentence_items`、追加"整章"practice_log；Item_Recording 走 `compareItem`，事务内更新该 `sentence_item`、追加"单句"practice_log。任何异常 → 事务回滚、`compare_status='failed'`，旧状态不变（Req 10.13）。
- **practiceLogService**：追加与查询。
- 所有 service 在状态变化后调用 `events.emit('chapter.changed', { chapterId, reason })`。

### REST API

所有接口前缀 `/api`，JSON 请求/响应；错误统一为：

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "标题长度须为 1 到 100 个字符", "field": "title" } }
```

错误码：`VALIDATION_ERROR`(400；PDF 上传时附 `limit ∈ {extension, contentType, size}`；Brief 编辑时附 `rule ∈ {summary_words, keywords_count, keyword_words, keyword_chars, keyword_duplicate}`)、`NOT_FOUND`(404)、`BUSY`(409，Brief 生成中 / 转写中重复触发)、`API_KEY_MISSING`(409)、`AUDIO_TOO_LARGE`(409，Recording_File 超过 25 MB，附 `sizeBytes` 与 `limitBytes`)、`PROVIDER_ERROR`(502；附 `category ∈ {auth, quota, network, other}` 与可选 `hint ∈ {page_limit, no_text}`)、`STORAGE_ERROR`(500)、`INTERNAL_ERROR`(500)。转写与 Brief 生成是异步的，Provider 的四类错误写入对象状态并通过 SSE 通知，不作为 HTTP 错误返回；Pdf_Extraction 是同步接口，四类错误以 `PROVIDER_ERROR` 直接返回。

| 方法 | 路径 | 请求 | 响应 | 说明 |
|---|---|---|---|---|
| GET | `/api/health` | — | `{ ok: true, apiKeyConfigured }` | Web_UI 启动探测 |
| GET | `/api/settings` | — | `PublicSettings` | Req 3.4 |
| GET | `/api/chapters` | — | `{ chapters: ChapterSummary[] }` | 已按 Req 7.3 排序 |
| POST | `/api/chapters` | `{ title, script }` | `201 ChapterDetail` | 创建后触发 Brief 生成 |
| GET | `/api/chapters/:id` | — | `ChapterDetail` | 一次返回视图所需全部数据 |
| PATCH | `/api/chapters/:id` | `{ title?, tasks?, autoTranscribe? }`；旧 script 编辑兼容 | `ChapterDetail` | 只改设置不重置或请求模型；真实内容变化按当前 Task 编辑规则处理 |
| DELETE | `/api/chapters/:id` | — | `204` | 级联删除行与文件 |
| PUT | `/api/chapters/:id/brief` | `{ summary: string, keywords: string[] }` | `ChapterDetail` | 手动编辑；`validateBrief` 失败 → 400 `VALIDATION_ERROR`（`rule` 指明违反的规则）；Brief 生成中 → 409 BUSY |
| POST | `/api/chapters/:id/brief/regenerate` | — | `202 { briefStatus: 'generating' }` | 生成中 → 409 BUSY；无 Key → 409 API_KEY_MISSING |
| POST | `/api/chapters/:id/recordings` | query: `kind=chapter\|item\|batch`, `itemId?`, `itemIds?`, `durationMs`；body: 原始音频，`Content-Type: audio/webm` 或 `audio/mp4`，上限 200 MB | `201 { recording: Recording, replacedRecordingId }` | 本地先保存为 pending；只有本章已开启自动转写时启动；> 25 MB 仍可本地保存 |
| POST | `/api/recordings/:id/retranscribe` | — | `202 { transcribeStatus: 'transcribing' }` | 指定录音首次手动发送或重新转写；Key／大小检查、转写中 → 409 BUSY |
| POST | `/api/pdf/extract` | `multipart/form-data`，单个字段 `file`（multer `memoryStorage`，`limits.fileSize = 32 MB`，`limits.files = 1`） | `200 { text }` | 同步，服务端对 Provider 60 秒超时；校验失败 400（含 `limit`）；无 Key 409 `API_KEY_MISSING`；Provider 失败 502 `PROVIDER_ERROR`；不写 DB、不发 SSE |
| GET | `/api/recordings/:id/audio` | — | 音频字节，`Content-Type` 来自元数据，支持 `Range` | 只对 DB 中存在的行返回文件（Req 12.1） |
| GET | `/api/events` | — | `text/event-stream` | 见下 |

主要响应结构：

```ts
interface ChapterSummary {
  id: number; title: string; createdAt: string;
  itemCount: number; passedCount: number;
  chapterScore: number | null;          // null → "未比对"
  lastPracticedAt: string | null;       // null → "未练习"
}

interface ChapterDetail {
  chapter: {
    id; title; script; scriptVersion; createdAt; updatedAt;
    autoTranscribe: boolean;             // 每章设置；默认 false
    briefSummary: string;                 // '' = 无概述
    briefKeywords: string[];              // [] = 无关键词；两者皆空 → Web_UI 显示"暂无 Brief"
    briefStatus: 'idle' | 'generating' | 'done' | 'failed' | 'no_api_key';
    briefError: 'auth' | 'quota' | 'network' | 'other' | null;
  };
  items: Array<{
    id; seq; displayText; compareText; passed: boolean; score: number;
    unmatchedWords: string[]; recognizedWords: string[];
    recording: Recording | null;          // 该句的 Item_Recording
  }>;
  chapterRecording: Recording | null;
  comparison: { chapterScore; passedCount; totalCount; createdAt; recordingId } | null;
  practiceLog: PracticeLogEntry[];        // 新→旧
  apiKeyConfigured: boolean;
}

interface Recording {
  id: number; chapterId: number; itemId: number | null; kind: 'chapter' | 'item';
  mimeType: string; durationMs: number; sizeBytes: number; createdAt: string;
  scriptVersion: number;
  transcript: string | null;
  transcribeStatus: 'pending' | 'transcribing' | 'done' | 'failed';
  transcribeError: 'auth' | 'quota' | 'network' | 'other' | 'too_large' | null;   // too_large：文件 > 25 MB，未出站
  compareStatus: 'none' | 'compared' | 'stale' | 'failed';
  audioUrl: string;                       // `/api/recordings/${id}/audio`
}

type PracticeLogEntry =
  | { id; type: 'chapter'; createdAt; chapterScore; passedCount; totalCount; failedItemSeqs: number[] }
  | { id; type: 'item'; createdAt; itemSeq; itemText; passed; score; unmatchedWords: string[] };
```

### 实时事件：SSE 而非轮询

转写耗时 5–60 秒、Brief 生成 2–10 秒，而需求要求状态变化后 1 秒内反映到界面（Req 5.3、6.8、10.10）。两种方案对比：

| | 轮询（每 1 秒 GET） | SSE |
|---|---|---|
| 实现复杂度 | 客户端定时器 + 去重 | 服务端一个事件总线，客户端 `EventSource` 几行 |
| 延迟 | 最多 1 秒 | 毫秒级 |
| 空闲开销 | 持续请求 | 零 |
| 断线恢复 | 天然 | `EventSource` 自动重连；页面刷新即可恢复 |

选 SSE。事件只有一种粗粒度类型，客户端收到后重新 `GET /api/chapters/:id`（本地请求耗时可忽略），避免维护增量同步逻辑：

```
event: chapter.changed
data: {"chapterId":12,"reason":"transcription"}     // reason ∈ brief | recording | transcription | comparison | items | deleted
```

`reason='brief'` 覆盖 Brief 的全部状态变化：开始生成、生成成功（summary 与 keywords 同时更新）、生成失败、用户保存编辑。事件体不携带 Brief 内容，客户端重新 GET 后拿到完整的 `briefSummary`/`briefKeywords`。

服务端每 25 秒发送 `: keep-alive` 注释行；一个浏览器标签只建一条连接。所有状态也都能通过 GET 读到，SSE 只是加速器，不是数据源。

### Web_UI 组件

- **路由**：hash 路由，`#/`（主界面）、`#/new`（新建 Chapter 表单）、`#/chapters/:id`（Chapter 视图）、`#/chapters/:id/items/:itemId`（重练视图）、`#/settings`。
- **api.js**：`request(path, opts)` 用 `AbortController` 设 10 秒超时；失败（连接拒绝、中断、超时）时抛 `ServerUnreachableError`，`app.js` 显示持续可见的"无法连接本地服务"横幅，内含 `npm start`（Req 1.8）。`uploadPdf(file)` 例外地使用 70 秒超时（服务端对 Provider 的 60 秒 + 余量），超时后同样映射为 `ServerUnreachableError`。
- **views/newChapter.js（新建 Chapter 表单，Req 7.1、17）**：标题输入框、Script 文本框、"上传 PDF" 文件控件三者并列；文件控件 `accept="application/pdf,.pdf"`。选择文件后先在浏览器用 `lib/validatePdfFile(file)` 校验扩展名（不区分大小写）、`file.type === 'application/pdf'`、`file.size ≤ 32 MB`，任一失败只显示指出该项限制的提示、不上传；通过后调用 `uploadPdf`，表单进入 `pdf.status = 'extracting'`：显示"PDF 解析中"，禁用文件控件与提交按钮，标题框与 Script 文本框保持可编辑（Req 17.5）。成功：把 `text` 写入 Script 文本框（覆盖原内容，用户可继续编辑），状态回到 `idle`，恢复提交按钮（Req 17.6）。失败：状态 `failed`，显示"PDF 解析失败"与四类错误文案（`PROVIDER_ERROR.category`；`hint='page_limit'` 追加"PDF 不得超过 100 页"，`hint='no_text'` 追加"该 PDF 可能为扫描件或纯图片"），恢复文件控件，不改动标题与文本框（Req 17.9、17.10）；`API_KEY_MISSING` 显示配置 `OPENAI_API_KEY` 并重启的提示（Req 17.11）。提交按钮始终走 `POST /api/chapters`，与粘贴方式完全一致，Pdf_Extraction 本身从不创建 Chapter（Req 17.7）。离开表单时丢弃表单内存状态；进行中的请求结果到达后被忽略（Req 17.13）。
- **views/chapter.js 的 Brief 区域（Req 5.4–5.7、5.9、5.10）**：只读态显示 Brief_Summary 全文与 Brief_Keywords 全部条目（以逐条标签列出）；两者皆空且 `briefStatus ∉ {generating, failed, no_api_key}` 时显示"暂无 Brief"；`generating` 显示"Brief 生成中"并禁用"重新生成 Brief"与编辑保存控件；`failed` 显示"Brief 生成失败"+ 四类文案；`no_api_key` 显示"未配置 API Key"。编辑态有两个多行文本框：Summary 文本框（自由文本）与 Keywords 文本框（**每行一个条目**）；保存前在浏览器用 `lib/briefRules.js`（与服务端 `validateBrief` 同一规则集，纯函数，可在 Node 中测试）预校验，失败时显示具体违反的规则（含上限或违规条目内容）且保留用户输入；通过后 `PUT /api/chapters/:id/brief { summary, keywords }`，服务端再校验一次。"重新生成 Brief"在现有 summary 非空或 keywords 非空时先弹二次确认。
- **能力检测**：`navigator.mediaDevices?.getUserMedia && window.MediaRecorder` 缺失 → 顶部持续横幅，列出缺失能力与受支持浏览器，并把所有"开始录音"/"重练"按钮置为 disabled（Req 1.6）。
- **recorder.js**：
  - `start()`：`getUserMedia({ audio: true })` → `new MediaRecorder(stream, { mimeType })`，mimeType 从 `['audio/webm;codecs=opus','audio/webm','audio/mp4']` 中取第一个 `isTypeSupported` 的；`start(1000)` 每秒收集 chunk；`performance.now()` 记开始时间；每秒刷新时长显示。
  - 30 分钟 `setTimeout` 自动 `stop()` 并提示（Req 4.8）。
  - 监听 `stream.getAudioTracks()[0].onended` 与 `MediaRecorder.onerror` → 结束采集，按正常停止流程处理并提示中断原因（Req 4.9）。
  - `stop()` 返回 `{ blob, mimeType, durationMs }`；`durationMs < 1000` → UI 提示过短、不上传（Req 4.5）。
  - 上传失败时 blob 留在内存，显示"重试上传"（Req 4.10）；离开 Chapter 视图时释放。
  - 录音进行中：全局 `state.recording = true`，所有开始录音/重练按钮与 Player 控件 disabled（Req 4.2、12.9、11.10）。
- **player.js**：单个共享 `HTMLAudioElement`；`play(recordingId)` 切换 `src` 为 `audioUrl`，先把上一个的进度归零（Req 12.5）；暴露 `pause/resume/stop`；`timeupdate` 每秒更新 `mm:ss`；`ended` → 隐藏控件、进度归零；`error` → 该录音旁显示"无法播放"（Req 12.8）。
- **views/**：每个视图是 `render(state) → HTML string` + `bind(root, actions)`；逐句列表用 `<mark class="unmatched">` 高亮未匹配单词（按 `unmatchedWords` 的多重集逐个消费 displayText 中规范化后相同的单词位置，保证重复词只标记被计为未匹配的那些出现）。
- **lib/**（可在 Node 中测试的纯函数）：`sortChapters(summaries)`、`filterItems(items, filter)`、`formatDuration(ms)`、`countWords(text)`、`markUnmatched(displayText, unmatchedWords)`、`validatePdfFile(file)`、`briefRules.js`（`keywordLinesToList(text)`、`validateBrief({ summary, keywords })`，与服务端规则一致）。
- **转写状态文案**：`transcribeError='too_large'` 时在 Recording 旁显示"录音文件过大：实际 X MB，上限 25 MB"；"重新转写"控件保持可用，点击后收到 409 `AUDIO_TOO_LARGE` 并显示相同提示（Req 6.14）。

## Data Models

### SQLite schema（早期节选；当前以 `src/db/schema.sql` 为准）

```sql
CREATE TABLE IF NOT EXISTS chapters (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT    NOT NULL,
  script          TEXT    NOT NULL,
  auto_transcribe INTEGER NOT NULL DEFAULT 0 CHECK (auto_transcribe IN (0,1)),
  script_version  INTEGER NOT NULL DEFAULT 1,
  brief_summary   TEXT    NOT NULL DEFAULT '',    -- Brief_Summary，≤ 60 词
  brief_keywords  TEXT    NOT NULL DEFAULT '[]',  -- Brief_Keywords，JSON string[]，≤ 40 条
  brief_status    TEXT    NOT NULL DEFAULT 'idle'
                  CHECK (brief_status IN ('idle','generating','done','failed','no_api_key')),
  brief_error     TEXT    CHECK (brief_error IN ('auth','quota','network','other')),
  created_at      TEXT    NOT NULL,   -- ISO-8601 UTC
  updated_at      TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS sentence_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id       INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  seq              INTEGER NOT NULL,
  display_text     TEXT    NOT NULL,
  compare_text     TEXT    NOT NULL,
  passed           INTEGER NOT NULL DEFAULT 0,     -- 0/1
  score            INTEGER NOT NULL DEFAULT 0,     -- 0..100
  unmatched_words  TEXT    NOT NULL DEFAULT '[]',  -- JSON string[]
  recognized_words TEXT    NOT NULL DEFAULT '[]',  -- JSON string[]
  updated_at       TEXT    NOT NULL,
  UNIQUE (chapter_id, seq)
);

CREATE TABLE IF NOT EXISTS recordings (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id        INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  item_id           INTEGER REFERENCES sentence_items(id) ON DELETE CASCADE,
  kind              TEXT    NOT NULL CHECK (kind IN ('chapter','item')),
  file_name         TEXT    NOT NULL UNIQUE,       -- 相对 data/recordings/，如 "r_01HZX….webm"
  mime_type         TEXT    NOT NULL,
  duration_ms       INTEGER NOT NULL,
  size_bytes        INTEGER NOT NULL,
  script_version    INTEGER NOT NULL,              -- 创建时 chapter.script_version 的快照
  transcript        TEXT,                          -- NULL = 尚无 Transcript
  transcribe_status TEXT    NOT NULL CHECK (transcribe_status IN ('pending','transcribing','done','failed')),
  transcribe_error  TEXT    CHECK (transcribe_error IN ('auth','quota','network','other','too_large')),
  compare_status    TEXT    NOT NULL DEFAULT 'none'
                    CHECK (compare_status IN ('none','compared','stale','failed')),
  created_at        TEXT    NOT NULL,
  transcribed_at    TEXT,
  CHECK ((kind = 'chapter' AND item_id IS NULL) OR (kind = 'item' AND item_id IS NOT NULL))
);
-- 每个 Chapter 至多一条 Chapter_Recording，每个 Sentence_Item 至多一条 Item_Recording（Req 13.3）
CREATE UNIQUE INDEX IF NOT EXISTS ux_recordings_chapter ON recordings(chapter_id) WHERE kind = 'chapter';
CREATE UNIQUE INDEX IF NOT EXISTS ux_recordings_item    ON recordings(item_id)    WHERE kind = 'item';
CREATE INDEX IF NOT EXISTS ix_recordings_status ON recordings(transcribe_status);

CREATE TABLE IF NOT EXISTS comparison_results (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id    INTEGER NOT NULL UNIQUE REFERENCES chapters(id) ON DELETE CASCADE,
  recording_id  INTEGER NOT NULL UNIQUE REFERENCES recordings(id) ON DELETE CASCADE,
  chapter_score INTEGER NOT NULL,
  passed_count  INTEGER NOT NULL,
  total_count   INTEGER NOT NULL,
  items_json    TEXT    NOT NULL,   -- ItemComparison[] 快照
  created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS practice_log (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id        INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  type              TEXT    NOT NULL CHECK (type IN ('chapter','item')),
  created_at        TEXT    NOT NULL,
  recording_id      INTEGER REFERENCES recordings(id) ON DELETE SET NULL,
  -- type = 'chapter'
  chapter_score     INTEGER,
  passed_count      INTEGER,
  total_count       INTEGER,
  failed_item_seqs  TEXT,            -- JSON number[]
  -- type = 'item'（快照，不依赖 sentence_items 行存活，Req 14.8）
  item_seq          INTEGER,
  item_text         TEXT,
  item_passed       INTEGER,
  item_score        INTEGER,
  unmatched_words   TEXT             -- JSON string[]
);
CREATE INDEX IF NOT EXISTS ix_practice_log_chapter_time ON practice_log(chapter_id, created_at DESC);
```

设计要点：

- **Brief 拆为两列**：`brief_summary`（文本）与 `brief_keywords`（JSON 数组）分别保存，对应转写请求的 `prompt` 与 `keywords[]` 两个字段；DAO 读出时 `JSON.parse`，写入时 `JSON.stringify`。生成成功、用户编辑保存都在同一事务里同时覆盖两列（Req 5.3、5.6、5.7）。
- **Transcript 作为 `recordings.transcript` 列**而不是独立表：需求规定每条 Recording 至多一个 Transcript（Req 6.8），1:1 关系无需另一张表；删除 Recording 自然删除 Transcript。
- **`comparison_results.chapter_id UNIQUE`**：每个 Chapter 只有一个当前 Comparison_Result（Req 10.11、13.2）。`items_json` 是整章比对那一刻的快照；`sentence_items` 保存"当前状态"（可被后续单句重练覆盖，Req 11.5）。界面逐句列表读 `sentence_items`，顶部 Chapter_Score 与时间读 `comparison_results`（Req 11.12）。
- **`script_version`**：Chapter 每次保存 Script 自增；Recording 创建时拍快照。Transcript 到达时两者不等即判为 stale（Req 10.14）。Brief 生成任务同样携带该版本号（Req 5.11）。
- **`practice_log` 的单句记录存快照字段**（`item_seq`、`item_text`、`item_score`…），Script 修改重建 `sentence_items` 后记录仍完整可读（Req 14.8）；`recording_id ON DELETE SET NULL` 使旧录音删除后记录保留但不再有回放控件（Req 13.5）。
- 时间全部存 ISO-8601 UTC 字符串，排序用字符串比较即可。
- Chapter 列表排序在 SQL 中完成：

```sql
SELECT c.*, (SELECT MAX(created_at) FROM practice_log p WHERE p.chapter_id = c.id) AS last_practiced_at, ...
FROM chapters c
ORDER BY (last_practiced_at IS NULL) ASC, last_practiced_at DESC, c.created_at DESC;
```

### 文件布局

```
data/
├── trainer.sqlite          (+ trainer.sqlite-wal, trainer.sqlite-shm)
└── recordings/
    ├── r_<ulid>.webm       # Chrome/Edge/Firefox
    └── r_<ulid>.m4a        # Safari (audio/mp4)
```

文件名由服务端生成（`r_` + 时间排序的随机 ID + 扩展名），不使用任何客户端输入，无路径遍历风险。

## Algorithms and Provider Integration

### 关键算法

#### Sentence_Splitter（Req 8）

```
isDiscardedLine(line):                         // Req 8.6 丢弃规则，供 splitScript 与 referenceText 共用
  t = line.trim()
  if t == '' return true                       // 空行 / 仅空白行
  speaker = matchSpeakerTag(t)
  return speaker != null && t.slice(speaker.length).trim() == ''   // 仅说话人标记的行，如 "Lindsay:"

splitScript(script):
  lines = script.split(/\r?\n/)
  items = []
  for line in lines:
    if isDiscardedLine(line) continue          // 丢弃，不并入相邻行
    line = line.trim()
    speaker = matchSpeakerTag(line)            // 见下
    segments = splitLineIntoSentences(line)    // 在原行上切，display 含 speaker
    for (k, seg) in segments:
      display = seg.trim()
      compare = (k == 0 && speaker) ? display.slice(speaker.length).trim() : display
      if compare == '' continue                // 防御：理论上不会发生，因为被丢弃行已在上面过滤
      items.push({ seq: items.length + 1, displayText: display, compareText: compare })
  return items

referenceText(script):                         // Req 8.4 的"参考文本"，仅测试使用
  return script.split(/\r?\n/).filter(l => !isDiscardedLine(l)).join('\n')
```

- **说话人标记**：`^((?:[^\s:.!?]+)(?:[ \t]+[^\s:.!?]+){0,2}):(?=\s|$)`，且捕获组长度 ≤ 30。即行首 1–3 个不含空白/冒号/句末标点的词，紧跟 `:`。匹配到的标记（含冒号及其后空白）只从 `compareText` 剔除（Req 8.5）。
- **仅含说话人标记的行**（如播客稿里换行后独立成行的 `Lindsay:`）整体丢弃：不生成 Sentence_Item，标记也不附加到下一行的 Sentence_Item 上，下一行按普通行处理（Req 8.6）。这样做的原因是：这类标记不是用户要朗读的内容，并入下一行会让该行的 `displayText` 带上一个它原本没有的前缀。
- **Round-trip 保证（Req 8.4）**：`normalize(items.map(displayText).join(' ')) === normalize(referenceText(script))`。切句只在空白处断开、只 `trim` 首尾空白，`referenceText` 又恰好删除了全部被丢弃的行，因此两侧经 Normalizer 合并空白后逐字符相同。
- **句末边界**：扫描位置 `i`，`line[i] ∈ {'.', '?', '!'}`，向后跳过任意数量的右引号/右括号 `"'”’)]»`，到达的位置是空白或行尾 → 候选边界。
- **句点例外**（Req 8.2），仅对 `.`：
  - (a) 以该 `.` 结尾的 token（从上一个空白之后到 `.`，含）转小写后在缩写集合 `{mr., mrs., ms., dr., prof., sr., jr., st., vs., etc., e.g., i.e., a.m., p.m., u.s., u.k.}` 中；
  - (b) 前后都是数字（`3.5`）——此时后面不是空白，本来就不是边界，显式列出便于测试；
  - (c) 前一个字符是单个大写字母，且其前一个字符是行首、空白或 `.`（`J. K. Rowling`）。
- 省略号 `...`：最后一个 `.` 后跟空白时视为边界——这是需求 8.1 的直接推论，不做特判。
- 复杂度 O(n)，100,000 字符远低于 1 秒（Req 8.7）。

#### Normalizer（Req 9）

按 Req 9.7 规定顺序：

```
normalize(text):
  t = text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')   // 1. 引号与撇号统一（Req 9.3）
  t = t.toLowerCase()                                                            // 2. 小写（含变音符号，Req 9.1）
  t = expandEquivalents(t, EQUIVALENCE_INDEX)                                    // 3. 等价形式展开（Req 9.5）
  t = stripPunctuation(t)                                                        // 4. 标点 → 空格，保留词内 ' 与 -（Req 9.2）
  t = t.replace(/[\s\u00A0]+/g, ' ').trim()                                      // 5. 空白合并与首尾去除（Req 9.4）
  return t
```

- **stripPunctuation**：对每个 `\p{P}` 字符，若它是 `'` 或 `-` 且左右相邻字符都是 `\p{L}` 或 `\p{N}`，保留；否则替换为空格。实现为逐字符扫描。
- `\p{S}`（`$`、`%`、`&`）不是标点类别，按 Req 9.2 不处理，会留在单词内。

##### Equivalence_Table（`src/core/equivalenceTable.js`，Req 9.10、9.11）

单个源文件，导出 `EQUIVALENCE_ROWS: Array<{ surface, canonical }>`。用户在数组里新增一行即可扩展，Normalizer 其余代码不变。四类内容及最低覆盖：

| 类别 | 规范形式 | 最低条目 | 说明 |
|---|---|---|---|
| (a) 缩略形式 | 完整展开 | `i'm→i am`、`you're→you are`、`it's→it is`、`that's→that is`、`don't→do not`、`can't→cannot`、`won't→will not`、`i've→i have`、`i'll→i will`、`i'd→i would`、`let's→let us`、`gonna→going to`、`wanna→want to`、`gotta→got to`、`'cause→because`、`kinda→kind of`、`lemme→let me`、`gimme→give me`、`y'all→you all`、`ain't→is not`，以及常见人称 × be/have/will/would/not 的其余组合（与早期草稿的缩略表相同） | 多义缩略（`it's`、`he's`、`i'd`）只保留一个展开；Script 与 Transcript 两侧用同一张表，比对结果一致 |
| (b) 数词 | 阿拉伯数字 | `zero`…`twenty`→`0`…`20`；`twenty one`/`twenty-one`→`21` … `ninety nine`/`ninety-nine`→`99`（每个 21–99 的数各两行）；`hundred`→`100`、`one hundred`→`100`、`thousand`→`1000`、`million`→`1000000` | 表外数词（`one hundred twenty three`、`two hundred`、`2.5`）原样保留，见下文"数词连串守卫" |
| (c) 英式/美式拼写 | 美式拼写 | `colour→color`、`favourite→favorite`、`realise→realize`、`realised→realized`、`centre→center`、`theatre→theater`、`travelling→traveling`、`honour→honor`、`neighbour→neighbor`、`organise→organize`、`programme→program`、`grey→gray` | 表外词不做英美转换（Req 9.9） |
| (d) 口语变体 | 统一拼写 | `ok→okay`、`okay→okay`、`yep→yeah`、`ya→yeah`、`yeah→yeah`、`'em→them`、`till→until`、`'til→until`、`alright→all right` | — |

行格式约束（启动时校验）：`surface` 全小写、只含 `[\p{L}\p{N}' -]`、按单个空格切分不超过 3 个单词、不以空格开头或结尾；`canonical` 只含 `[\p{L}\p{N} ]`（无撇号、无连字符、无其他标点，保证不会被 stripPunctuation 改动）。

**闭包**：对表中每个 `canonical`，`expandEquivalents(canonical) === canonical`，并且 `canonical` 按空格切出的每个单词单独作为输入也映射到自身。满足方式有两种，校验时都接受：该词不是任何行的 `surface`（隐式不动点，如 `25`、`color`、`because`），或存在 `surface === canonical` 的显式行（如 `okay→okay`、`yeah→yeah`）。闭包 + 规范形式无标点 + 全小写，三者合起来保证 `normalize` 的输出再经 `normalize` 不变，这是 Req 9.6 幂等性成立的前提。

**启动校验** `validateEquivalenceTable(rows)`（Req 9.11）：逐行检查 (1) `surface` 唯一；(2) `surface`/`canonical` 满足上面的格式约束；(3) 闭包；(4) `normalize(canonical) === canonical`。任一违规 → `server.js` 在 stderr 打印 `equivalenceTable.js: row N (surface "…"): <原因>`（每条违规一行）并以退出码 1 退出。`core/` 的属性测试同样调用这个函数（Property 28）。

##### expandEquivalents（Req 9.5）

```
expandEquivalents(text, index):           // text 已统一引号并小写
  tokens = text.split(/(\s+)/)            // 保留空白片段，便于原样拼回
  words  = tokens 中的非空白片段，每个拆成 { prefix, core, suffix }
           prefix = 开头连续的 \p{P} 字符；suffix = 结尾连续的 \p{P} 字符；core = 其余
           若 prefix 以 "'" 结尾，则 coreAlt = "'" + core（覆盖 'cause / 'em / 'til，Req 9.5"表层形式自身首尾的撇号不视为边界"）
  i = 0
  while i < words.length:
    matched = false
    for n in [index.maxWords .. 1]:                      // 先试 3 词，再 2 词，再 1 词 → 字符数最多者优先
      if i + n > words.length: continue
      // 多词匹配要求中间无标点：words[i].suffix、words[i+1..i+n-1].prefix/suffix（除最后一个的 suffix）都为空
      if n > 1 and interiorHasPunctuation(words[i .. i+n-1]): continue
      key = join(' ', core of words[i .. i+n-1])        // 第一个词可用 coreAlt 再试一次
      if key in index and passesNumberRunGuard(words, i, n, index):
        把 words[i].core 替换为 index[key]，保留 words[i].prefix 与 words[i+n-1].suffix，
        删除 words[i+1 .. i+n-1]（及其间的空白片段）
        i += n; matched = true; break
    if not matched: i += 1
  return 拼回 tokens
```

- 边界定义与 Req 9.5 一致：匹配片段两侧只能是空白、文本边界或 `\p{P}` 字符；紧贴的标点保留在原位（`"i'm,"` → `"i am,"`，`"(twenty five)"` → `"(25)"`）。
- 同一起点有多行可匹配时，词数更多者字符数必然更多，所以"先试 3 词再 2 词再 1 词"即实现"表层形式字符数最多的一行优先"（Req 9.5）。
- **数词连串守卫** `passesNumberRunGuard`：Req 9.10(b) 要求 `one hundred twenty three` 这类表外数词**整体原样保留**，但按上面的贪心匹配它会被切成 `100 23`。守卫规则：从位置 `i` 向两侧扩展，取出由数词类表层单词（`zero`…`ninety`、`hundred`、`thousand`、`million`、`one`…）连续组成、彼此之间无标点的最长连串；若该连串**整体**等于表中某一行的 `surface`，允许替换；否则整个连串跳过、不替换。于是 `twenty five` → `25`、`hundred` → `100`、`one hundred` → `100`，而 `one hundred twenty three`、`two hundred`、`twenty five thousand` 原样保留。守卫只影响 (b) 类行，其余三类不受影响。守卫不破坏幂等性：替换后的输出是数字，不再属于数词类单词。
- 对照表之外的任何形式不做替换（Req 9.9）；撇号与连字符位于词内时在第 4 步被保留（`well-known`、`o'clock`）。

#### Aligner — LCS 顺序对齐（Req 10.2）

输入：Script 单词序列 `S`（n 个）、Transcript 单词序列 `T`（m 个）。

1. 构造后缀 LCS 表 `L[i][j]` = `LCS(S[i..], T[j..])`，`Uint16Array((n+1)*(m+1))`，从右下向左上填表。
2. 前向回溯，产生匹配对：

```
i = 0; j = 0; pairs = []
while i < n and j < m:
  if S[i] == T[j] and L[i][j] == 1 + L[i+1][j+1]:   pairs.push([i, j]); i++; j++
  else if L[i][j] == L[i+1][j]:                      i++        // 跳过 S[i]，让 T[j] 留给后面的 S
  else:                                              j++        // 跳过 T[j]
```

- `pairs.length` 等于 LCS 长度（每一步都保持 `L[i][j]` 不变量）。
- 决胜规则（Req 10.2 d）："在所有最大匹配中，按 S 顺序逐对比较，T 位置最靠前者"等价于 T 位置序列的字典序最小。上面的回溯在"匹配可保持最优"时立即匹配（得到当前最小的 T 位置），在无法匹配时优先跳过 S 而不是 T（保留更靠前的 T 位置给后面的 S 单词），因此产出字典序最小的 T 位置序列。属性测试会用小规模穷举验证。
- 内存与时间：完整后缀表 `(n+1)(m+1)×2` 字节。Transcript 一侧受 30 分钟录音上限约束（Req 4.8），按正常语速约 150 词/分钟，上限约 4,500 词；用户能在 30 分钟内读完的 Script 也在同一量级。因此实际最坏情形约 4,500 × 4,500 词 ≈ **40 MB**、约 2×10⁷ 次比较，桌面环境远低于 1 秒。即便 Script 达到 50,000 字符上限（约 9,000 词）、Transcript 4,500 词，也只有约 80 MB，仍在 Req 10.1 的 3 秒预算内。**v1 保留完整表，不做 Hirschberg 等线性空间变体**（已确认）：完整表让前向回溯与决胜规则的实现和属性验证都最直接，而上面的界说明没有内存压力。

#### Comparator — 逐句归因与评分（Req 10.3–10.9、10.12、11.5）

```
compareChapter(items, transcript):
  words_k = tokenize(items[k].compareText)       // 每句单词
  S = concat(words_k); offsets[k] = 起始下标      // 句 k 占 S[offsets[k], offsets[k+1])
  T = tokenize(transcript)
  pairs = alignWords(S, T); matchedS = Set(pairs.s); matchedT = Set(pairs.t)
  for each k:
    range = [a, b) = [offsets[k], offsets[k+1])
    total = b - a
    if total == 0: passed=true, score=100, unmatched=[], recognized=[]; continue   // Req 10.9
    unmatched  = [S[i] for i in range if i ∉ matchedS]                             // 保序、重复逐个记录
    matched    = total - unmatched.length
    passed     = unmatched.length == 0
    score      = sentenceScore(matched, total)
    // 未匹配转写词单一归因（Req 10.4）
    // 每个未匹配 T[t] 归右侧下一个匹配词所属句；尾部归最后匹配词所属句。
    // 全文无匹配时归第一条非零词句；零词句列表始终为空。
    recognized = extrasAssignedToSentence(k)                                    // 保 T 顺序
  chapterScore = chapterScore(items)
```

- 空 Transcript（Req 10.12）不需特判：`T=[]` → 无匹配对 → 所有 `total>0` 的句子 `matched=0`、`score=0`、`unmatched=全部单词`、`recognized=[]`、`chapterScore=0`（或全部 `total=0` 时 100）。
- T 中未匹配的单词只会出现在 `recognized`，每个位置至多归属一句。它们不进入扣分公式；插入额外词不会降低总匹配数与章节分。但重复词可能使全局 LCS 选择另一句作为匹配归属，单句分数不保证单调。
- `compareItem(item, transcript)` 等价于 `compareChapter([item], transcript).items[0]`，复用同一实现（Req 11.5）。

#### 评分（Req 10.6–10.9）

```
sentenceScore(matched, total):
  if total == 0 or matched == total: return 100
  if matched == 0:                   return 0
  return clamp(Math.round(100 * matched / total), 1, 99)      // JS Math.round 对 .5 向上取整

chapterScore(items):                 // items: {matched, total, passed}
  sumT = Σ total; sumM = Σ matched
  if sumT == 0 or items.every(passed): return 100
  if sumM == 0:                        return 0
  return clamp(Math.round(100 * sumM / sumT), 1, 99)
```

`score == 100 ⇔ passed`、`score == 0 ⇔ total > 0 ∧ matched == 0`（Req 10.7）、`chapterScore == 100 ⇔ 全部通过`（Req 10.8）由上述分支直接保证。

#### Brief 生成请求（Req 5.1、5.2、5.8）

`POST {CHAT_URL}`，`Authorization: Bearer <key>`，body（由 `buildBriefRequestBody` 构造）：

```json
{
  "model": "<CHAT_MODEL>",
  "temperature": 0.2,
  "max_tokens": 600,
  "response_format": { "type": "json_object" },
  "messages": [
    { "role": "system", "content": "<BRIEF_SYSTEM_PROMPT>" },
    { "role": "user",   "content": "TRANSCRIPT:\n\n<完整 Script>" }
  ]
}
```

`response_format: { type: "json_object" }` 让 Chat_Provider 保证输出是合法 JSON 对象；`gpt-4o-mini` 支持该选项。`BRIEF_SYSTEM_PROMPT`（原文，存放于 `briefService.js` 常量）：

```
You prepare a short background note for a speech-recognition engine. The engine will use it as a hint before transcribing a learner who reads the transcript aloud. The engine must NOT see the transcript itself, so never copy sentences from it.

Return a single JSON object and nothing else, with exactly these two keys:

{
  "summary": string,
  "keywords": string[]
}

Rules for "summary":
- One or two English sentences describing the topic of the transcript in general terms.
- At most 60 words in total.
- Do not copy, quote, or closely paraphrase any complete sentence from the transcript.

Rules for "keywords":
- Proper nouns, personal names, place names, brand or product names, and uncommon words that appear in the transcript and that a speech-recognition engine might misspell.
- Spell each entry exactly as it appears in the transcript (same capitalization and punctuation).
- Each entry is 1 to 4 words, on a single line, with no "<", ">", or line breaks.
- At most 40 entries. No duplicates (case-insensitive). Use an empty array if there are none.

Do not add any other keys, headings, markdown, explanations, or commentary. Write in English only.
```

响应处理（Req 5.3、5.5、5.11）：取 `choices[0].message.content` → `sanitizeBrief(rawText)`；写入前校验 `chapter.script_version === job.scriptVersion`（不一致则丢弃）；`ok:false` → `failed/other`、现有 Brief 不变。

##### sanitizeBrief（`src/core/briefText.js`，Req 5.3）

```
sanitizeBrief(raw):
  obj = tryParseJson(raw)                       // 1. JSON.parse(raw.trim())
        ?? tryParseJson(firstBraceBlock(raw))   // 2. 回退：取 raw 中第一个 "{" 到与之配对的最后一个 "}" 的子串再解析
  if obj 不是对象 return { ok: false, reason: 'unparsable' }

  summary = typeof obj.summary == 'string' ? obj.summary.trim() : ''
  if countWords(summary) > 60: summary = truncateWords(summary, 60)       // 单词边界截断，不含半个单词

  rawKw = Array.isArray(obj.keywords) ? obj.keywords : []
  seen = Set(); keywords = []
  for k in rawKw:
    if typeof k != 'string' continue
    k = k.trim()
    if k == '' continue
    if /[<>\r\n]/.test(k) continue
    n = countWords(k); if n < 1 or n > 4 continue
    key = k.toLowerCase(); if seen.has(key) continue
    seen.add(key); keywords.push(k)             // 保留首次出现的条目（含其原始大小写）
    if keywords.length == 40 break
  if summary == '' and keywords.length == 0 return { ok: false, reason: 'empty' }
  return { ok: true, brief: { summary, keywords } }
```

- `sanitizeBrief` 的输出总是满足 Brief 不变量（summary ≤ 60 词；keywords ≤ 40 条、每条 1–4 词、不含 `<`/`>`/CR/LF、忽略大小写互不相同），且对 `JSON.stringify(brief)` 再次执行结果不变（Property 3）。
- `validateBrief({ summary, keywords })`（用户编辑保存，Req 5.9）用**同一组阈值**但**只校验不修正**：summary 去首尾空白后超过 60 词 → `rule='summary_words'`；keywords 超过 40 条 → `keywords_count`；某条词数不在 1–4 → `keyword_words`（message 含该条目）；某条含 `<` 或 `>` → `keyword_chars`（含该条目）；两条忽略大小写相同 → `keyword_duplicate`（含该条目）。通过时 `value.summary` 为去首尾空白后的文本（允许空）、`value.keywords` 为各条去首尾空白后的列表（允许空）。Web_UI 已在提交前把多行文本框转换为列表（去各行首尾空白、删空行），因此服务端不会收到含 CR/LF 的条目；若收到，按 `keyword_chars` 拒绝。

#### 转写请求（Req 6.1–6.6、6.14）

发送前守卫：`audio.byteLength > 25 × 1024 × 1024` → 不出站，Recording 置 `failed/too_large`（Req 6.14）。

`POST {TRANSCRIBE_URL}`，`Authorization: Bearer <key>`，`multipart/form-data`（由全局 `FormData` 构造，`buildTranscriptionForm`）：

| 字段 | 值 | 何时出现 |
|---|---|---|
| `file` | `new Blob([bytes], { type: mimeType })`，文件名 `recording.webm` / `recording.m4a` | 总是 |
| `model` | `TRANSCRIBE_MODEL`（默认 `gpt-transcribe`） | 总是 |
| `languages[]` | 单个值 `en`（`form.append('languages[]', 'en')`）；**不发送单数 `language`** | 总是 |
| `prompt` | `brief.summary` 原样（不截断） | `brief.summary !== ''` 且 `omitPrompt === false` |
| `keywords[]` | `brief.keywords` 每个条目一次 `form.append('keywords[]', entry)` | `brief.keywords.length > 0` |

不添加其他任何字段（不设 `response_format`，使用默认 JSON `{ text }`；不传 `temperature`、`timestamp_granularities`）。两种省略情况下都不以 Script 或其他文本代替（Req 6.2）；表单里出现的全部文本值只会是 `"en"`、模型名、Brief_Summary 本身或某个 Brief_Keywords 条目（Req 6.3，Property 4）。响应中除 `text` 以外的字段（含 `languages`、置信度、时间戳）一律忽略（Req 16.5）。`text` 去空白后为空也作为 Transcript 保存（Req 6.11）。

**提示过长的一次重试（Req 6.5）**：

```
transcribe(args):
  try: return await post(buildTranscriptionForm(args))
  catch (err):
    if err is ProviderError and err.hint == 'prompt_too_long' and args.brief.summary != '':
      try: return await post(buildTranscriptionForm({ ...args, omitPrompt: true }))   // 保留 keywords[]
      catch (err2): throw err2.hint == 'prompt_too_long' ? withCategory(err2, 'other') : err2
    throw err
```

Brief_Summary ≤ 60 词由 Requirement 5 保证，正常情况下不会触发；该路径只是对 Provider 侧限制变化的兜底。重试仍失败时不再自动重试，Recording 按 `failed/<类别>` 处理，Web_UI 提供"重新转写"。

#### Pdf_Extraction 请求（Req 17.3、17.4、17.12）

`POST {CHAT_URL}`，`Authorization: Bearer <key>`，JSON body（由 `buildPdfExtractionBody` 构造）：

```json
{
  "model": "<CHAT_MODEL>",
  "temperature": 0,
  "messages": [
    {
      "role": "user",
      "content": [
        { "type": "file", "file": { "filename": "<原文件名，仅用于请求>", "file_data": "data:application/pdf;base64,<PDF 字节的 base64>" } },
        { "type": "text", "text": "<PDF_EXTRACTION_PROMPT>" }
      ]
    }
  ]
}
```

`PDF_EXTRACTION_PROMPT`（原文，存放于 `openaiPdfExtractor.js` 常量）：

```
This PDF is the transcript of a podcast episode. Extract the spoken transcript text from it.

Rules:
- Output the transcript text verbatim, word for word, exactly as it appears in the PDF. Do not correct, rephrase, shorten, or complete anything.
- Keep speaker labels (for example "Lindsay:" or "Host 1:") exactly as written, and keep the original line breaks between turns and paragraphs.
- Skip anything that is clearly not part of the conversation: page headers, page footers, page numbers, website URLs repeated on every page, advertisements, and promotional blurbs.
- Do not add a title, headings, summaries, translations, comments, notes, markdown, or any explanation. Output only the transcript text.
- If the PDF contains no extractable transcript text, output nothing.
```

要点：

- 请求体中除 `model`、`temperature` 与上述两个内容部分外没有其他字段；文本部分只有指令常量，不包含标题、已有 Chapter 数据或任何此前请求/响应的标识（Req 17.12，Property 30）。
- `filename` 只用于请求体，不写入 Local_DB、`data/` 或日志；`file_data` 由内存 Buffer 即时编码，编码后的字符串与 Buffer 一样随请求结束释放（Req 17.8）。
- 不设置 `max_tokens`，让模型完整输出（一期 100 页以内的台词本通常在模型输出上限内；若被截断，用户仍可在文本框中补齐）。
- 响应处理：`choices[0].message.content` 去除首尾空白；非空 → `200 { text }`；空 → `PROVIDER_ERROR(other, hint='no_text')`（Req 17.10）。
- **100 页上限的落实**：不引入 PDF 解析库，因此本机不数页数。Chat_Provider 对超过其页数限制的文件返回 4xx 错误，`classify` 在状态码为 400 且错误消息匹配 `/page/i` 时标记 `hint='page_limit'`，映射为 `other` 类别，Web_UI 文案追加"PDF 不得超过 100 页"（Req 17.2）。扩展名、内容类型与 32 MB 大小三项在浏览器与 Local_Server 各校验一次（multer `limits.fileSize` 兜底，超限返回 400 `limit='size'`）。

### 错误类别映射（Req 5.5、6.9、17.9）

`providerError.js` 的 `classify(err | response)`，三个 Provider 调用共用：

| 来源 | 类别 | Web_UI 文案要点 |
|---|---|---|
| HTTP 401、403 | `auth` | API Key 无效或无权限，检查 `.env` 中 `OPENAI_API_KEY` 后重启 |
| HTTP 429（含 `insufficient_quota` 与 rate limit） | `quota` | 配额不足或请求过于频繁 |
| `fetch` 抛 `TypeError`（ECONNREFUSED/ENOTFOUND/证书错误）、`AbortError`（60 秒超时） | `network` | 网络不可达或超时，检查网络后"重新转写"/"重新生成"/"重新上传 PDF" |
| 其他状态码、JSON 解析失败、响应缺少 `text`/`content`、Brief 返回内容无法解析为 `{summary, keywords}` 或两者皆空（`sanitizeBrief` 返回 `ok:false`） | `other` | 服务返回了无法处理的响应 |
| HTTP 400 且错误消息同时匹配 `/prompt/i` 与 `/(too long\|length\|token\|limit\|exceed)/i`（仅转写） | `other`，`hint='prompt_too_long'` | **不直接展示**：Transcriber 捕获后立即发起省略 `prompt` 的一次重试（Req 6.5）；重试再次得到该 hint 时作为 `other` 展示 |
| HTTP 400 且错误消息提及页数（仅 Pdf_Extraction） | `other`，`hint='page_limit'` | PDF 不得超过 100 页 |
| Pdf_Extraction 返回成功但文本为空 | `other`，`hint='no_text'` | 该 PDF 可能为扫描件或纯图片，不含可提取文字（Req 17.10） |
| API Key 未配置（本地判定，不发请求） | `auth` | 提示配置 `OPENAI_API_KEY` 并重启（Req 6.12）；Brief 侧用 `brief_status='no_api_key'`（Req 5.10）；Pdf_Extraction 侧返回 409 `API_KEY_MISSING`（Req 17.11） |
| Recording_File > 25 MB（本地判定，不发请求，仅转写） | `too_large`（`transcribe_error` 专用值，不属于四类） | 录音文件过大：实际 X MB，上限 25 MB；"重新转写"可点但返回 409 `AUDIO_TOO_LARGE` 并显示相同提示（Req 6.14） |

所有写入日志或响应的错误文本先经 `redactSecret(text, apiKey)`：若 `apiKey` 非空，把文本中每个出现的 `apiKey` 替换为 `***`。

### 启动顺序（`src/server.js`）

实现补充（2026-11-19）：配置和词表校验通过后，先使用 `node:http` 在回环地址预占端口，再初始化数据库和运行 sweep，最后把 Express app 接到已监听的 server。初始化期间返回 503，任一失败均关闭监听。这样重复启动遇到 `EADDRINUSE` 时不会先修改正在运行的服务数据。以下原图中的端口占用检查因此提前到存储操作之前。

```mermaid
flowchart TD
  A[加载 .env（缺失则跳过）] --> B[loadSettings]
  B -->|错误| B1[stderr: 变量名 + 原因<br/>exit 1]
  B --> B2[validateEquivalenceTable<br/>唯一性 + 格式 + 闭包]
  B2 -->|违规| B3[stderr: 每条违规的行号 + surface + 原因<br/>exit 1]
  B2 --> C[确保 data/ 与 data/recordings/ 存在]
  C -->|EACCES 等| C1[stderr: 路径 + 原因 + SETUP.md (f)<br/>exit 1]
  C --> D[打开 trainer.sqlite<br/>PRAGMA + 建表 + integrity_check]
  D -->|无法打开/非 SQLite| D1[stderr: 路径 + 原因<br/>不删不建 exit 1]
  D --> E[sweep：孤儿文件/行、transcribing→failed、generating→failed<br/>stdout 打印计数]
  E --> F{API Key 已配置?}
  F -->|否| F1[stdout 警告：OPENAI_API_KEY 未配置，见 docs/SETUP.md (e)]
  F -->|是| G
  F1 --> G[app.listen 127.0.0.1:PORT]
  G -->|EADDRINUSE| G1[stderr: 端口 PORT 被占用，可通过 PORT 变量更改<br/>exit 1]
  G --> H[stdout: http://127.0.0.1:PORT]
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

以下属性均针对 `src/core/`、`src/config.js`、`src/providers/` 中的纯函数，以及少数以临时目录 + 真实 SQLite 运行的服务层操作。每条属性对应一个 fast-check 测试，≥100 次迭代。

### Property 1: Settings 解析——默认值、去空白与非法值拒绝

*For any* 环境变量映射（每个变量随机缺失、为空、为合法值或为非法值，API Key 随机包裹空白）：缺失或为空的非 Key 项取表中默认值；`apiKey` 等于原值去首尾空白，去空白后为空则 `apiKeyConfigured=false`；`TRANSCRIBE_URL`/`CHAT_URL` 不是含协议与主机的 URL 或 `PORT` 不是 1–65535 整数时返回 `ok:false` 且 `errors` 中含该变量名；全部合法时 `ok:true`。

**Validates: Requirements 3.1, 3.7**

### Property 2: API Key 从不出现在对外文本中

*For any* 长度 ≥ 8 的 API Key 字符串与任意前后缀文本，`redactSecret(prefix + key + suffix, key)` 不包含 `key`；`JSON.stringify(publicSettings(settings))` 不包含 `key`。

**Validates: Requirements 3.2**

### Property 3: sanitizeBrief 输出满足 Brief 不变量、幂等，且 validateBrief 与之一致

*For any* Chat_Provider 返回文本 `raw`（生成器：合法 JSON `{summary, keywords}`，其中 summary 为 0–200 个随机单词、keywords 为 0–80 个随机条目——条目可为空、含 `<`/`>`/CR/LF、含 0–8 个单词、与其他条目仅大小写不同；JSON 前后可包裹随机 markdown 代码围栏或说明文字；以及完全不含 `{` 的随机文本、`summary` 为非字符串、`keywords` 为非数组的变体）：若 `sanitizeBrief(raw)` 返回 `ok:true`，则 `brief` 满足 `countWords(summary) ≤ 60`、`summary === summary.trim()`、`keywords.length ≤ 40`、每条 `k === k.trim()` 且 `1 ≤ countWords(k) ≤ 4` 且不匹配 `/[<>\r\n]/`、任意两条 `toLowerCase()` 后不同，且 `summary !== '' ∨ keywords.length > 0`；`summary` 的单词序列是原 `summary` 单词序列的前缀；`keywords` 是原数组中（去首尾空白后）合法条目按首次出现保留的子序列；`sanitizeBrief(JSON.stringify(brief))` 深度等于 `{ ok: true, brief }`（幂等）；`validateBrief(brief).ok === true`。若返回 `ok:false`，则 `raw` 无法解析出对象（`unparsable`）或解析后整理结果两者皆空（`empty`）。*For any* 直接构造的 `{ summary, keywords }`：`validateBrief` 返回 `ok:false` 当且仅当至少违反五条规则之一，且 `rule` 等于按 `summary_words → keywords_count → keyword_words → keyword_chars → keyword_duplicate` 顺序首个被违反的规则，`message` 含对应上限数字或违规条目文本。

**Validates: Requirements 5.3, 5.9**

### Property 4: 转写请求字段白名单

*For any* 随机 Chapter 数据（标题、Script、Sentence_Item 列表、旧 Transcript、Comparison_Result）、随机合法 Brief（summary 随机为空或 1–60 词；keywords 随机为空或 1–40 条）、随机 Settings 与 `omitPrompt ∈ {false, true}`，`form = buildTranscriptionForm(...)` 满足：字段名集合 ⊆ `{file, model, languages[], prompt, keywords[]}` 且恒含 `file`、`model`、`languages[]`；不含字段 `language`（单数）；`languages[]` 恰有 1 个值 `"en"`；`model` 恰有 1 个值 `settings.transcribeModel`；`keywords[]` 的值序列与 `brief.keywords` 逐条相等（顺序与内容）；`prompt` 若存在则值恰为 `brief.summary`；每一个非 `file` 字段的值 ∈ `{"en", settings.transcribeModel, brief.summary} ∪ brief.keywords`；没有任何字段值等于或包含 Script 原文、任何 Sentence_Item 的 displayText/compareText、标题、旧 Transcript 或 Comparison_Result 中的任何未匹配/识别单词列表文本（当这些文本非空且不是 `brief.summary` 或某个关键词的子串时）。

**Validates: Requirements 6.2, 6.3**

### Property 5: prompt 与 keywords[] 的省略规则

*For any* 合法 Brief（summary 随机为空字符串或非空；keywords 随机为空列表或非空）与 `omitPrompt ∈ {false, true}`：`buildTranscriptionForm` 产出的表单 `has('prompt')` 当且仅当 `brief.summary !== '' ∧ omitPrompt === false`；`has('keywords[]')` 当且仅当 `brief.keywords.length > 0`（与 `omitPrompt` 无关）；两者都省略时表单字段恰为 `{file, model, languages[]}`，没有任何字段以 Script、Sentence_Item 文本或其他内容代替。另 *for any* 首次请求被 fake Provider 以 `hint='prompt_too_long'` 拒绝的场景（summary 非空）：`transcribe` 恰好发出 2 次请求，第 2 次不含 `prompt`、`keywords[]` 与第 1 次逐条相同；第 2 次再被拒绝时抛出的 `ProviderError.category === 'other'` 且不再发出第 3 次请求。

**Validates: Requirements 6.2, 6.5**

### Property 6: 标题与 Script 校验边界

*For any* 字符串 `title`（随机空白包裹，去空白后长度 0–200）：`validateTitle(title).ok` 当且仅当 `1 ≤ title.trim().length ≤ 100`，通过时 `value === title.trim()`。*For any* 字符串 `script`（长度 0–60,000，可能仅空白）：`validateScript(script).ok` 当且仅当 `script.trim() !== ''` 且 `script.length ≤ 50,000`。

**Validates: Requirements 7.1, 7.8, 7.9, 7.10**

### Property 7: 创建 Chapter 的初始状态

*For any* 合法 Script，经 `chapterService.create` 写入临时 SQLite 后读回：`items` 的 `(seq, displayText, compareText)` 序列与 `splitScript(script)` 完全一致，每个 item `passed=false`、`score=0`、`unmatchedWords=[]`、`recognizedWords=[]`，Chapter 的 `brief_summary=''`、`brief_keywords=[]`、`script_version=1`。

**Validates: Requirements 7.2**

### Property 8: 仅修改标题不触碰其他数据

*For any* 已含 Sentence_Item、Brief、Chapter_Recording、Item_Recording 与 Practice_Log 的 Chapter 以及任意合法新标题，`PATCH {title}` 之后除 `title`/`updated_at` 外，`ChapterDetail` 的其余全部字段与修改前深度相等，`script_version` 不变。

**Validates: Requirements 7.5**

### Property 9: Chapter 列表排序

*For any* `ChapterSummary` 数组（`lastPracticedAt` 随机为 null 或时间戳，`createdAt` 随机）：`sortChapters(list)` 是原数组的一个排列；所有 `lastPracticedAt !== null` 的元素位于所有 null 元素之前；前一组按 `lastPracticedAt` 降序，后一组按 `createdAt` 降序。

**Validates: Requirements 7.3**

### Property 10: 切句输出结构

*For any* Script 文本（生成器混合：以 `.`/`?`/`!` 结尾的句子、不含句末标点的整行、说话人标记、空行、仅空白行、仅说话人标记的行、右引号/括号跟在句末标点后）：`splitScript(script)` 的 `seq` 为 `1..n` 连续；每个 `displayText` 非空且等于自身 `trim()`；每个 `compareText` 非空；`compareText` 等于 `displayText` 去掉行首说话人标记（若匹配）后再 `trim()`；没有任何 `displayText` 等于一个仅含说话人标记的行（即这类行不产生 Sentence_Item），且紧随其后的 Sentence_Item 的 `displayText` 不以该说话人标记开头（不并入相邻行）；对由 k 个以句末标点结尾的句子用空格或换行拼成的输入，`n === k` 且 `displayText` 依次等于各句（去首尾空白）。

**Validates: Requirements 8.1, 8.3, 8.5, 8.6**

### Property 11: 切句不丢字、不改字、不改序（对参考文本的 round-trip）

*For any* Script 文本（同 Property 10 的生成器）：`normalize(splitScript(script).map(i => i.displayText).join(' ')) === normalize(referenceText(script))`，其中 `referenceText` 按 Req 8.4 定义——把 Script 按换行切分，删除空行、仅空白行与仅含说话人标记的行，其余行按原顺序用换行重新拼接。对不含被丢弃行的 Script，`referenceText(script) === script`。

**Validates: Requirements 8.4, 8.6**

### Property 12: 缩写、小数与首字母处不切句

*For any* 单行文本，由随机单词与下列元素混合、且不含其他句末标点：缩写表中的词（任意大小写）、形如 `\d+\.\d+` 的小数、形如 `X.`（单个大写字母 + 句点，前为行首/空白/句点）的首字母，`splitScript(line)` 恰好返回 1 个 Sentence_Item，其 `displayText === line.trim()`。

**Validates: Requirements 8.2**

### Property 13: Normalizer 输出形态

*For any* Unicode 字符串（含大小写字母、带变音符号字母、数字、各类 `\p{P}` 标点、弯引号、制表/换行/U+00A0、缩略形式）：`out = normalize(text)` 满足：不含满足 `c !== c.toLowerCase()` 的字符；不含 U+2018/U+2019/U+201C/U+201D；不含 `\t`、`\n`、`\r`、U+00A0，不含连续两个空格，不以空格开头或结尾；`out` 中每个 `\p{P}` 字符要么是 `'` 要么是 `-`，且其左右相邻字符均为 `\p{L}` 或 `\p{N}`；若输入经规范化后不含任何 `\p{L}`/`\p{N}` 字符，`out === ''`。

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.8**

### Property 14: Normalizer 幂等且确定

*For any* Unicode 字符串 `text`（生成器混入 Equivalence_Table 的表层形式与规范形式、数词连串、紧贴标点的表层形式）：`normalize(normalize(text)) === normalize(text)` 且 `normalize(text) === normalize(text)`（两次独立调用）。幂等性依赖 Property 28 的闭包。

**Validates: Requirements 9.6, 9.7**

### Property 15: 等价形式展开与"除此之外不改字"

*For any* Equivalence_Table 行 `(surface, canonical)`（含 1–3 词的表层形式与以撇号开头的表层形式）、任意不含任何表层单词的随机前后单词序列 `L`、`R`、任意紧贴 surface 的首尾标点 `p`、`q`（`p` 不以 `'` 结尾）：`tokenize(L + ' ' + p + surface + q + ' ' + R)` 等于 `tokenize(L + ' ' + canonical + ' ' + R)`；`surface` 大小写随机化、或内部单个空格换成任意空白后结果相同。*For any* 同一起点可被多行匹配的输入（如 `twenty five` 同时匹配 `twenty` 与 `twenty five`），被替换的是表层形式字符数最多的一行。*For any* 由 2–4 个数词类单词组成、整体不是任何表层形式的连串（如 `one hundred twenty three`、`two hundred`）：`normalize` 原样保留该连串。*For any* 仅由 `[a-z0-9]+` 单词（不含任何表层形式）与单个空格组成、无首尾空白的字符串 `plain`：`normalize(plain) === plain`。

**Validates: Requirements 9.5, 9.9, 9.10**

### Property 16: LCS 对齐的合法性、最优性、决胜规则与确定性

*For any* 单词序列 `S`、`T`（词表大小 2–6，长度 0–40）：`pairs = alignWords(S, T)` 满足每对 `(i, j)` 有 `S[i] === T[j]`；`i` 与 `j` 均严格递增；`pairs.length` 等于朴素 O(nm) DP 参考实现算出的 LCS 长度；两次调用结果深度相等。另对长度 ≤ 8 的 `S`、`T`：穷举所有数量为 LCS 长度的合法匹配，`pairs` 的 `j` 序列是其中字典序最小者。

**Validates: Requirements 10.2**

### Property 17: 完美 Transcript 全部通过

*For any* 非空 Sentence_Item 列表（compareText 随机，含规范化后为空的句子），令 `transcript` 为全部 `compareText` 按顺序用空格拼接（可随机加入标点、大小写变化、弯引号）：`compareChapter(items, transcript)` 中每句 `passed=true`、`score=100`、`unmatchedWords=[]`，`chapterScore=100`，`passedCount === items.length`。

**Validates: Requirements 10.3, 10.9**

### Property 18: 比对结果结构与归因

*For any* Sentence_Item 列表与任意 Transcript：`result.items.length === items.length` 且 `itemId` 顺序一致；每句 `unmatchedWords` 是 `tokenize(compareText)` 的子序列，`unmatchedWords.length + matchedWords === totalWords`；每句 `recognizedWords` 是 `tokenize(transcript)` 的子序列；对相邻两句 k < k'，句 k 的 `recognizedWords` 在 T 中所用的位置均小于句 k' 所用的位置（对应片段互不重叠且保序）；总单词数为 0 的句子 `passed=true`、`score=100`、两个列表均为空。

**Validates: Requirements 10.1, 10.4, 10.9**

### Property 19: 插入多余单词不会降低总匹配数与章节分

*For any* Sentence_Item 列表、规范化词序列 `T`，以及把 1–5 个单词插入 `T` 任意位置得到的 `T'`：`Σ matchedWords(T') ≥ Σ matchedWords(T)` 且 `chapterScore(T') ≥ chapterScore(T)`。

原来要求每句都单调与全局 LCS 决胜规则矛盾：两句各为 `a.`，`T="a"` 时首句通过；`T'="b a"` 时可改为第二句通过，总分相同。回归测试保留该反例。此性质针对词序列插入；数词上下文展开等会改变既有规范化词时不属于该前提。

**Validates: Requirements 10.5**

### Property 20: Sentence_Score 公式不变量

*For any* 整数 `0 ≤ m ≤ t ≤ 500`：`s = sentenceScore(m, t)` 满足 `0 ≤ s ≤ 100`；`s === 100 ⇔ (t === 0 ∨ m === t)`；`s === 0 ⇔ (t > 0 ∧ m === 0)`；否则 `1 ≤ s ≤ 99` 且 `s === clamp(Math.round(100 m / t), 1, 99)`；对固定 `t`，`s` 随 `m` 单调不减。*For any* 比对结果中的每一句：`score === 100 ⇔ passed`，`score === 0 ⇔ (totalWords > 0 ∧ unmatchedWords.length === totalWords)`。

**Validates: Requirements 10.6, 10.7**

### Property 21: Chapter_Score 公式不变量

*For any* Sentence_Item 列表与 Transcript（生成器含空 Transcript 与全部总单词数为 0 的列表）：`0 ≤ chapterScore ≤ 100`；`chapterScore === 100 ⇔ 每句 passed`；`chapterScore === 0 ⇔ (Σ matchedWords === 0 ∧ Σ totalWords > 0)`；否则 `chapterScore === clamp(Math.round(100 Σ matched / Σ total), 1, 99)`；空 Transcript 时每个 `totalWords > 0` 的句子 `score === 0` 且 `unmatchedWords` 等于该句全部单词。

**Validates: Requirements 10.8, 10.9, 10.12**

### Property 22: 单句比对与整章比对规则一致

*For any* 单个 Sentence_Item 与任意 Transcript：`compareItem(item, transcript)` 与 `compareChapter([item], transcript).items[0]` 深度相等。

**Validates: Requirements 11.5**

### Property 23: 未匹配单词高亮位置

*For any* 句子 displayText（随机单词、大小写、标点、重复单词）及其 `tokenize` 结果的任意子多重集 `U`（保持顺序）：`markUnmatched(displayText, U)` 标记的单词位置数等于 `U.length`，被标记单词依次规范化后等于 `U`，未被标记的单词拼接后仍覆盖 displayText 的其余全部单词。

**Validates: Requirements 10.10**

### Property 24: 筛选保序且完备

*For any* Sentence_Item 列表与筛选项 `∈ {all, failed, passed}`：`filterItems(items, filter)` 是 `items` 的子序列；结果中每项满足筛选谓词；`items` 中满足谓词的每项都在结果中。

**Validates: Requirements 14.4**

### Property 25: 每个对象至多一条录音且无孤儿（模型化）

*For any* 作用于临时目录 + 真实 SQLite 的随机操作序列（`saveChapterRecording(chapterId, bytes)`、`saveItemRecording(itemId, bytes)`、`deleteChapter(chapterId)`、`editScript(chapterId)`，长度 1–30）：每步之后，`recordings` 中 `kind='chapter'` 的行按 `chapter_id` 唯一、`kind='item'` 的行按 `item_id` 唯一；被替换的旧行与旧文件不存在；`data/recordings/` 中的文件名集合恰等于 `recordings.file_name` 集合；替换 Chapter_Recording 时 `sentence_items` 的全部字段与各 Item_Recording 不变；每一步的结果与简单内存模型（Map<目标, 最新录音>）一致。

**Validates: Requirements 13.1, 13.2, 13.3, 15.6**

### Property 26: 录音保存后读回逐字节一致

*For any* 随机字节数组（1 B–64 KB）、`mimeType ∈ {audio/webm, audio/mp4}`、`durationMs ∈ [1000, 1800000]`：经 `recordingService.save` 写入后，读取 `Recording_File` 得到的字节与输入逐字节相等，`size_bytes` 等于长度，`duration_ms` 与 `mime_type` 等于输入，`file_name` 不含路径分隔符且扩展名与 `mimeType` 对应。

**Validates: Requirements 15.1, 15.4**

### Property 27: 启动一致性检查消除全部孤儿

*For any* 初始状态（随机数量的合法 Recording 行+文件、随机孤儿文件（含 `.tmp-*`）、随机孤儿行、随机处于 `transcribing` 的行）：`sweep()` 之后文件集合与 `file_name` 集合相等、不存在 `transcribing` 状态；合法 Recording 的行与文件内容均未改变；返回的 `{ removedFiles, removedRows }` 等于注入的孤儿文件数与孤儿行数。

**Validates: Requirements 15.8, 6.13**

### Property 28: Equivalence_Table 闭包与校验

*For any* `EQUIVALENCE_ROWS` 中的行 `(surface, canonical)`：`normalize(surface) === normalize(canonical)`，`normalize(canonical) === canonical`，`expandEquivalents(canonical) === canonical`，且 `canonical` 按空格切分的每个单词 `w` 满足 `expandEquivalents(w) === w`；`validateEquivalenceTable(EQUIVALENCE_ROWS).ok === true`。*For any* 由合法行随机生成的表 `rows`，以及对其做下列任一破坏得到的 `rows'`：复制一个已有 `surface` 并给出不同 `canonical`；把某行的 `canonical` 改为另一行的 `surface`（且该行的 canonical 不等于它）；在 `canonical` 中插入 `,`/`.`/`'` 等标点；在 `surface` 中放入大写字母或 4 个以上单词——`validateEquivalenceTable(rows').ok === false`，且 `violations` 中含被破坏行的 `surface`。

**Validates: Requirements 9.6, 9.11**

### Property 29: PDF 上传校验边界

*For any* 文件元数据 `{ originalName, mimeType, sizeBytes }`（扩展名在 `.pdf`/`.PDF`/`.Pdf`/`.txt`/`.pdf.exe`/无扩展名中随机，`mimeType` 在 `application/pdf`/`application/octet-stream`/`text/plain` 中随机，`sizeBytes` 在 0 到 40 MB 随机，含恰好 32 MB 与 32 MB + 1）：`validatePdfUpload(meta).ok` 当且仅当 `originalName` 小写后以 `.pdf` 结尾、`mimeType === 'application/pdf'` 且 `sizeBytes ≤ 32 × 1024 × 1024`；拒绝时 `limit` 指向第一个不满足的项（按扩展名 → 内容类型 → 大小的顺序），`message` 包含该项的上限描述。浏览器端 `lib/validatePdfFile` 对同一输入给出相同的 `ok` 与 `limit`。

**Validates: Requirements 17.1, 17.2**

### Property 30: Pdf_Extraction 请求体白名单

*For any* 随机字节数组 `pdf`（1 B–1 MB）、随机文件名、随机 Settings，以及任意随机 Chapter 数据（标题、Script、Brief、Transcript）：`body = buildPdfExtractionBody({ settings, pdf, filename })` 满足 `body.model === settings.chatModel`；`body.messages` 恰有 1 条 `role='user'` 消息，其 `content` 恰有 2 个部分——1 个 `type='file'` 部分，其 `file.file_data` 去掉 `data:application/pdf;base64,` 前缀后 base64 解码与 `pdf` 逐字节相等、`file.filename === filename`；1 个 `type='text'` 部分，其 `text === PDF_EXTRACTION_PROMPT`；`JSON.stringify(body)` 不包含 `settings.apiKey`，也不包含 Chapter 数据中任何非空且不是指令常量子串的文本；对同一输入两次构造结果深度相等（无会话标识、无时间戳、无随机字段）。

**Validates: Requirements 17.3, 17.4, 17.12**

## Error Handling

### 原则

- 失败时**保留现有数据、不自动重试、给出可操作的提示**（Req 3.8、5.5、6.9、10.13、13.6）。
- 所有错误文本在离开 Local_Server 前经 `redactSecret`。
- 异步任务（转写、Brief）的失败不是 HTTP 错误，而是对象状态；同步接口的失败是带错误码的 JSON。

### 启动期（fail fast，退出码 1）

| 情形 | 输出 | 行为 |
|---|---|---|
| `TRANSCRIBE_URL`/`CHAT_URL` 非法、`PORT` 非法 | stderr：变量名 + 原因 | 不启动（Req 3.7） |
| Equivalence_Table 表层形式重复、格式违规或闭包不成立 | stderr：每条违规一行（行号 + surface + 原因） | 不启动（Req 9.11） |
| `data/` 不可创建/不可写 | stderr：路径 + errno 原因 + "见 docs/SETUP.md 第 (f) 节" | 不删不建（Req 2.10） |
| `trainer.sqlite` 存在但无法打开 / `integrity_check` 失败 | 同上 | 不删不覆盖（Req 15.7） |
| 端口被占用（`EADDRINUSE`） | stderr：端口号 + `PORT` 变量名 | 不换端口（Req 1.10、2.11） |
| API Key 未配置 | stdout 警告（非错误） | 正常启动（Req 2.8） |

### 请求期（同步接口）

| 情形 | HTTP | code |
|---|---|---|
| 标题/Script/`durationMs`/`kind`/`itemId` 校验失败 | 400 | `VALIDATION_ERROR`（含 `field`） |
| Brief 编辑保存违反任一规则（summary > 60 词、keywords > 40 条、条目词数不在 1–4、条目含 `<`/`>`、条目忽略大小写重复） | 400 | `VALIDATION_ERROR`，`field='brief'`，`rule` 指明规则，`message` 含上限或违规条目（Req 5.9） |
| 重新转写时 Recording_File > 25 MB | 409 | `AUDIO_TOO_LARGE`（含 `sizeBytes`、`limitBytes`；状态保持 `failed/too_large`，Req 6.14） |
| 音频体 > 200 MB 或 `Content-Type` 不是 `audio/*` | 400/413 | `VALIDATION_ERROR` |
| Chapter/Recording/Item 不存在；音频文件对应行不存在 | 404 | `NOT_FOUND` |
| 重新转写时该 Recording 正在转写；重新生成 Brief 时正在生成 | 409 | `BUSY` |
| 重新转写 / 重新生成 Brief / 上传 PDF 但 Key 未配置 | 409 | `API_KEY_MISSING`（提示变量名 + 重启；PDF 场景不出站、不保存文件，Req 17.11） |
| PDF 扩展名不是 `.pdf`、内容类型不是 `application/pdf`、大小 > 32 MB（含 multer `LIMIT_FILE_SIZE`）、缺少 `file` 字段或多于一个文件 | 400 | `VALIDATION_ERROR`，`field='file'`，`limit ∈ {extension, contentType, size}`（Req 17.2） |
| Pdf_Extraction 的 Provider 调用失败（四类）、页数超限、返回空文本 | 502 | `PROVIDER_ERROR`，`category` + 可选 `hint`；错误文本已脱敏（Req 17.9、17.10、17.12） |
| 文件或 DB 写入失败 | 500 | `STORAGE_ERROR`（含受影响对象与 errno 原因，Req 15.9） |
| 未预期异常 | 500 | `INTERNAL_ERROR` |

Express 错误中间件统一格式化；`express.raw` 的大小限制错误、multer 的 `MulterError` 与 JSON 解析错误也映射为 400。`POST /api/pdf/extract` 的任何失败路径都不写 Local_DB、不创建 Chapter，Web_UI 保留表单中已有的标题与文本。

### 异步任务期

- **转写**：Provider 以"提示过长"拒绝且 `prompt` 非空 → 同一 Recording 立即重试一次（省略 `prompt`，保留 `keywords[]`），该重试对用户不可见；最终失败按"错误类别映射"写 `transcribe_status='failed'`、`transcribe_error=<类别>`（提示过长重现 → `other`），`transcript` 保留旧值；SSE 通知。文件 > 25 MB → 不出站，`failed/too_large`。回调到达时 Recording 行已不存在 → 静默丢弃。
- **Brief**：Provider 失败或 `sanitizeBrief` 返回 `ok:false`（无法解析为 `{summary, keywords}`、或整理后两者皆空）→ 写 `brief_status='failed'`、`brief_error=<类别 | other>`，`brief_summary` 与 `brief_keywords` 不变；`script_version` 不匹配的成功响应丢弃；行已不存在 → 丢弃。
- **比对**：`compareChapter/compareItem` 抛出或写库失败 → 事务回滚、`compare_status='failed'`，`sentence_items`、`comparison_results` 保持比对前状态；Script 已变更 → `compare_status='stale'`，Web_UI 显示"Script 已变更，请重新录制整章"。
- **一致性兜底**：补偿删除失败留下的孤儿由下一次启动的 sweep 清理。
- **Pdf_Extraction 不属于异步任务**：它在 HTTP 请求内同步完成，没有持久状态；失败只影响当前响应。客户端中途断开时，服务端等 Provider 返回或 60 秒超时后丢弃结果，不做任何写入（Req 17.13）。

### 离线与无 Key 场景（Req 1.4、1.7、3.5、3.6）

| 场景 | 转写 | Brief 生成 | Pdf_Extraction | 其余功能 |
|---|---|---|---|---|
| API Key 未配置 | 不出站；Recording 置 `failed/auth` | 不出站；`brief_status='no_api_key'` | 不出站；409 `API_KEY_MISSING`，表单保留，粘贴方式可用 | 全部可用 |
| 有 Key 但无外网 | 请求失败 → `failed/network` | `failed/network` | 502 `PROVIDER_ERROR(network)`，表单保留，粘贴方式可用 | 全部可用 |

### Web_UI

- 任何对 Local_Server 的请求失败（拒绝、断开、10 秒无响应）→ 顶部持续横幅"无法连接本地服务"，含 `npm start`；页面内存状态保留，用户刷新即可恢复。
- 麦克风权限拒绝 / 设备中断 → 2 秒内在录音区显示原因与建议，回到未录音状态。
- 上传失败 → 保留 Blob，显示"重试上传"。
- 播放加载/解码失败 → 该录音旁显示"无法播放"，其他控件不受影响。
- 四类 Provider 错误各有一段固定中文文案（见错误类别映射表），附"重新转写"/"重新生成 Brief"按钮；PDF 场景下显示"PDF 解析失败"并恢复"上传 PDF"控件，`hint` 对应的补充说明（100 页上限 / 可能为扫描件）追加在文案末尾。
- `transcribeError='too_large'` → "录音文件过大"文案（含实际大小与 25 MB 上限）；"重新转写"可点，返回 409 `AUDIO_TOO_LARGE` 后显示相同文案。
- Brief 编辑保存被拒（本地预校验或服务端 400）→ 在编辑区显示违反的具体规则（含上限或违规条目），两个文本框内容保留。
- PDF 本地校验失败（扩展名、内容类型、大小）→ 在文件控件旁显示指出具体限制的提示，不发起上传，不改动标题与文本框。

## Testing Strategy

### 工具

- 运行器：`node:test`（`npm test` → `node --test test/`，任一失败则非零退出，Req 2.9）。
- 属性测试：`fast-check`，每条属性一个 `fc.assert(fc.property(...), { numRuns: 100 })`（默认即 100，显式写出）。
- 每个属性测试文件顶部以注释标注对应设计属性，格式：
  `// Feature: english-shadowing-trainer, Property 16: LCS 对齐的合法性、最优性、决胜规则与确定性`
- 集成测试：`createApp({ settings, dataDir: tmpDir, fetch: fakeFetch })` 监听端口 0，用全局 `fetch` 访问；`fakeFetch` 按 URL 分别模拟 Transcription_Provider 与 Chat_Provider，可编程返回 200/401/429/500、延迟、挂起或抛网络错误。
  - **fake Transcription_Provider** 解析收到的 multipart 表单并记录每次请求的字段名与值（便于断言 `languages[]`、`prompt`、`keywords[]` 的出现与内容、以及不存在单数 `language`）；可编程为"首次含 `prompt` 的请求返回 400 `{"error":{"message":"prompt is too long"}}`，省略 `prompt` 的请求返回 200"以测试一次重试，或"两次都返回提示过长"以测试最终 `other`；可返回含 `languages`、`words` 等额外字段的成功响应以测试字段忽略。
  - **fake Chat_Provider** 按请求体区分 Brief 生成（`content` 为字符串且带 `response_format`）与 Pdf_Extraction（`content` 为含 `type='file'` 部分的数组）。Brief 侧默认返回合法 JSON `{"summary": "...", "keywords": [...]}`，并可编程返回：超 60 词的 summary、超 40 条/含非法字符/重复的 keywords、包裹在 markdown 围栏中的 JSON、非 JSON 文本、`{"summary":"","keywords":[]}`，以测试 `sanitizeBrief` 的整理与失败路径。Pdf_Extraction 侧可返回成功文本、空文本、带"page"字样的 400（模拟页数超限）或四类错误，并记录收到的 `file_data` 以便断言字节一致。
  - 每个测试用例使用独立临时目录（`fs.mkdtemp`）。
- 前端纯函数（`public/lib/*.js`、`api.js` 的错误映射、`recorder.js`/`player.js` 的状态机）作为 ES Module 在 Node 中测试，用手写 mock 替代 `MediaRecorder`/`Audio`/`fetch`。

### 分层

| 层 | 测试类型 | 覆盖 |
|---|---|---|
| `core/`、`config.js`、`briefText.js`、`validation.js`、`equivalenceTable.js`、`providers/` 的请求构造与错误分类 | **属性测试**（Property 1–6、10–24、28–30） + 少量例子（具体句子切分案例、仅说话人标记行的丢弃、Equivalence_Table 每类的代表条目、数词连串守卫的正反例、评分边界 .5 向上取整、classify 表驱动含 `page_limit`/`no_text`/`prompt_too_long`、`sanitizeBrief` 对围栏包裹 JSON / 非 JSON / 两者皆空的例子、`buildBriefRequestBody` 含 `response_format: json_object` 与 `BRIEF_SYSTEM_PROMPT` 原文） | Req 3、5.2、5.3、5.9、6.2–6.5、7.1–7.3、7.8–7.10、8、9、10、11.5、14.4、17.1–17.4、17.12 |
| `services/` + 真实 SQLite + 临时目录 | **属性测试**（Property 7、8、25、26、27） + 错误注入例子（DB insert 抛错 → 文件被删；fs 写失败 → 无行；Comparator 抛错 → 状态不变；> 25 MB 的 Recording 保存后为 `failed/too_large` 且 fakeFetch 未被调用） | Req 6.14、7.2、7.5、13、15 |
| HTTP + fake provider | **集成测试**（每个场景 1–3 个例子） | 启动与 sweep（Req 2.6、2.7、2.10、6.13、15.7）；Equivalence_Table 违规时启动失败（9.11）；无 Key 不出站（1.4、3.5、3.6、6.12、17.11）；Key 只随两个 URL 发送且不出现在响应/日志/DB（3.2、3.3、17.12）；转写请求字段（`languages[]=en`、无单数 `language`、`prompt` 为 summary、`keywords[]` 逐条、空 summary/空 keywords 时省略）、提示过长一次重试与二次失败归 `other`、四类失败与成功、空文本、字段忽略（6.1–6.5、6.8–6.11、16.5）；`retranscribe` 对 `too_large` 返回 409（6.14）；Brief 生成成功写两列/整理超限内容/无法解析→failed/两者皆空→failed/过期丢弃/并发/用户编辑 PUT 的五条规则各一例/生成中 PUT 返回 409（5.1、5.3、5.5、5.6、5.9、5.10、5.11、6.6）；Pdf_Extraction 成功返回文本且 fake provider 收到的字节与上传一致、四类失败、页数超限 hint、空文本 hint、服务端校验 400（扩展名/类型/大小/多文件）、全过程 `data/` 与 DB 无任何新增文件或行、不创建 Chapter（17.2、17.3、17.6、17.8–17.10）；Script 修改重置与 stale（7.6、10.14、14.8）；Chapter 删除级联（7.7）；整章→单句→Practice_Log（10.11、11.8、11.9、11.12、14.1）；音频接口 404（12.1、13.3）；端口占用、非法配置退出（1.10、3.7） |
| 前端 | **单元测试**：渲染函数对各状态输出含/不含指定元素、disabled 状态、"暂无"文案；Brief 区域五态（暂无 / 生成中禁用控件 / 失败四类文案 / 未配置 Key / 已有内容逐条展示）与编辑器（summary 文本框、每行一条的 keywords 文本框、`briefRules` 预校验文案、保留输入、重新生成前二次确认）；`too_large` 文案含实际大小与 25 MB；新建 Chapter 表单的 `idle/extracting/failed` 三态（控件禁用、标题可编辑、文本填入、失败文案与 hint、保留已输入内容）；recorder/player 状态机；api.js 超时映射（10 秒 / PDF 70 秒） | Req 1.6、1.8、1.9、4.2、4.4、4.5、4.8–4.10、5.4–5.7、5.9、5.10、6.7、6.14、7.1、7.4、7.11、11.1–11.2、11.6–11.7、11.10、12.6、12.8–12.9、14.2–14.3、14.6–14.7、17.1、17.5–17.7、17.9–17.11、17.13 |
| 仓库文件 | **例子测试**：`docs/SETUP.md` 含七小节、`README.md` 含两处链接、`.env.example` 键集合 == `config.js` 的 `ENV_VARS` 且值为空/占位、`.gitignore` 含 `.env` 与 `data/`、`public/` 不含外部 URL、`core/` 不 import `providers/`、`package.json` 的依赖中不含任何 PDF 解析库（如 `pdf-parse`、`pdfjs-dist`）、Equivalence_Table 只存在于 `src/core/equivalenceTable.js` 一个文件 | Req 1.3、2.1–2.4、9.11、16.1、17.3 |
| 手工 checklist | 四种浏览器真实录音/回放、无外网运行、UI 时间要求（1.1、1.5、1.7、4.1、12.2–12.5）；用真实播客 PDF（含页眉页脚、多说话人）走一遍 PDF 导入并抽查提取文本的逐字一致性（17.4） |

### 属性测试生成器要点

- **Script 生成器**：从词表随机生成句子（以 `.`/`?`/`!` 结尾，可带右引号/括号）、无句末标点的整行、说话人标记（1–3 词、≤30 字符）、空行/空白行/仅标记行、缩写/小数/首字母；可控制开关以满足各属性的前提。
- **Transcript 生成器**：从 Script 单词序列出发做随机删词、替换词、插入词、交换相邻词、改大小写、加标点，使比对属性覆盖"遗漏、错识、多读、顺序颠倒"四类情况（Req 10.5），并包含空字符串。
- **Normalizer 文本生成器**：`fc.fullUnicodeString()` 与定向生成器（弯引号、`\p{P}` 全类别、带变音字母、Equivalence_Table 的表层形式与规范形式、1–3 词表层形式夹在标点中、数词连串、词内/词边界的 `'`/`-`）混合。
- **Equivalence_Table 破坏生成器（Property 28）**：从合法表随机抽样子集，再施加"重复 surface / canonical 指向其他 surface / canonical 含标点 / surface 含大写或超过 3 词"四种变异之一。
- **Brief 生成器（Property 3、4、5）**：合法 Brief：summary 由 0–60 个随机单词组成（含空），keywords 为 0–40 条 1–4 词的条目、忽略大小写互不相同；Provider 原始文本：以合法/违规 Brief 为基础 `JSON.stringify`，随机注入超限 summary、超 40 条/空条目/含 `<>`/含换行/0 或 5–8 词/仅大小写不同的重复条目，再随机包裹 ```` ```json ```` 围栏或前后说明文字，以及完全非 JSON 的字符串、`summary` 为数字、`keywords` 为字符串等类型错误变体。
- **PDF 字节生成器（Property 30）**：`fc.uint8Array({ minLength: 1, maxLength: 1 MB })`，不要求是合法 PDF——请求构造函数不解析内容，只做 base64 编码。
- **LCS 决胜规则穷举**：词表 2–3、长度 ≤ 8，枚举所有最大匹配（递归），取 `j` 序列字典序最小者作为预期。
- **模型化测试（Property 25）**：`fc.commands` 定义四条命令，真实系统为 `recordingService` + `chapterService` + 临时目录，模型为 `Map`；每条命令执行后检查 DB 唯一索引不变量与文件集合等式。

### 性能检查（例子）

- `splitScript` 对 100,000 字符输入 < 1 秒（Req 8.7）。
- `compareChapter` 对 9,000 词 Script × 4,500 词 Transcript < 3 秒（Req 10.1），并记录峰值内存。
