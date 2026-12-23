# Requirements Document

> 2026-12-13 录音提交修订：每章 `Auto-transcribe recordings` 默认关闭，停止录音后先保存到本地；用户回听后手动发送，或开启设置让之后的新录音自动转写。下文“当前录音提交验收契约”覆盖早期“保存后必须自动转写”的要求。该开关不影响新建材料 Send 和背景生成。

> 2026-12-13 共享流程修订：PDF 与 Custom text 仅输入来源不同，之后统一为全文审核 → Send 一次生成 Tasks 与 Recognition context → 审核编辑 → 创建。两种新建模式均要求有效审核凭证，旧“自定义文本本地分段后直接创建、创建后自动生成背景”不再是新建契约。背景由 LLM 根据原文长度与主题选择充分篇幅，长文目标 180–260 words，总量不超过 300 words；生成质量底线与手动编辑规则见 [当前输入设计](task-modes.md)。最终验收记录见 [开发进度](../../../docs/PROGRESS.md)。

> 2026-12-12 流程更新：当前以 [两种输入模式与段落 Task](task-modes.md) 为准。它覆盖本文原有的按句切分、整章优先、单句重练及 PDF 纯文本导入规则（主要涉及 Requirement 7、8、11、14、17）。以下旧规则保留作历史依据；规范化、比对、存储与“识别器不能看答案”的共同约束继续适用。

> 当前输入规则：PDF 本地提取全文，标题默认文件名且可修改；Custom text 由用户填写标题并粘贴全文。之后都在大文本框核对编辑，点击独立 Send，一次生成段落 Tasks 与统一的 Recognition context（最多 300 words）。背景可查看与编辑；创建复用已审核背景，不重复生成。全文修改后，旧生成结果不能保存；精确恢复为成功发送的全文可复用对应结果。当前安装与本地导出见 [Finch 环境](finch-environment.md)。

> 进阶练习与迁移扩展见 [连读与便携环境](continuous-and-portability.md)：用户可勾选多个 Tasks 共享一次录音，两种输入模式都适用；本地资料可以导出为可在另一台电脑启动的便携目录。

## Introduction

英语跟读训练器（English Shadowing Trainer）是一个"模仿—录音—回听—决定转写—逐 Task 比对—重练"的闭环工具。用户导入英语播客或自己的文本，经全文审核和 Send 后生成段落 Tasks 与背景，审核创建后逐段跟读并录音。录音默认先保存在本地，由用户手动发送；开启每章自动转写后，新保存的录音可直接调用语音识别服务转成文字，再做本地文本比对，指出未匹配词并给出确定性的匹配分数。用户可以单段重练、选择多个 Tasks 连读，并回听自己的录音。

当前通过 macOS Finch 脚本准备并启动 Node.js 本地服务，在桌面浏览器中打开 127.0.0.1:3000 使用网页界面（Web_UI）。结构化数据保存在本机 data/ 下的 SQLite 文件（Local_DB），录音保存在 data/recordings/。PDF 文字由本机工具提取，两种来源都在 Send 时一次整理任务与转录背景，创建只保存审核结果。语音识别仅接收音频和经过检查的背景，API Key 保存在仓库根目录的 .env 文件中，绝不发送到浏览器。

产品原则遵循 `docs/PHILOSOPHY.md`："Connection, not perfection"——唯一的正确标准是"AI 能否识别出与台词本一致的文字"。本系统给出的分数（Sentence_Score、Chapter_Score）是由 Comparator 按匹配单词数计算的确定性文本匹配比例，不涉及任何对发音、语调或流利度的评价；系统不做发音打分、语法纠错、词汇表、社交与打卡。

## 当前共享输入验收契约

以下条款覆盖早期 Requirement 1.7、3.6、5、7.2、8、17 中与新建输入流程冲突的部分；已有章节编辑按第 9 条统一 Task 列表，旧数据和 ASR 隔离规则保持。

1. PDF 上传 SHALL 只在本地提取全部页面，默认标题取文件名；Custom text SHALL 由用户填写标题和全文，两者随后使用同一个全文编辑、Send 和审核流程。
2. Send SHALL 使用 `POST /api/text/structure`，传入 `{ inputMode, sourceText, importId? }`，在一次模型请求后返回已核验的段落 Tasks 与字符串 `recognitionContext`。Custom text 的模型响应 SHALL 使用 `{ taskIds, recognitionContext }`；`taskIds` SHALL 是完整且按原稿顺序排列的整数索引，缺失、重复、乱序、越界或类型错误 SHALL 拒绝整次结果，不接受部分 Tasks、不自动追加模型请求。服务端 SHALL 从本地原稿清单组装完整 Tasks，公共接口 SHALL 不改为返回索引。PDF SHALL 要求有效本地上传凭证；Custom text SHALL 不要求 PDF 凭证。旧 `/api/pdf/structure` SHALL 保留为兼容入口。
3. Send SHALL 需要配置 API Key 并能访问模型；粘贴、修改全文与本地 PDF 提取 SHALL 不自动调用模型。没有成功 Send 的新章 SHALL 不得创建，不能把离线粘贴直接创建作为替代路径。
4. 两种来源 SHALL 保留原有段落或连续发言，不按句号拆分；没有分段或发言标记的自定义全文 SHALL 保持为一个 Task。Custom text SHALL 在本地建立包含顺序索引、原文正文、角色与时间的权威清单，发送给模型作为材料；Send 返回送审的 Tasks SHALL 从该清单保留原有措辞、标点、口语重复及标签，不要求模型重新抄写或修正原文。相同时间戳的不同发言 SHALL 用独立顺序索引保留。角色与时间 SHALL 单独保存为标签，不参与朗读评分；用户仍 SHALL 能按第 5 条编辑送审结果。
5. 用户 SHALL 能审核首尾与全部 Tasks、编辑任务与统一背景；背景 SHALL 支持 Edit／Save／Cancel，总计最多 300 words。生成采用源文长度指导与长文质量底线，手动背景、旧背景和 ASR SHALL 不应用生成最低词数。
6. 修改全文 SHALL 取消进行中的 Send 并使旧结果失效；精确撤销到成功发送时的全文 SHALL 可复用对应结果。仅修改标题 SHALL 不要求重新生成；背景编辑未保存时 SHALL 先保存或取消，再发送或创建。
7. 审核凭证 SHALL 绑定输入模式和源文哈希，创建 SHALL 验证 `{ inputMode, sourceText, importId }` 与审核结果匹配。过期、跨模式、仅上传或被消费的凭证 SHALL 不能创建；成功创建 SHALL 单次消费凭证，失败 SHALL 保留草稿并允许修正重试。
8. 创建 SHALL 保存审核后的 Tasks 与背景，不自动再请求背景生成；提取、输入、Send 和审核 SHALL 不写入正式练习数据。最终测试和运行验收 SHALL 以开发进度记录为准。
9. 已创建的 PDF 与 Custom text 章节 SHALL 在 `Edit chapter` 使用相同的完整 Task 列表，允许编辑每项正文、角色和时间，以及添加、删除段落。保存 SHALL 通过 `PATCH /api/chapters/:id` 接受已编辑的 `tasks`，保留其边界和标签，不从全文重新解析，也不要求新建流程的 Send 或审核凭证。仅改标题或保存未变 Tasks SHALL 保留任务标识、练习结果与录音；实际内容变化 SHALL 沿用已有保存确认、练习重置与背景重新生成流程。PDF 只读全文参考 SHALL 仅对 PDF 显示；legacy SHALL 保留全文编辑器与明确重建入口，未编辑旧资料 SHALL 不自动转换。

## 当前录音提交验收契约

以下条款覆盖早期 Requirement 6.1、6.6、6.12、11.4 等要求录音保存后无条件自动转写的部分；语音输入隔离、单次录音大小、结果来源和确定性本地比对继续适用。

1. 每个 Chapter SHALL 持久保存 `autoTranscribe` 布尔值；新建和迁移后的已有章节 SHALL 默认关闭。章节详情、单段与连读练习页 SHALL 共用同一设置。
2. 录音完成后 SHALL 先保存到本地；开关关闭时 SHALL 保持 `pending` 待提交状态并支持回听、重录，不调用 Transcription_Provider。待提交 SHALL 不显示为失败或已转写。
3. 用户 SHALL 能对指定已保存录音点击 `Send for transcription` 手动转写；开启自动转写时，之后新保存的录音 SHALL 自动进入转写。切换设置本身 SHALL 不发送之前保存的待提交录音，也 SHALL 不取消已开始的请求。
4. 手动和自动路径 SHALL 共用 API Key、25 MB、并发与内容版本检查；重复点击正在转写的录音 SHALL 不重复发起请求。发送 SHALL 仅包含录音与经过检查的背景，不提供原稿答案。
5. 仅更新该设置 SHALL 不改变 Task 边界、音频、旧转写、已有结果和日志，不触发背景生成。设置 SHALL 不控制新建材料 Send、背景自动生成或 Regenerate。
6. 每种录音仍 SHALL 遵守原来的最新一条替换规则。保存未提交的新录音 SHALL 不悄悄清空此前已评分结果；Web_UI SHALL 区分结果来源与新录音尚未提交的状态。
7. schema v5 迁移 SHALL 保留旧列数据、录音标识与引用、音频文件和历史，仅新增设置及待提交能力。待提交状态与设置 SHALL 在服务重启和本地导出／恢复后保留，启动和恢复 SHALL 不自动发送这些录音。

## 早期规格与术语（冲突处由上述契约和 task-modes.md 覆盖）

## Glossary

- **Trainer（训练器）**: 本系统整体，由 Web_UI、Local_Server、Local_DB 与 Recording_File 共同组成。
- **Web_UI（网页界面）**: 在用户浏览器中运行的前端页面，由 Local_Server 提供，仅与 Local_Server 通信。
- **Local_Server（本地服务）**: 基于 Node.js 的本地 HTTP 服务，监听本机回环地址，负责提供 Web_UI、读写 Local_DB 与 Recording_File，并代理全部对 Transcription_Provider 与 Chat_Provider 的请求。
- **Local_DB（本地数据库）**: 位于 data/ 目录下的单个 SQLite 文件，保存除录音音频字节以外的全部数据。
- **Recording_File（录音文件）**: 位于 data/recordings/ 目录下、保存一条 Recording 音频字节的文件。每条 Recording 对应恰好一个 Recording_File。
- **Env_File（环境配置文件）**: 仓库根目录的 .env 文件，保存 Settings 中的各项配置（含 API Key）。
- **Setup_Doc（安装文档）**: 仓库中的 docs/SETUP.md 文件，描述开发环境、安装、启动、数据位置、配置与重置方法。
- **Script（台词本）**: 用户导入的一段英文原文，通常是一期播客的文字稿。
- **Chapter（章节）**: 一份 Script 及其关联的 Brief、全部录音、比对结果与练习记录的组织单元。一份 Script 对应一个 Chapter。
- **Brief（章节简介）**: 与 Chapter 关联的结构化英文背景说明，由两个分别保存的部分组成：Brief_Summary 与 Brief_Keywords。Brief 用作转写请求的上下文（Brief_Summary 作为 prompt 字段，Brief_Keywords 作为 keywords[] 字段），不包含 Script 中的任何完整句子。
- **Brief_Summary（话题概述）**: Brief 的第一部分，1 到 2 句概述 Script 话题的英文句子，按空白切分后不超过 60 个单词，不复述 Script 中的任何完整句子。允许为空字符串。
- **Brief_Keywords（关键词列表）**: Brief 的第二部分，0 到 40 个条目的有序列表，每个条目是 Script 中出现的一个专有名词、人名、品牌或非常用词，拼写与 Script 中一致；每个条目由 1 到 4 个单词组成、位于单行、不含字符 `<`、`>`、回车（CR）与换行（LF）；列表中任意两个条目在忽略大小写后互不相同。
- **Chat_Provider（对话模型提供商）**: 外部对话补全服务，用于生成 Brief 与 Pdf_Extraction。第一版为 OpenAI chat completions API，默认模型为 gpt-4o-mini（支持 PDF 文件输入），模型名称可配置。
- **Pdf_Extraction（PDF 文本提取）**: Local_Server 把用户上传的 PDF 文件本身作为文件输入发送到 Chat_Provider（OpenAI chat completions 的文件输入能力），要求其逐字输出 PDF 中的台词文本的过程。Trainer 不使用任何本地 PDF 解析库。提取得到的文本仅作为"新建 Chapter"表单中可编辑的 Script 候选文本，PDF 文件本身在提取结束后不被持久保存。
- **Pdf_File（PDF 文件）**: 用户通过 Web_UI 上传、用于 Pdf_Extraction 的文件，扩展名为 .pdf、内容类型为 application/pdf、大小不超过 32 MB、页数不超过 100 页。
- **Sentence_Item（句子条目）**: Script 被切分后的最小练习单元，即一句话。每个 Sentence_Item 有通过/未通过两种状态与一个 Sentence_Score。
- **Recorder（录音器）**: Web_UI 中负责通过浏览器麦克风采集音频并生成录音数据的组件。
- **Recording（录音）**: 一次录制产生的音频及其元数据（所属 Chapter、所属 Sentence_Item（可选）、创建时间、时长、Recording_File 路径）。分为 Chapter_Recording（整章录音）和 Item_Recording（单句录音）。
- **Transcriber（转写服务）**: Local_Server 中负责把 Recording 发送到 Transcription_Provider 并取回文字的组件。
- **Transcription_Provider（转写提供商）**: 外部语音转文字服务。第一版为 OpenAI 语音转文字 API，默认模型为 gpt-transcribe（接受 prompt、keywords[] 与 languages[] 字段，单个音频文件不超过 25 MB，支持 webm 格式）；模型名称可通过 Env_File 配置，已弃用的 whisper-1、gpt-4o-transcribe、gpt-4o-mini-transcribe 在 OpenAI 关停日期（2027-02-26）之前仍可通过该配置项使用。
- **Transcript（转写文本）**: Transcriber 返回的、对应一次 Recording 的识别文字。
- **Normalizer（规范化器）**: 把英文文本转为可比对的标准形式的组件（统一大小写、去除标点、统一空白与撇号、按 Equivalence_Table 展开等价形式等）。
- **Equivalence_Table（等价形式对照表）**: Normalizer 使用的、保存在仓库中单个源文件内的对照表，每一行把一个表层形式（surface form）映射到唯一一个规范形式（canonical form），覆盖缩略形式、0 到 100 的基数词与整数词、英式/美式拼写对、口语变体拼写四类；每个规范形式在表中映射到其自身（闭包）。
- **Sentence_Splitter（切句器）**: 把 Script 切分为 Sentence_Item 列表的组件。
- **Comparator（比对器）**: 把 Transcript 与 Script 做纯文本比对、判定每个 Sentence_Item 通过与否、标出差异词并计算 Sentence_Score 与 Chapter_Score 的组件。Comparator 不调用任何外部服务或 AI 模型。
- **Comparison_Result（比对结果）**: Comparator 对一次 Recording 的输出，包含每个 Sentence_Item 的状态、差异词列表、Sentence_Score，以及（整章比对时）Chapter_Score。
- **Sentence_Score（句子分数）**: 0 到 100 的整数，等于 round(100 × 该 Sentence_Item 中按顺序匹配到的单词数 ÷ 该 Sentence_Item 经 Normalizer 处理后的总单词数)。
- **Chapter_Score（章节分数）**: 0 到 100 的整数，等于 round(100 × 全部 Sentence_Item 匹配单词数之和 ÷ 全部 Sentence_Item 总单词数之和)，按单词数加权。
- **Player（播放器）**: Web_UI 中负责回放 Recording 的组件。
- **Practice_Log（练习记录）**: 某个 Chapter 下每次整章录音与单句重练的时间、对象、结果与分数的记录。
- **Settings（设置）**: 由 Env_File 配置的运行参数，包括 API Key、转写模型名称（默认 gpt-transcribe）、转写请求地址、Chat 模型名称（默认 gpt-4o-mini）、Chat 请求地址与 Local_Server 监听端口（默认 3000）。

## Requirements

### Requirement 1: 本地运行的 Web 应用

**User Story:** 作为用户，我想把仓库 clone 到本机、一条命令启动后在浏览器里使用整个系统，这样我不需要部署到任何服务器，也不需要注册任何账号，数据全部留在我自己的电脑上。

#### Acceptance Criteria

1. THE Trainer SHALL 以一个可通过 git clone 获取的代码仓库交付，仓库包含 Local_Server、Web_UI 的全部源码与 Local_DB 的表结构定义；用户按 Setup_Doc 完成依赖安装并执行 Setup_Doc 中记载的单条启动命令后，在 Chrome、Edge、Safari、Firefox 任一桌面浏览器的最新稳定版或其前一个稳定版中打开 Local_Server 打印的 localhost 地址，即可使用 Requirement 3 至 Requirement 17 所述的全部功能，过程中不要求用户注册或登录任何账号。
2. THE Local_Server SHALL 仅监听本机回环地址（127.0.0.1）上的一个 TCP 端口（端口由 Env_File 配置；Env_File 不存在或未配置端口时使用 Setup_Doc 中记载的固定默认端口），不监听 0.0.0.0、局域网地址或任何其他网络接口；WHEN Local_Server 启动完成，THE Local_Server SHALL 在标准输出打印实际监听的完整 localhost 地址（含端口）。
3. THE Web_UI SHALL 仅向提供该页面的 Local_Server 地址发起网络请求，不向任何其他网络地址发起请求。
4. THE Local_Server SHALL 仅向 Settings 中配置的转写请求地址与 Chat 请求地址发起出站网络请求，不向任何其他网络地址发起请求；WHILE API Key 未配置（Env_File 不存在或其中未填写 API Key），THE Local_Server SHALL 不发起任何出站网络请求，且仍正常启动并提供 Web_UI。
5. WHEN 用户在浏览器中打开 Web_UI 时，THE Web_UI SHALL 在页面开始加载后 2 秒内（Local_DB 中已有 Chapter 不超过 50 个的条件下）展示主界面，主界面包含全部 Chapter 的列表与"新建 Chapter"入口，且用户从主界面最多经过 1 次点击即可到达任一已有 Chapter 的"开始录音"控件。
6. IF 用户打开 Web_UI 时检测到浏览器不支持麦克风采集能力，THEN THE Web_UI SHALL 在主界面顶部显示持续可见（不自动消失）的不支持提示，提示中列出缺失的能力（麦克风采集）以及第 1 条所列的受支持浏览器与版本，并仅禁用"开始录音"与"重练"控件，其余功能（创建与编辑 Chapter、回听已有 Recording、查看 Comparison_Result 与 Practice_Log、查看 Settings）保持可用。
7. WHILE 本机没有外网连接但 Local_Server 正在运行，THE Trainer SHALL 保持除转写（Requirement 6）、Brief 生成（Requirement 5）与 PDF 导入（Requirement 17）以外的全部功能可用，包括通过粘贴文本创建与编辑 Chapter、录音、回听 Recording、查看 Comparison_Result 与 Practice_Log、查看 Settings。
8. IF Web_UI 向 Local_Server 发起的请求失败（连接被拒绝、连接中断，或发出后 10 秒内未收到任何响应），THEN THE Web_UI SHALL 在判定失败后 5 秒内显示持续可见（不自动消失）的"无法连接本地服务"提示，提示中包含 Setup_Doc 规定的启动命令，并在 Local_Server 恢复响应后由用户刷新页面即可继续使用，刷新前已保存到 Local_DB 的数据不丢失。
9. IF Local_DB 中不存在任何 Chapter，THEN THE Web_UI SHALL 在主界面显示引导用户创建第一个 Chapter 的提示文字与"新建 Chapter"入口，而不显示空白列表。
10. IF Local_Server 启动时配置的端口已被其他进程占用，THEN THE Local_Server SHALL 在标准错误输出打印指出该端口被占用并说明可通过 Env_File 更改端口的错误信息，然后以非零退出码结束，不自动改用其他端口或其他网络接口。

### Requirement 2: 开发环境与安装文档

**User Story:** 作为用户（也是开发者），我想按一份文档在几分钟内把系统跑起来，并知道数据放在哪、怎么配置、怎么重置，这样我可以放心地在自己的机器上长期使用和维护它。

#### Acceptance Criteria

1. THE Trainer 仓库 SHALL 包含 Setup_Doc（docs/SETUP.md），其内容包含以下七个小节，每节至少给出可直接执行的命令或可直接查看的路径：(a) 前置条件（Node.js 最低版本号与 npm）；(b) 安装（`npm install`）；(c) 启动（开发模式 `npm run dev` 与常规模式 `npm start` 两条命令，以及启动后应打开的 localhost 地址）；(d) 数据存放位置（data/ 目录结构：Local_DB 文件名与 data/recordings/ 目录）；(e) Env_File 配置方法（Settings 中每个环境变量的名称、含义、是否必填、默认值，其中转写模型默认值为 gpt-transcribe，并说明已弃用的转写模型可在 2027-02-26 之前通过该变量继续使用）；(f) 重置全部数据的步骤（执行完成后 data/ 目录下不再存在 Local_DB 文件与任何 Recording_File，下一次启动按第 6 条重新初始化）；(g) 运行测试的命令。
2. THE Trainer 仓库 SHALL 在根目录包含 README.md，其中包含产品的一句话说明以及指向 docs/SETUP.md 与 docs/PHILOSOPHY.md 的链接，使 Setup_Doc 的内容可直接复用于 GitHub 仓库首页。
3. THE Trainer 仓库 SHALL 包含 .env.example 文件，其中列出的环境变量名称集合与 Setup_Doc 第 (e) 节列出的集合完全一致，每个变量附有注释说明，且每个变量的值为空或为占位符，不包含任何真实 API Key。
4. THE Trainer 仓库 SHALL 在 .gitignore 中列出 .env 文件与 data/ 目录，使 API Key、Local_DB 与 Recording_File 不会被提交到版本控制。
5. WHEN 用户在完成 `npm install` 后执行 `npm start` 或 `npm run dev` 时，THE Local_Server SHALL 以该单条命令完成启动（即在本机回环地址与 Settings 中配置的端口上开始接受 HTTP 连接，端口未配置时使用 Setup_Doc 记载的默认端口），并在 5 秒内于标准输出打印可在浏览器中打开的 localhost 地址（含端口）。
6. WHEN Local_Server 启动时检测到 data/ 目录、data/recordings/ 目录或 Local_DB 文件不存在，THE Local_Server SHALL 自动创建缺失的目录与 Local_DB 文件并初始化全部表结构，无需用户执行任何手动建表或迁移命令。
7. WHEN Local_Server 启动时检测到 Local_DB 文件已存在且可正常打开，THE Local_Server SHALL 直接使用其中的数据，不清空、不重建任何已有表。
8. IF Env_File 不存在或其中未配置 API Key，THEN THE Local_Server SHALL 仍正常启动，并在标准输出打印一条说明 API Key 未配置、给出变量名与 Setup_Doc 位置的警告。
9. THE Trainer 仓库 SHALL 提供 `npm test` 脚本，以单条命令运行全部自动化测试，并在任一测试失败时以非零退出码结束。
10. IF Local_Server 启动时无法创建或写入 data/ 目录、data/recordings/ 目录或 Local_DB 文件，或 Local_DB 文件已存在但无法打开，THEN THE Local_Server SHALL 不删除、不覆盖、不重建任何已有文件，在标准错误输出打印一条指出相关文件路径与失败原因、并给出 Setup_Doc 第 (f) 节位置的错误信息，然后以非零退出码退出。
11. IF Local_Server 启动时 Settings 中配置的端口已被其他进程占用，THEN THE Local_Server SHALL 不自动改用其他端口，在标准错误输出打印一条指出该端口号与对应环境变量名称的错误信息，然后以非零退出码退出。

### Requirement 3: 转写提供商设置

**User Story:** 作为用户，我想把自己的 OpenAI API Key 放在本机的 .env 文件里，由本地服务代为调用，这样 Key 不会出现在浏览器里，也不需要在界面上反复输入。

#### Acceptance Criteria

1. WHEN Local_Server 启动时，THE Local_Server SHALL 从 Env_File 读取 Settings 的以下各项：API Key、转写模型名称、转写请求地址、Chat 模型名称、Chat 请求地址、监听端口；其中除 API Key 外的各项在未配置或为空时使用默认值（转写请求地址默认为 OpenAI 语音转文字 API 地址，转写模型默认为 gpt-transcribe，Chat 请求地址默认为 OpenAI chat completions 地址，Chat 模型默认为 gpt-4o-mini，监听端口默认为 3000）；转写模型名称可配置为任意字符串，用户可在 2027-02-26 之前通过该项继续使用已弃用的 whisper-1、gpt-4o-transcribe 或 gpt-4o-mini-transcribe；API Key 读取时去除首尾空白，去除后为空字符串则视为"未配置"；IF Env_File 不存在，THEN THE Local_Server SHALL 将全部各项视为未配置并正常启动。
2. THE Local_Server SHALL 在发送给 Web_UI 的任何响应（含页面、接口响应、错误信息以及转发自 Transcription_Provider 或 Chat_Provider 的错误内容）中不包含 API Key 的任何字符，仅向 Web_UI 提供"API Key 已配置/未配置"的布尔状态。
3. THE Local_Server SHALL 仅在向 Settings 中配置的转写请求地址与 Chat 请求地址发起请求时携带 API Key，不向任何其他地址发送 API Key，且不把 API Key 写入标准输出、标准错误输出、日志文件或 Local_DB。
4. THE Web_UI SHALL 提供 Settings 界面，以只读方式显示：API Key 已配置/未配置状态、转写模型名称、转写请求地址、Chat 模型名称、Chat 请求地址、监听端口，以及说明"修改配置需编辑 .env 文件并重启 Local_Server"的文字与 Setup_Doc 中对应小节的名称；显示的各项取值 SHALL 与 Local_Server 启动时实际生效的值（含默认值，转写模型默认 gpt-transcribe）一致。
5. WHILE API Key 未配置，THE Trainer SHALL 允许用户通过粘贴文本创建与编辑 Chapter、录音、回听 Recording 与查看 Practice_Log，且 THE Local_Server SHALL 不发起任何转写请求、Brief 生成请求或 Pdf_Extraction 请求。
6. IF API Key 未配置且用户触发转写（包括录音完成后的自动转写与点击"重新转写"）、Brief 生成（包括创建 Chapter 后的自动生成与点击"重新生成 Brief"）或 Pdf_Extraction（上传 PDF），THEN THE Trainer SHALL 不发起出站网络请求、在 Web_UI 中显示要求先在 Env_File 中配置 API Key（含变量名）并重启 Local_Server 的提示，并保留该 Recording 或 Chapter 及其已有数据不变（Pdf_Extraction 场景下不创建 Chapter，并保留用户已在表单中输入的标题与文本）。
7. IF Env_File 中的转写请求地址或 Chat 请求地址非空且不是包含协议与主机的合法 URL，或监听端口非空且不是 1 到 65535 范围内的整数，THEN THE Local_Server SHALL 拒绝启动，在标准错误输出打印指出哪个变量无效的错误信息（不包含 API Key），并以非零退出码退出。
8. IF Transcription_Provider 或 Chat_Provider 对某次请求返回认证失败（API Key 无效或无权限），THEN THE Trainer SHALL 在 Web_UI 中显示指出 API Key 无效、需检查 Env_File 并重启 Local_Server 的提示，不自动重试该请求，并保留对应的 Recording 或 Chapter 及其已有数据不变。

### Requirement 4: 一键录音

**User Story:** 作为用户，我想进入系统后一键开始录音、读完一键停止，这样启动摩擦最小，我每天都愿意用。

#### Acceptance Criteria

1. WHEN 用户在某个 Chapter 中点击"开始录音"且浏览器已授予麦克风权限时，THE Recorder SHALL 在 1 秒内开始采集麦克风音频，并在界面上显示录音中状态与以秒为单位、每秒至少刷新一次的已录制时长。
2. WHILE 录音进行中，THE Web_UI SHALL 显示"停止录音"控件，并禁用界面上所有"开始录音"与"重练"控件，使其不响应点击。
3. WHEN 用户点击"停止录音"时，THE Recorder SHALL 在 1 秒内结束采集，生成一条包含所属 Chapter、创建时间与时长的 Recording，上传到 Local_Server 由其写入 Recording_File 并把元数据保存到 Local_DB，并在保存完成后于界面上显示该 Recording 已保存、可回听的状态。
4. IF 用户拒绝麦克风权限或浏览器无法访问麦克风，THEN THE Web_UI SHALL 在 2 秒内显示包含失败原因与解决建议的错误提示，不生成 Recording，并使界面回到未录音状态，用户可再次点击"开始录音"重试。
5. IF 用户停止录音时该 Recording 的时长小于 1 秒，THEN THE Web_UI SHALL 提示录音过短，不把该 Recording 上传到 Local_Server，且不删除或替换该 Chapter 已有的 Chapter_Recording。
6. WHEN 用户在 Chapter 级别点击"开始录音"时，THE Recorder SHALL 把生成的 Recording 标记为该 Chapter 的 Chapter_Recording。
7. IF 用户在不存在任何 Chapter 或未选中 Chapter 的情况下触发"开始录音"，THEN THE Web_UI SHALL 不开始采集，并提示用户先创建或选择一个 Chapter。
8. WHEN 一次录音的已录制时长达到 30 分钟时，THE Recorder SHALL 自动结束采集，按与用户点击"停止录音"相同的方式生成并保存 Recording，并提示用户录音已达到时长上限而自动停止。
9. IF 录音进行中麦克风输入中断（如设备断开或系统收回权限），THEN THE Recorder SHALL 结束采集，把已采集的部分按第 3 条和第 5 条的规则处理，并显示包含中断原因的提示。
10. IF Recording 上传到 Local_Server 失败（Local_Server 无响应或返回错误），THEN THE Web_UI SHALL 显示指出上传失败原因的错误提示，在内存中保留该次录音并提供"重试上传"控件，直到上传成功或用户离开该 Chapter 视图。

### Requirement 5: 章节简介（Brief）生成

**User Story:** 作为用户，我想系统为每个章节自动生成一份简短的英文背景说明（话题概述与专有名词关键词列表），用作语音识别的上下文，这样人名、品牌这类词能被稳定识别，而识别结果又不会被台词本原文"剧透"。

#### Acceptance Criteria

1. WHEN 一个 Chapter 创建成功或其 Script 修改保存成功，且 API Key 已配置（Env_File 中存在且非空）时，THE Local_Server SHALL 在 1 秒内向 Settings 中配置的 Chat 请求地址发起一次 Brief 生成请求，请求使用 Settings 中配置的 Chat 模型名称，并包含该 Chapter 的完整 Script 与生成指令。
2. THE Local_Server SHALL 在 Brief 生成请求的指令中要求 Chat_Provider 以机器可解析的形式（如包含 `summary` 与 `keywords` 两个字段的 JSON 对象）仅输出两部分内容：(a) `summary`：1 到 2 句概述 Script 话题的英文句子，不超过 60 个英文单词，不复述 Script 中的任何完整句子；(b) `keywords`：一份从 Script 中提取的专有名词、人名、品牌与非常用词的列表，每个条目拼写与 Script 中一致、由 1 到 4 个单词组成、位于单行、不含 `<`、`>`、回车与换行，条目数不超过 40 个且互不重复；并要求不输出上述两部分以外的任何内容。
3. WHEN Chat_Provider 返回成功响应时，THE Local_Server SHALL 解析返回内容得到 Brief_Summary 与 Brief_Keywords，并按以下规则整理后写入 Local_DB：(a) Brief_Summary 去除首尾空白；IF 按空白切分后超过 60 个单词，THEN 仅保留前 60 个单词（按单词边界截断，不含被截断的半个单词）；(b) 每个 Brief_Keywords 条目去除首尾空白；丢弃为空、单词数不在 1 到 4 范围内、或包含 `<`、`>`、回车或换行的条目；按忽略大小写去重并保留首次出现的条目；IF 整理后超过 40 个条目，THEN 仅保留前 40 个；(c) 写入完成后，THE Web_UI SHALL 在 1 秒内在 Brief 区域显示新的 Brief_Summary 全文与 Brief_Keywords 全部条目。IF 返回内容无法解析为包含上述两部分的结构，或解析后 Brief_Summary 为空字符串且 Brief_Keywords 为空列表，THEN THE Local_Server SHALL 按第 5 条中的"其他错误"类别处理。
4. WHILE 某个 Chapter 的 Brief 生成请求进行中，THE Web_UI SHALL 在该 Chapter 的 Brief 区域显示"Brief 生成中"状态，禁用该 Chapter 的"重新生成 Brief"控件与 Brief 编辑保存控件，并保持该 Chapter 的录音、回听、Sentence_Item 列表与 Practice_Log 功能可用。
5. IF Brief 生成请求失败（Chat_Provider 返回鉴权失败、配额不足或其他错误响应；网络不可达；或发出请求后 60 秒内未收到响应），THEN THE Local_Server SHALL 保留该 Chapter、保持该 Chapter 现有的 Brief_Summary 与 Brief_Keywords 不变（新建 Chapter 时分别为空字符串与空列表）、不自动重试，且 THE Web_UI SHALL 在 Brief 区域显示"Brief 生成失败"状态与错误类别说明（区分鉴权失败、配额不足、网络超时或不可达、其他错误四类），并提供"重新生成 Brief"控件。
6. THE Web_UI SHALL 在 Chapter 视图中展示该 Chapter 的 Brief_Summary 全文与 Brief_Keywords 的全部条目（Brief_Summary 为空且 Brief_Keywords 为空时显示"暂无 Brief"提示），并提供编辑与保存控件：Brief_Summary 以多行文本框编辑，Brief_Keywords 以"每行一个条目"的多行文本框编辑；WHEN 用户保存编辑后的 Brief 且通过第 9 条校验时，THE Local_Server SHALL 把去除首尾空白后的 Brief_Summary（允许为空）与去除各行首尾空白、删除空行后的 Brief_Keywords（允许为空列表）写入 Local_DB，并在 1 秒内由 Web_UI 显示保存成功提示。
7. WHEN 用户点击"重新生成 Brief"且该 Chapter 没有进行中的 Brief 生成请求时，THE Local_Server SHALL 按第 1 条的方式再次发起 Brief 生成请求，成功后用新结果同时覆盖现有 Brief_Summary 与 Brief_Keywords；IF 现有 Brief_Summary 非空或 Brief_Keywords 非空，THEN THE Web_UI SHALL 在发起请求前要求用户二次确认，用户取消时不发起请求且不修改 Brief。
8. THE Local_Server SHALL 把每次 Brief 生成请求作为一次独立的、无状态的 HTTP 请求发出，请求中不包含来自任何此前请求或响应的会话标识、对话标识或响应标识。
9. IF 用户保存编辑后的 Brief 时出现以下任一情况：Brief_Summary 按空白切分后超过 60 个单词；Brief_Keywords 去除空行后超过 40 个条目；某个 Brief_Keywords 条目的单词数不在 1 到 4 范围内；某个 Brief_Keywords 条目包含 `<` 或 `>`；两个 Brief_Keywords 条目在忽略大小写后相同，THEN THE Web_UI SHALL 拒绝保存，显示指出具体违反了哪一条规则（含对应上限或违规条目内容）的错误提示，并保留用户已输入的全部文本供其修改。
10. IF 第 1 条或第 7 条的触发条件成立但 API Key 未配置（Env_File 中缺失或为空字符串），THEN THE Local_Server SHALL 不发起 Brief 生成请求、保持该 Chapter 现有的 Brief_Summary 与 Brief_Keywords 不变（新建 Chapter 时分别为空字符串与空列表），且 THE Web_UI SHALL 在 Brief 区域显示"未配置 API Key"状态说明。
11. WHEN Local_Server 收到某次 Brief 生成请求的成功响应时，IF 该 Chapter 在此请求发出之后已保存了新的 Script 修改，THEN THE Local_Server SHALL 丢弃该响应、不写入 Local_DB，并仅以针对最新 Script 发起的请求的结果更新 Brief。

### Requirement 6: 语音转写

**User Story:** 作为用户，我想在录音结束后自动得到 AI 识别的文字，这样我不用再手动打开 ChatGPT 语音模式看字幕；同时我希望识别结果只反映我说了什么，而不是被台词本原文"提示"出来的。

#### Acceptance Criteria

1. WHEN 一条 Recording（Chapter_Recording 或 Item_Recording）保存完成且 Settings 中的 API Key 为非空值时，THE Transcriber SHALL 在 1 秒内把该 Recording 的音频发送到 Settings 中配置的转写请求地址，并使用 Settings 中配置的转写模型名称请求转写。
2. THE Transcriber SHALL 在每次转写请求中仅包含以下字段：该 Recording 的音频数据（`file`）、转写模型名称（`model`，取 Settings 中配置的值）、语言列表（`languages[]`，仅含单个值 "en"；不发送单数形式的 `language` 字段）、值为该 Chapter 当前已保存 Brief_Summary 的提示文本字段（`prompt`）、以及值为该 Chapter 当前已保存 Brief_Keywords 各条目的关键词列表字段（`keywords[]`，每个条目作为一个数组元素）；IF Brief_Summary 为空字符串，THEN THE Transcriber SHALL 省略 `prompt` 字段；IF Brief_Keywords 为空列表，THEN THE Transcriber SHALL 省略 `keywords[]` 字段；两种情况下均不以 Script 或任何其他文本代替。
3. THE Transcriber SHALL 保证转写请求体中除音频字节外的每一个文本字段值仅为 "en"、转写模型名称、Brief_Summary 文本本身或 Brief_Keywords 中的单个条目，请求体中不出现 Script 文本、任何 Sentence_Item 的原文或待比对文本、Chapter 标题、此前的 Transcript 或 Comparison_Result 的任何内容。
4. THE Transcriber SHALL 把每次转写请求作为一次独立的、无状态的 HTTP 请求发出，不携带 Cookie，也不包含来自 Brief 生成请求、此前任何转写请求或其响应的会话标识、对话标识或响应标识。
5. THE Transcriber SHALL 把 Brief_Summary（不超过 60 个单词，由 Requirement 5 保证）与 Brief_Keywords（不超过 40 个条目，由 Requirement 5 保证）原样发送，不做截断；IF Transcription_Provider 因提示文本过长而拒绝该请求，THEN THE Transcriber SHALL 对同一 Recording 立即重试一次，重试请求省略 `prompt` 字段并保留 `keywords[]` 字段（如有）；IF 重试请求仍失败，THEN THE Transcriber SHALL 按第 9 条中的"其他错误"类别处理，且不再自动重试。
6. WHILE 某个 Chapter 的 Brief 生成请求尚未完成时有 Recording 保存完成，THE Transcriber SHALL 使用 Local_DB 中该 Chapter 当前已保存的 Brief_Summary 与 Brief_Keywords（可能分别为空字符串与空列表）立即发起转写，不等待 Brief 生成完成。
7. WHILE 某条 Recording 的转写请求进行中，THE Web_UI SHALL 在该 Recording 旁显示"转写中"状态，允许用户通过 Player 回听该 Recording，并禁用该 Recording 的"重新转写"控件。
8. WHEN Transcription_Provider 返回成功响应时，THE Transcriber SHALL 把返回的文本作为 Transcript 与该 Recording 关联并写入 Local_DB，替换该 Recording 此前已保存的 Transcript（如有），使每条 Recording 在任一时刻最多关联一个 Transcript；且 THE Web_UI SHALL 在保存完成后 1 秒内清除"转写中"状态、显示该 Transcript 全文，并提供可用的"重新转写"控件。
9. IF 转写请求失败（Transcription_Provider 返回鉴权失败、配额不足或其他错误响应；网络不可达；或发出请求后 60 秒内未收到完整响应），THEN THE Transcriber SHALL 中止该请求且不自动重试，保留该 Recording 此前已保存的 Transcript（如有），且 THE Web_UI SHALL 在该 Recording 旁显示"转写失败"状态与错误类别说明（区分鉴权失败、配额不足、网络超时或不可达、其他错误四类），保留该 Recording 及其回听能力，并提供可用的"重新转写"控件。
10. WHEN 用户点击某条处于非"转写中"状态的 Recording 的"重新转写"控件时，THE Transcriber SHALL 对同一条 Recording 按第 1 至第 6 条的方式再次发起转写请求，使用发起时 Local_DB 中该 Chapter 当前已保存的 Brief_Summary 与 Brief_Keywords，并把该 Recording 的状态置为"转写中"。
11. IF Transcription_Provider 返回成功响应但返回文本去除空白后为空，THEN THE Transcriber SHALL 仍把空 Transcript 与该 Recording 关联保存，且 THE Web_UI SHALL 在该 Recording 旁显示未识别出任何文字的提示，并提供可用的"重新转写"控件。
12. IF 一条 Recording 保存完成时 Settings 中的 API Key 为空或缺失，THEN THE Transcriber SHALL 不向转写请求地址发出任何请求，且 THE Web_UI SHALL 在该 Recording 旁显示"转写失败"状态与"鉴权失败"类别说明（指出 API Key 未配置），保留该 Recording 及其回听能力，并提供可用的"重新转写"控件。
13. WHEN Local_Server 启动时，IF Local_DB 中存在状态为"转写中"的 Recording，THEN THE Local_Server SHALL 在 Web_UI 加载前把这些 Recording 的状态置为"转写失败"（类别为"其他错误"），保留其 Recording_File 与回听能力，并使其"重新转写"控件可用。
14. IF 一条 Recording 的 Recording_File 大小超过 25 MB（Transcription_Provider 的单文件上限），THEN THE Transcriber SHALL 不向转写请求地址发送该 Recording，且 THE Web_UI SHALL 在该 Recording 旁显示"录音文件过大"的错误提示（含实际大小与 25 MB 上限），保留该 Recording 及其回听能力；该情形下"重新转写"控件 SHALL 保持可用但触发后得到相同的提示。（说明：30 分钟 webm/opus 录音通常约 15 MB，本条为边界情形。）

### Requirement 7: 台词本导入与章节管理

**User Story:** 作为用户，我想把播客的台词本导入系统，每一份台词本就是一个章节，这样我的练习像专辑里的一首首歌一样被组织起来。

#### Acceptance Criteria

1. THE Web_UI SHALL 提供"新建 Chapter"入口，允许用户输入 1 到 100 个字符（去除首尾空白后计）的 Chapter 标题，并以两种互斥的方式之一提供 Script 文本：直接粘贴文本，或上传 Pdf_File 由 Pdf_Extraction 提取文本后填入同一 Script 文本框（Requirement 17）；两种方式得到的 Script 文本在提交时应用相同的校验规则（第 8 至第 10 条）。
2. WHEN 用户提交新建 Chapter 且标题与 Script 文本均通过校验时，THE Trainer SHALL 把粘贴的文本保存为该 Chapter 的 Script，调用 Sentence_Splitter 生成 Sentence_Item 列表，把每个 Sentence_Item 的初始状态设为未通过、Sentence_Score 设为 0，把 Brief_Summary 初始化为空字符串、Brief_Keywords 初始化为空列表，写入 Local_DB，在 1 秒内切换到该 Chapter 的视图，并按 Requirement 5 触发 Brief 生成。
3. THE Web_UI SHALL 在主界面展示全部 Chapter 的列表，每项显示标题、Sentence_Item 总数、已通过数量、最近一次 Chapter_Score（无 Comparison_Result 时显示"未比对"）与最近练习时间；最近练习时间取该 Chapter 的 Practice_Log 中最新一条记录的时间，无 Practice_Log 的 Chapter 显示"未练习"；列表按最近练习时间倒序排列，无 Practice_Log 的 Chapter 按创建时间倒序排在其后。
4. WHEN 用户选择一个 Chapter 时，THE Web_UI SHALL 在 1 秒内展示该 Chapter 的 Brief、Sentence_Item 列表、Chapter_Recording、Comparison_Result 与 Practice_Log；其中 Brief、Chapter_Recording、Comparison_Result 或 Practice_Log 尚不存在时，对应区域显示"暂无"状态提示而不是空白。
5. THE Web_UI SHALL 允许用户在 Chapter 视图中修改 Chapter 标题与 Script 文本，修改时对标题与 Script 文本应用与新建 Chapter 相同的校验规则；仅修改标题并保存时，THE Trainer SHALL 不改变任何 Sentence_Item 的状态与 Sentence_Score、Brief、Recording、Comparison_Result 与 Practice_Log。
6. WHEN 用户修改 Script 文本并确认保存时，THE Trainer SHALL 用新文本替换该 Chapter 的 Script，调用 Sentence_Splitter 重新生成 Sentence_Item 列表，把所有 Sentence_Item 的状态重置为未通过、Sentence_Score 重置为 0，删除该 Chapter 的 Comparison_Result 与全部 Item_Recording（含 Recording_File）及其 Transcript，保留 Chapter_Recording 与 Practice_Log，并按 Requirement 5 重新触发 Brief 生成（成功后覆盖原 Brief_Summary 与 Brief_Keywords）。
7. WHEN 用户删除 Chapter 时，THE Web_UI SHALL 要求用户二次确认；用户确认后，THE Trainer SHALL 删除该 Chapter 及其 Script、Brief、全部 Sentence_Item、全部 Recording（含 Local_DB 元数据与 Recording_File）与 Transcript、Comparison_Result 与 Practice_Log，并返回 Chapter 列表；用户取消时，THE Trainer SHALL 不修改任何数据并停留在当前视图。
8. IF 用户提交的 Script 文本去除空白后为空，THEN THE Web_UI SHALL 拒绝创建或保存 Chapter，显示说明文本为空的错误提示，并保留用户已输入的标题与文本供其修改。
9. IF 用户提交的 Chapter 标题去除首尾空白后为空或超过 100 个字符，THEN THE Web_UI SHALL 拒绝创建或保存 Chapter，显示说明标题长度要求的错误提示，并保留用户已输入的标题与文本供其修改。
10. IF 用户提交的 Script 文本超过 50,000 个字符，THEN THE Web_UI SHALL 拒绝创建或保存 Chapter，显示说明文本长度上限的错误提示，并保留用户已输入的标题与文本供其修改。
11. IF 用户修改 Script 文本并保存时该 Chapter 已存在任一 Recording、Comparison_Result 或处于通过状态的 Sentence_Item，THEN THE Web_UI SHALL 在执行保存前要求用户二次确认，并在确认提示中说明保存将重置全部 Sentence_Item 状态与分数、删除 Comparison_Result 与单句录音、并重新生成 Brief；用户取消时，THE Trainer SHALL 不修改任何数据。

### Requirement 8: 台词本切句

**User Story:** 作为用户，我想台词本被自动切成一句一句，这样我能针对每一句单独练习和重录。

#### Acceptance Criteria

1. WHEN 接收到 Script 文本时，THE Sentence_Splitter SHALL 在以下两类位置切分文本，并按原文出现顺序生成 Sentence_Item 列表：(a) 英文句末标点（句号 "."、问号 "?"、感叹号 "!"，以及紧随其后的任意数量右引号或右括号）之后紧跟空白字符或文本结尾的位置；(b) 每一个换行符处（不含句末标点的整行文本也作为一个 Sentence_Item）。
2. THE Sentence_Splitter SHALL 不在以下句点处切分：(a) 句点前为预定义缩写列表中的词（列表至少包含 "Mr."、"Mrs."、"Ms."、"Dr."、"Prof."、"Sr."、"Jr."、"St."、"vs."、"etc."、"e.g."、"i.e."、"a.m."、"p.m."、"U.S."、"U.K."）；(b) 句点前后均为数字且中间无空白（如 "3.5"、"1.000"）；(c) 句点前为单个大写字母且其前一个字符为句点或空白（如 "J. K."）。
3. THE Sentence_Splitter SHALL 为每个 Sentence_Item 提供三项内容：从 1 开始连续递增的序号、去除首尾空白后的原文（保留原有大小写、标点与内部空白，用于界面展示）、以及待比对文本（用于 Comparator 比对）；WHERE 该 Sentence_Item 不含说话人标记，待比对文本与原文相同。
4. THE Sentence_Splitter SHALL 保证对任意 Script 文本，把输出的全部 Sentence_Item 原文按序号顺序用单个空格拼接后经 Normalizer 处理的结果，与"参考文本"经 Normalizer 处理的结果逐字符相同（切句不丢字、不改字、不改序）；其中"参考文本"定义为：把原 Script 按换行符切分为行后，删除第 6 条所述被丢弃的行（空行、仅含空白的行、仅含第 5 条定义的说话人标记与空白的行），再把其余各行按原顺序用换行符重新拼接得到的文本。
5. IF 某个 Sentence_Item 的原文以说话人标记开头（说话人标记定义为：位于一行行首、由不超过 3 个单词组成、总长度不超过 30 个字符、不含句末标点、且紧跟英文冒号 ":" 的片段，如 "Lindsay:"、"Michelle:"、"Host 1:"），THEN THE Sentence_Splitter SHALL 把该说话人标记及其后的空白从该 Sentence_Item 的待比对文本中剔除，但在原文中完整保留；同一行中由该说话人引出的后续 Sentence_Item 不受影响。
6. IF 切分得到的某个片段去除说话人标记与空白后为空（包括空行、仅含空白的行、以及仅由一个说话人标记与空白组成的行，如单独一行的 "Lindsay:"），THEN THE Sentence_Splitter SHALL 丢弃该片段、不生成任何 Sentence_Item（该说话人标记也不附加到相邻行的 Sentence_Item 上），且不中断对其余文本的切分；IF 整个 Script 去除空白后为空，THEN THE Sentence_Splitter SHALL 返回空列表而不报错。
7. WHEN 接收到长度不超过 100,000 个字符的 Script 文本时，THE Sentence_Splitter SHALL 在 1 秒内完成切分并返回 Sentence_Item 列表。

### Requirement 9: 文本规范化

**User Story:** 作为用户，我想比对时忽略大小写、标点这类与"能否被听懂"无关的差异，这样只有真正没被识别出的词才算错。

#### Acceptance Criteria

1. THE Normalizer SHALL 把输入文本中的所有字母字符（含带变音符号的拉丁字母）统一为小写，数字字符保持原样。
2. THE Normalizer SHALL 把输入文本中每个 Unicode 标点类别（P*，含句末标点、逗号、引号、括号、破折号、省略号）的字符替换为一个空格；但当撇号（'）或连字符（-）两侧均紧邻字母或数字时（如 "don't"、"well-known"），THE Normalizer SHALL 原样保留该字符；撇号或连字符位于单词首尾或任一侧为空白时视为标点去除。
3. THE Normalizer SHALL 在执行标点去除之前，把弯单引号/弯撇号（U+2018、U+2019）统一为直撇号（U+0027），把弯双引号（U+201C、U+201D）统一为直双引号（U+0022）。
4. THE Normalizer SHALL 把输入文本中任意连续的空白字符（空格、制表符、换行符、不换行空格 U+00A0）合并为单个半角空格，并去除首尾空白。
5. THE Normalizer SHALL 使用 Equivalence_Table 做等价形式展开：表中每一行由一个表层形式（全小写，可含直撇号 ' 与连字符 -，可由不超过 3 个以单个空格分隔的单词组成）与唯一一个规范形式组成；对于表中每一行，WHEN 输入文本中出现与该表层形式整词匹配的片段（匹配边界定义为：片段两侧均为空白、文本边界或 Unicode 标点类别 P* 的字符，且表层形式自身首尾的撇号不视为边界），THE Normalizer SHALL 把该片段替换为对应的规范形式，并保留片段两侧的字符不变（如 "i'm," 展开为 "i am,"）；同一位置可被多行匹配时选取表层形式字符数最多的一行；每个表层形式在表中只允许出现一次、只对应一个规范形式；对照表之外的形式不做替换。
6. THE Normalizer SHALL 对任意输入文本满足幂等：对 Normalizer 的输出再次执行 Normalizer，得到的结果与该输出逐字符相同。
7. THE Normalizer SHALL 按以下顺序产生输出：引号与撇号统一（第 3 条）→ 小写化（第 1 条）→ 等价形式展开（第 5 条）→ 标点去除（第 2 条）→ 空白合并与首尾去除（第 4 条）；对于同一输入，两次执行 SHALL 得到逐字符相同的输出。
8. IF 输入文本为空字符串、仅包含空白、或经规范化后不剩任何字母或数字字符，THEN THE Normalizer SHALL 返回空字符串，且不报错。
9. THE Normalizer SHALL 不对输入文本做第 1 至第 5 条之外的任何字符改动（不做 Equivalence_Table 之外的拼写修正、英美拼写转换或数字与英文数词互换，不去除或增加单词）。
10. THE Equivalence_Table SHALL 至少覆盖以下四类表层形式，并为每类规定规范形式：(a) 缩略形式，规范形式为完整展开形式，至少包含 "i'm"→"i am"、"it's"→"it is"、"don't"→"do not"、"gonna"→"going to"、"wanna"→"want to"、"gotta"→"got to"、"'cause"→"because"、"kinda"→"kind of"、"lemme"→"let me"、"gimme"→"give me"、"y'all"→"you all"、"ain't"→"is not"，多义缩略（如 "it's"、"i'd"）只对应一个规范形式；(b) 0 到 100 的全部基数词（含 "twenty five" 与 "twenty-five" 两种多词写法）以及整数词 "hundred"、"thousand"、"million"，规范形式为阿拉伯数字形式（如 "twenty"→"20"、"twenty-five"→"25"、"hundred"→"100"、"thousand"→"1000"、"million"→"1000000"），该范围之外的数词（如 "one hundred twenty three"、"2.5"）不做替换、原样保留；(c) 英式/美式拼写对，规范形式为美式拼写，至少包含 "colour"→"color"、"favourite"→"favorite"、"realise"→"realize"、"centre"→"center"、"theatre"→"theater"、"travelling"→"traveling"；(d) 口语变体拼写，至少包含 "ok"→"okay"、"yep"→"yeah"、"ya"→"yeah"、"'em"→"them"、"till"→"until"、"'til"→"until"、"alright"→"all right"。
11. THE Equivalence_Table SHALL 以仓库中单个源文件的形式保存，用户通过在该文件中新增行即可扩展对照表而无需修改 Normalizer 的其他代码；THE Equivalence_Table SHALL 满足闭包：表中每一个规范形式（以及规范形式按单个空格切分得到的每个单词）在作为输入经第 5 条处理时映射到其自身，且规范形式中不包含任何会被第 2 条去除的字符以外的标点，以保证第 6 条的幂等成立；WHEN Local_Server 启动时，THE Local_Server SHALL 校验 Equivalence_Table 的闭包与表层形式唯一性，IF 校验失败，THEN THE Local_Server SHALL 在标准错误输出打印指出违规行的错误信息并以非零退出码退出。

### Requirement 10: 整章比对与评分

**User Story:** 作为用户，我想在整章录音转写完成后，看到每一句是否被识别对、哪些词没被识别对，以及一个由匹配单词数算出的分数，这样我知道该重练哪里、整章离"全部被听懂"还有多远。

#### Acceptance Criteria

1. WHEN 一条 Chapter_Recording 的 Transcript 保存完成时，THE Comparator SHALL 把经 Normalizer 处理的 Transcript 与该 Chapter 当前全部 Sentence_Item 的待比对文本（经 Normalizer 处理）按第 2 条定义的对齐规则比对，生成一条与该 Chapter_Recording 关联的 Comparison_Result，其中每个 Sentence_Item 恰好对应一条判定记录（含通过/未通过状态、未匹配单词列表、实际识别出的单词、Sentence_Score），且 Comparison_Result 包含一个 Chapter_Score；在 Script 与 Transcript 各不超过 50,000 个字符时，THE Comparator SHALL 在 3 秒内完成生成。
2. THE Comparator SHALL 按以下规则对齐与比对，不调用任何外部服务或 AI 模型，不对发音、语调、流利度做任何评价：(a) "单词"指 Normalizer 输出按单个空格切分得到的非空片段，两个单词仅在字符串逐字符相同时视为一致，不做拼写近似、同音或编辑距离容错；(b) 把全部 Sentence_Item 的待比对文本经 Normalizer 处理后的单词序列按 Script 顺序首尾相接，记为 Script 单词序列 S，把 Transcript 经 Normalizer 处理后的单词序列记为 T；(c) 在 S 与 T 之间建立顺序保持的一对一匹配：每个匹配对的两个单词一致，S 与 T 中每个单词各至多属于一个匹配对，任意两个匹配对在 S 中的先后顺序与在 T 中的先后顺序相同，且匹配对数量等于满足上述条件的所有匹配中可达到的最大值（即 S 与 T 的最长公共子序列长度）；(d) 当存在多个数量相同的最大匹配时，选取按 S 顺序逐个比较、各匹配对所用 T 位置最靠前的那一个；(e) 某个 Sentence_Item "匹配到的单词"即该 Sentence_Item 的单词中属于匹配对的那些；对同一 Transcript 与同一 Sentence_Item 列表两次执行 SHALL 得到完全相同的 Comparison_Result。
3. WHEN 某个 Sentence_Item 经 Normalizer 处理后的全部单词均为第 2 条定义的匹配到的单词时，THE Comparator SHALL 把该 Sentence_Item 标记为通过，且未匹配单词列表为空。
4. WHEN 某个 Sentence_Item 经 Normalizer 处理后至少有 1 个单词不属于任何匹配对时，THE Comparator SHALL 把该 Sentence_Item 标记为未通过，记录未匹配单词列表（保持其在 Sentence_Item 中的原始顺序，重复出现的单词按出现次数逐个记录），并记录该 Sentence_Item 对应片段中实际识别出的单词；其中"对应片段"定义为 T 中从"该 Sentence_Item 之前全部 Sentence_Item 的最后一个匹配对所在 T 位置之后"（不存在时为 T 的开头）到"该 Sentence_Item 之后全部 Sentence_Item 的第一个匹配对所在 T 位置之前"（不存在时为 T 的结尾）的单词，"实际识别出的单词"为对应片段中不属于任何匹配对的单词并保持其在 T 中的顺序；若对应片段中没有这样的单词，则记录为空列表。
5. THE Comparator SHALL 把 Sentence_Item 中每一个不属于匹配对的单词（无论 Transcript 中是否在其他位置出现相同单词，包括被遗漏、被识别为其他单词、顺序颠倒的情况）各计为 1 个未匹配单词；T 中不属于任何匹配对的单词（含 Script 以外的额外单词、重复朗读的单词与顺序颠倒的单词）不计入任何 Sentence_Item 的未匹配单词，也不降低任何 Sentence_Item 的 Sentence_Score。
6. THE Comparator SHALL 为每个总单词数大于 0 的 Sentence_Item 计算 Sentence_Score：匹配到的单词数等于总单词数时为 100；匹配到的单词数为 0 时为 0；其余情况为 round(100 × 匹配到的单词数 ÷ 该 Sentence_Item 经 Normalizer 处理后的总单词数)，四舍五入到整数（小数部分恰为 0.5 时向上取整），且结果限制在 1 到 99 之间（计算得 100 时记为 99，计算得 0 时记为 1）；其中匹配到的单词数 = 总单词数 − 未匹配单词数。
7. THE Comparator SHALL 保证对任意比对输入：某个 Sentence_Item 的 Sentence_Score 等于 100 当且仅当该 Sentence_Item 被标记为通过；Sentence_Score 等于 0 当且仅当该 Sentence_Item 总单词数大于 0 且全部单词均为未匹配。
8. THE Comparator SHALL 计算 Chapter_Score：全部 Sentence_Item 均通过时为 100；全部 Sentence_Item 匹配单词数之和为 0 且总单词数之和大于 0 时为 0；其余情况为 round(100 × 全部 Sentence_Item 匹配单词数之和 ÷ 全部 Sentence_Item 经 Normalizer 处理后总单词数之和)，四舍五入到整数（小数部分恰为 0.5 时向上取整），且结果限制在 1 到 99 之间；THE Comparator SHALL 保证当且仅当全部 Sentence_Item 均通过时 Chapter_Score 等于 100。
9. IF 某个 Sentence_Item 经 Normalizer 处理后的总单词数为 0，THEN THE Comparator SHALL 把该 Sentence_Item 标记为通过、Sentence_Score 置为 100、未匹配单词列表与实际识别出的单词均置为空，并在 Chapter_Score 的分子与分母中均以 0 计入；IF 全部 Sentence_Item 的总单词数之和为 0，THEN THE Comparator SHALL 把 Chapter_Score 置为 100。
10. WHEN Comparison_Result 生成完成时，THE Web_UI SHALL 在 1 秒内按 Sentence_Item 的 Script 顺序以逐句列表展示 Comparison_Result，每句旁显示其 Sentence_Score，通过的句子与未通过的句子使用两种互不相同的视觉标记，未通过句子中的每个未匹配单词使用与该句其余单词不同的视觉标记显示（同一单词在句中多次出现时仅标记被计为未匹配的那些出现位置）；并在 Chapter 视图顶部同时显示 Chapter_Score 与"通过句数/总句数"，其中总句数为该 Chapter 全部 Sentence_Item 的数量（含总单词数为 0 的 Sentence_Item）。
11. WHEN Comparison_Result 生成完成时，THE Local_Server SHALL 在 1 秒内把该结果（含每句的状态、未匹配单词、实际识别单词、Sentence_Score 与 Chapter_Score，以及所关联的 Chapter_Recording）写入 Local_DB，把该结果设为该 Chapter 的当前 Comparison_Result，并把 Chapter 中每个 Sentence_Item 的当前状态与 Sentence_Score 更新为该 Comparison_Result 中对应的值，覆盖此前的值；IF 同一 Chapter 有多条 Chapter_Recording 的 Transcript 先后保存完成，THEN THE Local_Server SHALL 按 Transcript 保存完成的先后顺序依次处理，使最终的当前 Comparison_Result 与各 Sentence_Item 状态对应于 Transcript 保存时间最晚的那条 Chapter_Recording。
12. IF Transcript 经 Normalizer 处理后为空（不含任何单词），THEN THE Comparator SHALL 把该 Chapter 的全部总单词数大于 0 的 Sentence_Item 标记为未通过、Sentence_Score 置为 0、把每句全部单词记录为未匹配、实际识别出的单词置为空，并生成 Chapter_Score 为 0 的 Comparison_Result（全部 Sentence_Item 总单词数为 0 的情况按第 9 条处理）。
13. IF Comparator 在比对过程中发生错误导致无法生成 Comparison_Result，或 Local_Server 写入 Comparison_Result 到 Local_DB 失败，THEN THE Web_UI SHALL 在 1 秒内向用户显示一条指明比对失败的错误提示，且 THE Local_Server SHALL 保留该 Chapter_Recording、Transcript、该 Chapter 此前的当前 Comparison_Result 以及各 Sentence_Item 比对前的状态与 Sentence_Score 不变。
14. IF 一条 Chapter_Recording 的 Transcript 保存完成时，该 Chapter 的 Script 已在该 Chapter_Recording 创建之后被修改并保存（Sentence_Item 列表已重建），THEN THE Comparator SHALL 不为该 Transcript 生成 Comparison_Result、不更改任何 Sentence_Item 的状态与 Sentence_Score，且 THE Web_UI SHALL 显示一条说明 Script 已变更、需重新录制整章的提示，同时保留该 Chapter_Recording 与 Transcript 供回听。

### Requirement 11: 单句重练

**User Story:** 作为用户，我想点击任何一个未通过的句子，针对它重新录音并立即验证，这样我可以反复练到被识别对为止。

#### Acceptance Criteria

1. WHILE 用户处于某个 Chapter 视图时，THE Web_UI SHALL 在该 Chapter 每一个状态为未通过的 Sentence_Item 旁显示"重练"控件，且列表中未通过的 Sentence_Item 数量与该 Chapter 当前状态为未通过的 Sentence_Item 总数一致。
2. WHEN 用户在某个 Sentence_Item 上点击"重练"时，THE Web_UI SHALL 在 1 秒内进入该 Sentence_Item 的重练视图，显示该句原文（含大小写与标点）、该句当前的 Sentence_Score 与未匹配单词列表（若有）、该句现有 Item_Recording 的播放控件（若有），以及"开始录音"控件。
3. WHEN 用户在重练视图中点击"停止录音"且生成的 Recording 时长不小于 1 秒时，THE Recorder SHALL 把该 Recording 标记为该 Sentence_Item 的 Item_Recording 并上传到 Local_Server 保存。
4. WHEN 一条 Item_Recording 保存完成且 API Key 已配置时，THE Transcriber SHALL 按 Requirement 6 自动对该 Item_Recording 发起转写，并由 Web_UI 在重练视图中显示转写进行中状态。
5. WHEN Item_Recording 的 Transcript 保存完成时，THE Comparator SHALL 仅把经 Normalizer 处理的该 Transcript 与对应的单个 Sentence_Item 经 Normalizer 处理后的单词序列比对，采用与整章比对相同的判定规则与 Sentence_Score 公式（Requirement 10 第 3 至第 7 条、第 9 条），并把该 Sentence_Item 的状态与 Sentence_Score 设为本次结果（包括由"已通过"变为"未通过"、分数下降的情况），同时用本次结果替换该 Sentence_Item 的未匹配单词列表与实际识别出的单词。
6. WHEN 单句比对完成时，THE Web_UI SHALL 在 1 秒内于重练视图中显示该 Sentence_Item 本次的通过/未通过状态、Sentence_Score、高亮的未匹配单词及实际识别出的单词，并保留"再次重练"控件与新 Item_Recording 的播放控件。
7. THE Web_UI SHALL 在每一个状态为已通过的 Sentence_Item 旁同样显示"重练"控件，点击后的行为与未通过的 Sentence_Item 一致。
8. WHEN 某个 Sentence_Item 的单句比对完成时，THE Local_Server SHALL 在该 Chapter 的 Practice_Log 中追加 1 条记录，包含比对完成时间、Sentence_Item 标识与原文、通过/未通过状态、Sentence_Score 与未匹配单词列表。
9. IF Item_Recording 的转写请求失败，THEN THE Trainer SHALL 保持该 Sentence_Item 的状态、Sentence_Score 与未匹配单词列表不变，在重练视图中显示可读的错误信息，保留该 Item_Recording，并提供"重新转写"控件，且不向 Practice_Log 追加记录。
10. WHILE 某个 Sentence_Item 的重练录音或转写进行中，THE Web_UI SHALL 禁止触发 Chapter 级别的"开始录音"以及其他 Sentence_Item 的"重练"。
11. WHEN 用户在重练视图中点击"返回"时，THE Web_UI SHALL 回到该 Chapter 视图，且 Sentence_Item 列表与"通过句数/总句数"计数反映本次重练后的最新状态、Sentence_Score 与未匹配单词。
12. WHEN 某个 Sentence_Item 的单句比对完成时，THE Web_UI SHALL 保持 Chapter 视图顶部显示的 Chapter_Score 为最近一次 Chapter_Recording 的 Comparison_Result 中的值不变（Chapter_Score 仅由整章比对产生），并在该数值旁标明其来源时间。

### Requirement 12: 录音回听（镜子练习）

**User Story:** 作为用户，我想点击任意一段录音就能听到自己的版本，这样之后听原版播客时，大脑能自动对比和矫正。

#### Acceptance Criteria

1. THE Player SHALL 通过 Local_Server 为每条 Recording 提供的音频地址加载该 Recording 的音频，该地址仅能返回 Local_DB 中存在对应 Recording 行的 Recording_File。
2. WHEN 用户点击某个带有 Item_Recording 的 Sentence_Item 的播放控件时，THE Player SHALL 在 0.5 秒内开始播放该 Item_Recording，并在该 Sentence_Item 旁显示播放中状态。
3. WHEN 用户点击 Chapter_Recording 的播放控件时，THE Player SHALL 在 1 秒内开始播放该 Chapter_Recording，并以"分:秒"格式显示已播放时长与总时长，已播放时长每秒至少刷新 1 次。
4. WHILE 播放进行中，THE Player SHALL 显示暂停控件（点击后停在当前位置，并可从该位置继续播放）与停止控件（点击后结束播放，并把播放进度重置为起点）。
5. WHEN 用户在一段录音播放中点击另一段录音的播放控件时，THE Player SHALL 停止当前播放、把被停止录音的进度重置为起点，并在 0.5 秒内开始播放新选中的录音。
6. THE Web_UI SHALL 在每个 Sentence_Item 旁显示播放控件：有 Item_Recording 时该控件为可点击状态并显示该录音时长（"分:秒"）；无 Item_Recording 时该控件为禁用状态，点击不产生任何响应。
7. WHEN 一段录音播放至末尾时，THE Player SHALL 结束播放，隐藏暂停与停止控件，并把该录音的进度显示重置为起点。
8. IF 录音音频无法从 Local_Server 加载或无法解码，THEN THE Player SHALL 在 2 秒内显示指出该录音无法播放的错误提示，保留该 Recording 不删除，并保持其他录音的播放控件可用。
9. WHILE 录音进行中，THE Player SHALL 把全部播放控件置为禁用状态，不响应点击，以避免扬声器声音被麦克风录入。

### Requirement 13: 只保留最新录音

**User Story:** 作为用户，我只关心"现在能不能被听懂"，所以同一对象重录后旧录音应被删除，这样界面与存储都简单，也不会诱使我纠结历史版本。

#### Acceptance Criteria

1. WHEN 某个 Sentence_Item 的新 Item_Recording 保存成功时，THE Local_Server SHALL 在 1 秒内删除该 Sentence_Item 之前的 Item_Recording（Local_DB 元数据行与 Recording_File）及其 Transcript，且 Web_UI 上该 Sentence_Item 的播放控件自此只指向新 Item_Recording。
2. WHEN 某个 Chapter 的新 Chapter_Recording 保存成功时，THE Local_Server SHALL 在 1 秒内删除该 Chapter 之前的 Chapter_Recording（Local_DB 元数据行与 Recording_File）、其 Transcript 与基于它生成的 Comparison_Result，并保留该 Chapter 下各 Sentence_Item 已有的 Item_Recording、Transcript、状态与 Sentence_Score 不变。
3. THE Local_Server SHALL 在每次保存或删除操作完成后，为每个 Sentence_Item 最多保留 1 条 Item_Recording，为每个 Chapter 最多保留 1 条 Chapter_Recording，且刷新页面、重新打开 Web_UI 或重启 Local_Server 后被删除的 Recording 与 Transcript 不可再被访问或回放（对应音频地址返回"不存在"响应）。
4. IF 新 Recording（Item_Recording 或 Chapter_Recording）已保存成功但其转写失败，THEN THE Local_Server SHALL 仍保留该新 Recording 并按第 1、2 条删除旧 Recording 及关联数据（以"最新一次朗读"为准），同时保持相关 Sentence_Item 的当前通过/未通过状态与 Sentence_Score 不变，直到新的 Comparison_Result 生成后再更新。
5. WHEN 旧 Recording 被删除时，THE Trainer SHALL 保留 Practice_Log 中与该次练习相关的记录（时间、对象、结果、分数）不变，仅删除音频与 Transcript，且该条 Practice_Log 记录不再提供已删除音频的回放控件。
6. IF 新 Recording 未能保存成功（包括因时长小于 1 秒被丢弃、上传失败、Recording_File 写入失败或 Local_DB 写入失败），THEN THE Local_Server SHALL 保持该对象原有的 Recording、Transcript 与 Comparison_Result 完全不变，且 THE Web_UI SHALL 显示指出保存失败原因的错误提示。

### Requirement 14: 练习记录与回顾

**User Story:** 作为用户，我想在章节视角下回顾"这一首歌我练到什么程度"，这样我知道哪些句子已经过了、哪些还没有、整章分数是多少。

#### Acceptance Criteria

1. WHEN 一条 Chapter_Recording 的 Comparison_Result 保存完成时，THE Local_Server SHALL 在该 Chapter 的 Practice_Log 中追加一条记录类型为"整章"的记录，包含完成时间（精确到秒）、Chapter_Score、本次通过的 Sentence_Item 数量、该 Chapter 的 Sentence_Item 总数以及本次未通过的 Sentence_Item 标识列表。
2. WHEN 用户进入 Chapter 视图时，THE Web_UI SHALL 展示该 Chapter 的全部 Practice_Log 记录（包含"整章"记录与单句重练记录），按记录时间从新到旧排序，每条记录显示记录时间与记录类型；"整章"记录另显示 Chapter_Score、通过句数与总句数，单句重练记录另显示该 Sentence_Item 原文、通过/未通过状态、Sentence_Score 与未匹配单词列表。
3. WHILE 用户停留在 Chapter 视图，THE Web_UI SHALL 显示该 Chapter 当前状态为通过的 Sentence_Item 数量与 Sentence_Item 总数，以及最近一次整章比对的 Chapter_Score（无 Comparison_Result 时显示"未比对"），并在任一 Sentence_Item 状态变化后 1 秒内更新通过数量。
4. THE Web_UI SHALL 在 Chapter 视图中提供"全部"、"未通过"、"已通过"三个互斥的筛选项，默认选中"全部"；WHEN 用户选择某个筛选项时，THE Web_UI SHALL 仅展示当前状态符合该筛选项的 Sentence_Item，并保持 Sentence_Item 在 Script 中的原有顺序。
5. THE Trainer SHALL 在 Practice_Log 的记录与展示中仅包含以下事实字段：记录时间、记录类型、对象（Chapter 或 Sentence_Item 标识及原文）、通过/未通过状态、Sentence_Score 或 Chapter_Score、通过句数与总句数、未匹配单词列表；THE Trainer SHALL 不在 Practice_Log 的任何位置展示发音、语调或流利度评价、排名、连续练习天数、与其他记录的对比提示（如"比上次提高"）或任何对用户表现作出评价的文案。
6. IF 该 Chapter 的 Practice_Log 中没有任何记录，THEN THE Web_UI SHALL 在 Practice_Log 区域显示表示"尚无练习记录"的提示，不显示空列表。
7. IF 用户选择的筛选项下没有任何符合条件的 Sentence_Item，THEN THE Web_UI SHALL 在 Sentence_Item 列表区域显示表示"该筛选条件下无句子"的提示，并保持筛选项处于选中状态。
8. WHEN 用户修改 Script 并保存导致 Sentence_Item 列表重新生成时，THE Trainer SHALL 保留该 Chapter 修改前的全部 Practice_Log 记录，且单句重练记录仍以保存时记录的 Sentence_Item 原文与 Sentence_Score 展示，不因新旧 Sentence_Item 标识不对应而丢失或显示为空。

### Requirement 15: 本地持久化

**User Story:** 作为用户，我想关闭浏览器、重启本地服务甚至重启电脑后再打开，所有章节、录音、比对结果和记录都还在，这样这个工具才能长期替代我的手工流程。

#### Acceptance Criteria

1. THE Local_Server SHALL 把全部 Chapter、Script、Brief、Sentence_Item（含状态与 Sentence_Score）、Recording 元数据、Transcript、Comparison_Result 与 Practice_Log 持久保存在 Local_DB（data/ 目录下的单个 SQLite 文件）中，并把每条 Recording 的音频字节持久保存为 data/recordings/ 目录下的一个 Recording_File，Recording 元数据中记录该文件相对于 data/recordings/ 目录的相对路径。
2. WHEN 用户刷新页面或重新打开 Web_UI 时，THE Web_UI SHALL 在主界面展示完成前（即 Requirement 1 第 5 条规定的 2 秒内）从 Local_Server 加载全部数据，使每个 Chapter 的标题、Script、Brief、Sentence_Item 状态与 Sentence_Score、Chapter_Recording、Item_Recording、Transcript、Comparison_Result 与 Practice_Log 与最后一次向 Web_UI 返回成功的写入操作完成时的内容一致。
3. WHEN Local_Server 停止后重新启动时，THE Local_Server SHALL 提供与停止前最后一次向 Web_UI 返回成功的写入操作完成时内容一致的全部数据（含 Recording 音频字节与时长），不丢失任何已返回成功的数据。
4. WHEN 任一数据写入操作向 Web_UI 返回成功时，THE Local_Server SHALL 保证该数据已写入磁盘，且在之后的任意读取中（含页面刷新与 Local_Server 重启后）读回的内容（包括 Recording 的音频字节与时长）与写入时的内容逐字节一致。
5. WHEN 保存一条 Recording 时，THE Local_Server SHALL 把 Recording_File 写入与 Local_DB 元数据写入作为一个整体完成：IF Recording_File 写入成功但 Local_DB 写入失败，THEN THE Local_Server SHALL 删除已写入的 Recording_File；IF Local_DB 写入成功但 Recording_File 写入失败，THEN THE Local_Server SHALL 删除已写入的元数据行；两种情况下均向 Web_UI 返回失败；IF 上述补偿删除本身也失败，THEN THE Local_Server SHALL 仍向 Web_UI 返回失败，并由第 8 条规定的启动一致性检查在下次启动时清理残留的孤儿文件或孤儿行。
6. WHEN 删除一条 Recording 时，THE Local_Server SHALL 在同一操作中删除其 Local_DB 元数据行、Recording_File 以及与该 Recording 关联的 Transcript 与 Comparison_Result，并保留 Practice_Log 中引用该 Recording 的历史条目；THE Local_Server SHALL 保证任一保存或删除操作完成后，data/recordings/ 目录中的每个文件恰好被 Local_DB 中一条 Recording 行引用，且 Local_DB 中每条 Recording 行引用的 Recording_File 均存在（无孤儿文件、无孤儿行）。
7. WHEN Local_Server 启动且 data/ 目录、data/recordings/ 目录或 Local_DB 文件中任一项不存在时，THE Local_Server SHALL 创建缺失的目录与空的 Local_DB 文件，并以零条数据正常提供服务；IF Local_DB 文件存在但无法打开或无法作为 SQLite 数据库读取，THEN THE Local_Server SHALL 在标准错误输出打印包含该文件路径与失败原因的错误信息并以非零退出码退出，且不新建、覆盖或删除该文件与 data/recordings/ 目录中的任何文件。
8. WHEN Local_Server 启动并成功打开 Local_DB 后，THE Local_Server SHALL 在开始接受 Web_UI 请求前检查 data/recordings/ 与 Local_DB 中 Recording 行的一致性：删除未被任何 Recording 行引用的文件，删除引用了不存在文件的 Recording 行及其关联的 Transcript 与 Comparison_Result，并在标准输出分别打印被删除文件数与被删除 Recording 行数（为 0 时也打印）。
9. IF 写入 Local_DB 或 Recording_File 失败（包括磁盘空间不足、目录不可写），THEN THE Web_UI SHALL 显示包含失败原因与受影响数据对象（如某条 Recording 或 Comparison_Result）的提示，保留浏览器内存中的当前数据供用户继续回听与查看，且 THE Local_Server SHALL 保证此前已向 Web_UI 返回成功的数据在之后的读取中内容不变、不丢失。

### Requirement 16: 功能边界

**User Story:** 作为用户，我希望系统只做"模仿—录音—识别—比对—重练"这一件事，这样我的注意力不会被发音打分、生词本这类东西分散。

#### Acceptance Criteria

1. THE Trainer SHALL 以 Comparator 对经 Normalizer 处理后的 Transcript 与 Sentence_Item 文本的比对结果（即 Requirement 10 定义的"全部单词按顺序出现"规则与 Sentence_Score 公式）作为判定 Sentence_Item 通过与否及计算分数的唯一依据，不以人工评价、音频特征、AI 模型评价或 Transcription_Provider 返回的任何文本以外信息作为判定依据。
2. THE Trainer SHALL 在所有界面中不包含以下任一功能的控件、文案或数据展示：发音、语调或流利度评价（任何以分数、星级或等级表示的此类评价）、音标或发音讲解、语法纠错、词汇表或生词本、单词释义或翻译、社交分享或外部分享链接、排行榜、连续打卡天数、徽章与激励性文案；Sentence_Item 的通过/未通过状态、未匹配单词高亮、通过数量与总数的计数、Sentence_Score 与 Chapter_Score 不属于上述范围。
3. THE Trainer SHALL 把 Script 原文作为唯一的"原唱"参考，在 Sentence_Item 的展示中仅呈现原文（含大小写、标点与说话人标记）、Sentence_Score 与 Comparator 标出的未匹配单词高亮，不显示翻译、注释、释义、音标或语法解释，也不在用户点击或悬停单词时弹出此类内容。
4. THE Trainer SHALL 不提供让用户手动把 Sentence_Item 标记为通过或未通过、或手动修改 Sentence_Score 与 Chapter_Score 的控件；Sentence_Item 状态与分数仅因 Comparator 生成新的比对结果或 Script 修改导致的重置（Requirement 7 第 6 条）而改变。
5. IF Transcription_Provider 的响应中包含识别文字以外的信息（如置信度、逐词时间戳、发音评估、响应中返回的 `languages` 数组或其他检测到的语言信息），THEN THE Trainer SHALL 忽略这些信息，不保存到 Local_DB、不在界面展示、也不用于判定 Sentence_Item 状态或计算分数。
6. THE Trainer SHALL 仅在三类场景下调用外部 AI 服务：Brief 生成（Requirement 5）、语音转写（Requirement 6）与 Pdf_Extraction（Requirement 17）；比对、评分、切句与规范化均在本机以确定性算法完成，对相同输入产生逐字符相同的输出。

### Requirement 17: PDF 台词本导入（LLM 提取）

**User Story:** 作为用户，我想直接上传播客提供的 PDF 台词本，由系统把其中的台词文本提取出来填进新建 Chapter 的表单，这样我不用手动从 PDF 里复制粘贴、清理页眉页脚。

#### Acceptance Criteria

1. THE Web_UI SHALL 在"新建 Chapter"表单中提供"上传 PDF"控件，与"粘贴文本"方式并列；WHEN 用户选择一个文件时，THE Web_UI SHALL 在发起上传前校验该文件的扩展名为 .pdf（不区分大小写）、内容类型为 application/pdf 且大小不超过 32 MB，校验通过后把文件上传到 Local_Server。
2. IF 用户选择的文件扩展名不是 .pdf、内容类型不是 application/pdf、大小超过 32 MB，或 Local_Server 判定其页数超过 100 页，THEN THE Trainer SHALL 拒绝该文件、不发起 Pdf_Extraction 请求、不创建 Chapter，在 Web_UI 中显示指出具体不满足哪一项限制（扩展名、内容类型、大小上限 32 MB、页数上限 100 页）的错误提示，并保留用户已在表单中输入的标题与文本。
3. WHEN Local_Server 收到通过校验的 Pdf_File 且 API Key 已配置时，THE Local_Server SHALL 在 1 秒内向 Settings 中配置的 Chat 请求地址发起一次 Pdf_Extraction 请求，请求使用 Settings 中配置的 Chat 模型名称，以文件输入的方式携带该 Pdf_File 的完整字节，并携带第 4 条规定的提取指令；THE Local_Server SHALL 不使用任何本地 PDF 解析库读取 Pdf_File 的文本内容。
4. THE Local_Server SHALL 在 Pdf_Extraction 请求的指令中要求 Chat_Provider：仅逐字输出 PDF 中的台词文本；保留说话人标记与换行；不输出摘要、翻译、评论、额外标题或任何台词以外的说明文字；跳过明显不属于对话内容的页眉、页脚、页码与广告文字。
5. WHILE 某次 Pdf_Extraction 请求进行中，THE Web_UI SHALL 在"新建 Chapter"表单中显示"PDF 解析中"状态，禁用"上传 PDF"控件与表单的提交控件，并保持标题输入框可编辑。
6. WHEN Chat_Provider 对 Pdf_Extraction 请求返回成功响应且返回文本去除首尾空白后非空时，THE Local_Server SHALL 把去除首尾空白后的文本返回给 Web_UI，且 THE Web_UI SHALL 在收到响应后 1 秒内把该文本填入"新建 Chapter"表单的 Script 文本框、清除"PDF 解析中"状态并恢复提交控件；填入后的文本处于可编辑状态，THE Trainer SHALL 不在此时创建 Chapter 或向 Local_DB 写入任何数据。
7. WHEN 用户在 Pdf_Extraction 完成后提交"新建 Chapter"表单时，THE Trainer SHALL 对标题与 Script 文本框中的当前文本（含用户的后续编辑）应用与粘贴方式完全相同的校验（Requirement 7 第 8 至第 10 条：标题去除首尾空白后 1 到 100 个字符、Script 去除空白后非空、Script 不超过 50,000 个字符）与创建流程（Requirement 7 第 2 条）。
8. WHEN 一次 Pdf_Extraction 请求结束（无论成功或失败）时，THE Local_Server SHALL 在 1 秒内删除该 Pdf_File 在本机的全部临时副本（含内存缓冲以外的任何磁盘文件），且 THE Local_Server SHALL 不把 Pdf_File 的字节、文件名或路径写入 Local_DB、data/ 目录或日志；提取得到的文本仅在用户提交表单后作为 Script 写入 Local_DB。
9. IF Pdf_Extraction 请求失败（Chat_Provider 返回鉴权失败、配额不足或其他错误响应；网络不可达；或发出请求后 60 秒内未收到响应），THEN THE Local_Server SHALL 中止该请求、不自动重试，且 THE Web_UI SHALL 清除"PDF 解析中"状态、显示"PDF 解析失败"状态与错误类别说明（区分鉴权失败、配额不足、网络超时或不可达、其他错误四类）、恢复"上传 PDF"控件以供重试，并保持 Script 文本框可编辑以便用户改用粘贴方式，不创建 Chapter，不修改用户已在表单中输入的标题与文本。
10. IF Chat_Provider 对 Pdf_Extraction 请求返回成功响应但返回文本去除首尾空白后为空字符串，THEN THE Trainer SHALL 按第 9 条中的"其他错误"类别处理，并在错误说明中指出该 PDF 可能为扫描件或纯图片、不含可提取文字。
11. IF 用户上传 Pdf_File 时 API Key 未配置，THEN THE Local_Server SHALL 不发起任何出站网络请求、不保存该文件，且 THE Web_UI SHALL 显示要求先在 Env_File 中配置 API Key（含变量名）并重启 Local_Server 的提示（Requirement 3 第 6 条），并保持粘贴方式可用。
12. THE Local_Server SHALL 把每次 Pdf_Extraction 请求作为一次独立的、无状态的 HTTP 请求发出，请求中不包含来自任何此前请求或响应的会话标识、对话标识或响应标识；THE Local_Server SHALL 仅在向 Settings 中配置的 Chat 请求地址发起该请求时携带 API Key，且返回给 Web_UI 的任何响应（含错误内容）中不包含 API Key 的任何字符（Requirement 3 第 2 至第 3 条）。
13. IF 用户在 Pdf_Extraction 请求进行中离开"新建 Chapter"表单或关闭页面，THEN THE Trainer SHALL 不创建 Chapter、不写入 Local_DB，且 THE Local_Server SHALL 在该请求结束后按第 8 条删除 Pdf_File 的临时副本并丢弃提取结果。
