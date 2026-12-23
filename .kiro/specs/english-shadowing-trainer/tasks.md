# Implementation Plan: 英语跟读训练器（english-shadowing-trainer）

## 2026-12-14：统一 Finch 与个人项目说明

- [x] README 及关联文档使用个人项目表述，清理组织环境描述与过时操作入口。
- [x] 删除旧容器引擎的安装、运行、导出脚本和独立 Compose 配置，只提供 Finch 用户入口。
- [x] 同步镜像构建、源码核验、导出清单和恢复校验；保留 Finch 所需的 Dockerfile / .dockerignore。
- [x] 将通用环境完整性覆盖迁移到 Finch，移除旧入口专有测试；当前 340 项回归通过，运行与资料核对见 [开发进度](../../../docs/PROGRESS.md)。

## 2026-12-13：手动发送录音与自动转写开关

- [x] 章节详情、单段和连读练习共享按章节持久化的开关，新旧章节默认关闭；开启不补发旧录音。
- [x] 关闭时录音只保存在本地，支持试听、重录及独立 `Send for transcription`；未发送时不产生新判分或练习记录。
- [x] 保留旧结果来源；重复提交、设置保存及无法确认设置的网络竞态提供保护，不影响明确的手动发送。
- [x] schema v5 迁移、失败回滚、旧关联和序列保留、pending 重启与便携导出恢复。
- [x] README、使用流程及相关设计同步；362 项回归通过，隔离浏览器流程使用假服务，无真实模型请求。运行和资料核对记录见 [开发进度](../../../docs/PROGRESS.md)。

## 2026-12-13：章节长页面首尾跳转

- [x] 详情及编辑页共用固定 `Top`／`Bottom`，支持英文标签、原生键盘操作与页面末尾的保存空间。
- [x] 直接滚动，不切换路由或重渲染，保留未保存标题与 Task 草稿。
- [x] 340 项回归通过；Finch 实测 Custom／PDF、键盘、草稿保留及保存按钮可达；正式资料与配置保持一致，详见 [开发进度](../../../docs/PROGRESS.md)。

## 2026-12-13：两种模式共用已保存 Task 编辑

- [x] Custom text 与 PDF 编辑页统一为正文、角色、时间及增删段落列表；Custom 保存完整 Tasks，服务端解除仅 PDF 可编辑 Tasks 的限制。
- [x] 以任务数组判断真实变化，正确保存同全文的合并／拆分；标题与原样保存保留标识、进度、录音及背景。
- [x] 沿用真实内容变更时的重置确认与背景生成；保留 PDF 只读来源、legacy 全文重建及旧 Custom script PATCH 兼容，无效／歧义请求原子拒绝。
- [x] 同步 README、配置、输入模式与需求设计；340 项完整测试通过。
- [x] 隔离浏览器实测修改、增删、保存、刷新及重新编辑；Finch 真实 Custom 92 个 Tasks 与 PDF 91 个 Tasks 验收、全部正式资料一致性核对通过，详见 [开发进度](../../../docs/PROGRESS.md)。

## 2026-12-13：Custom text 原文清单与有序任务编号

- [x] 复现实际 92 段草稿在旧模型全文回传中变为 77 个 Tasks，确认完整性检查拒绝原因，保留用户标题与全文。
- [x] Custom 单次模型请求改为背景与 `taskIds`，严格核验完整整数顺序后从本地原文组装 Tasks，保留全部标签与正文；PDF 路径不变。
- [x] 保留公开完整 Tasks 校验、HTTP 二次规范化、背景安全与关键词来源、审核凭证、用户编辑、取消及无自动付费重试。
- [x] 同步 README、配置、需求设计与产品问答；面试问题集新增 Q002。
- [x] 330 项完整测试通过；最后指令措辞调整后 43 项定向复查通过。真实 Finch Send 返回 92 个 Tasks／187 words 背景，逐项原文与标签一致，已有数据库、录音和配置不变，详见 [开发进度](../../../docs/PROGRESS.md)。

## 2026-12-13：Key terms 只能引用台词中的词汇

- [x] 两种 Send 与背景生成明确限制关键词来源，不生成同义词、概括词或原稿不存在的词形／词组。
- [x] 本地按完整词和同一 Task 内连续短语过滤，支持统一背景与旧关键词数组；不限制 Topic／Context 的独立措辞。
- [x] 手动保存／创建提供英文来源校验；ASR 发送前过滤旧笔记副本，不改历史内容。
- [x] 保留 300 words、生成最低词数、完整答案与六词复制保护，不自动追加付费请求。
- [x] 文档与界面提示同步，310 项测试通过；真实 2531 章节清理、Finch 部署及资料一致性检查完成，详见 [开发进度](../../../docs/PROGRESS.md)。

## 2026-12-13：PDF 编辑页查看完整来源文本

- [x] 新建 PDF 章节独立保存审核后的完整来源文本，保留换行与空白，不随标题或 Tasks 编辑覆盖。
- [x] `Edit chapter` 在 Tasks 上方直接展示只读全文、英文字符统计及用途说明。
- [x] 旧 PDF 显示明确标注的已保存章节正文，不伪造原始提取全文；Custom text 与 legacy 编辑不受影响。
- [x] schema v4 非破坏迁移、来源持久化与本地导出恢复、ASR 隔离，以及前端转义和只读验证。
- [x] README／设计同步，299 项测试通过；隔离浏览器验证和 Finch 真实章节验收、资料一致性检查完成，详见 [开发进度](../../../docs/PROGRESS.md)。

## 2026-12-13：两种来源共用 Send 与创建前审核

依据见 [task-modes.md](task-modes.md)。本节替代下面过渡版本中 Custom text 本地预览后直接创建的待办；共享流程已实现，最终测试与运行验收见 [开发进度](../../../docs/PROGRESS.md)。

- [x] 更新 README、配置、Finch／迁移说明和需求设计，统一为全文审核 → Send → Tasks 与背景审核 → 创建。
- [x] 完成共用 `POST /api/text/structure`、PDF 兼容入口，以及两种来源的模式／源文哈希审核凭证。
- [x] 完成共用全文与结果审核界面，覆盖 Task 编辑、首尾显示、背景 Save／Cancel、取消、源文变化与精确恢复。
- [x] 确认两种模式创建直接保存已审核 Tasks 和背景，不再调用额外背景生成。
- [x] 完成针对两种模式的回归与运行验收：293 项测试通过；真实 Custom text 生成 8 个 Tasks／118 words 背景，PDF 生成 91 个 Tasks／144 words 背景，详见 docs/PROGRESS.md。

## 2026-12-13：统一输入流程规格与自适应背景篇幅

以下记录共享 Send 实现前的阶段结果。自适应背景规则继续适用；Custom text 的共享界面、接口和创建审核由上面的新任务取代。

- [x] 校正文档中的统一目标流程，并明确目标与现有运行行为的区别。
- [x] PDF 与章节背景生成共用原文长度指导，替换固定 30–80 words；长文目标 180–260 words，所有内容合计最多 300 words。
- [x] 为长文新增仅适用于模型输出的过短检查，保留旧背景与全文，无额外自动付费重试；手动编辑和已有背景不设最低词数。
- [x] 275 项回归测试通过；真实 2,288 words 长文生成 120 words 背景，格式与防复制检查通过；Finch 更新及原资料一致性核对通过。
- Custom text 共享 Send 及其完整流程验证已移至上面的当前任务，不能把本阶段的 275 项测试当作共享流程验收。

## 2026-12-12：PDF 全文审核与统一转录背景

当前规则见 [task-modes.md](task-modes.md)，实际验证见 [开发进度](../../../docs/PROGRESS.md)。

- [x] PDF 上传只在本地提取全部文本，标题默认文件名；标题与全文均可编辑。
- [x] 独立 Send 使用编辑后的全文，一次生成 Tasks 与统一的 Recognition context；总背景最多 300 words。
- [x] 背景查看、Edit / Save / Cancel；章节页与自定义模式使用同一背景结构，兼容旧资料。
- [x] 分开上传与生成凭证、正文哈希检查、取消与版本保护；PDF 创建不重复生成背景。
- [x] 增加流程与 ASR 隔离回归，更新 README、相关设计，以及本地面试问题集。
- [x] 新流程真实 PDF 界面验收：91 个 Tasks、统一背景、全文修改与精确撤销、背景编辑和 301 words 拒绝；结果见开发进度。

## 2026-12-12：独立 Finch 环境入口

依据见 [finch-environment.md](finch-environment.md)。项目统一使用 Finch 安装、运行与本地迁移。

- [x] Finch 安装检查和 VM 生命周期入口；优先复用已有 Finch，检查模式不触发 VM 初始化。
- [x] 独立 setup / start / stop / status / export、Compose 配置和镜像标签；宿主端口只发布 loopback。
- [x] 本地 save / load、数据库与引用录音快照、默认排除 Key、镜像与完整性校验、重复恢复和显式跨架构重建。
- [x] README、Finch 操作文档与设计说明；假 Finch 测试及本机只读运行时检查。
- [x] macOS Apple Silicon + Finch v1.19.0 真实应用镜像构建、原生服务切换、健康检查、配置与资料一致性核对。
- [ ] 真实录音、付费 API 及完整 Finch 导出 / 跨机恢复。

## 2026-12-12：连读与便携环境

依据见 [continuous-and-portability.md](continuous-and-portability.md)。

- [x] 章节复选框选择、跨筛选保留、按原顺序连续阅读与固定录音目标。
- [x] 单次 ASR、所选 Task 比对、共享音频、日志来源及异步版本保护。
- [x] schema v3 无损迁移，保留旧音频、记录和标识。
- [x] 提供容器隔离配置、仅宿主 loopback 发布端口、独立数据与只读配置挂载；当前运行方式见 Finch 环境任务。
- [x] 服务与导出共用数据目录锁，便携目录导出、Key 选项与完整性校验。
- [x] 更新文档，154 项自动测试、两种模式浏览器流程及 macOS 便携目录独立安装启动验证通过；不同操作系统与 CPU 的跨机迁移待实测。

## 2026-12-12：双模式与段落 Task

当前变更依据见 [task-modes.md](task-modes.md)。下面的历史任务保留原进度，不把旧版按句切分任务视为新版段落设计。

- [x] 新增本地段落 Task 解析器与角色、时间标签，保证多句段落不拆分。
- [x] PDF 结构化解析、审核修正与上传凭证；自定义文本分段预览。
- [x] SQLite v2 无损迁移与 Task metadata、进度、日志快照。
- [x] 新建双模式界面、以 Task 为主的章节页、前后段练习导航与继续入口。
- [x] 验证两种模式共用 ASR 且不传台词、标签或历史答案；新增 Brief 词面防复制检查。
- [x] 更新 README / 设计说明，111 项自动测试通过，使用临时数据与假 Provider 完成浏览器流程验收。真实材料识别质量仍待实际验证。

## Overview

2026-11-19 已开始实现，当前可运行版本、文件合并情况与待验证项见 `docs/PROGRESS.md`。勾选表示已实现并有对应验证；未勾选的测试任务仍需补足原计划中的全部覆盖，不能把例子测试等同于完整属性测试。

按设计文档的分层顺序实现：先搭建仓库骨架与文档，再实现无 I/O 的 `src/core/` 纯函数并用 fast-check 覆盖其正确性属性；随后实现 SQLite 存储与启动序列、三个 OpenAI Provider（含假 Provider 测试桩）、服务层、REST API + SSE；最后实现无构建步骤的 Web_UI，并以文档验证与端到端冒烟测试收尾。实现语言为 Node.js ≥ 20（ESM JavaScript），测试运行器为 `node:test`，属性测试库为 `fast-check`。

本规格的正确性属性是核心交付物，因此全部测试子任务均为必做（不加 `*`）。每个属性测试文件顶部以注释标注 `// Feature: english-shadowing-trainer, Property N: <标题>`，并以 `fc.assert(fc.property(...), { numRuns: 100 })` 运行。

## Tasks

- [x] 1. 仓库脚手架与文档
  - [x] 1.1 创建 package.json、npm 脚本、环境文件与目录骨架
    - 创建 `package.json`：`"type": "module"`，`engines.node >= 20`；运行时依赖 `express`、`multer`、`better-sqlite3`、`dotenv`；开发依赖 `fast-check`；脚本 `start`（`node src/server.js`）、`dev`（`node --watch src/server.js`）、`test`（`node --test test/`）
    - 创建 `.env.example`（列出 `OPENAI_API_KEY`、`TRANSCRIBE_MODEL`、`TRANSCRIBE_URL`、`CHAT_MODEL`、`CHAT_URL`、`PORT`，每项带注释，值为空或占位符）与 `.gitignore`（`.env`、`data/`、`node_modules/`）
    - 创建 `README.md`（一句话说明 + 指向 `docs/SETUP.md` 与 `docs/PHILOSOPHY.md` 的链接）
    - 创建 `docs/SETUP.md`，包含七个小节：(a) 前置条件 (b) 安装 (c) 启动（`npm run dev`/`npm start` 与 `http://127.0.0.1:3000`）(d) 数据位置（`data/trainer.sqlite`、`data/recordings/`）(e) Env_File 配置（每个变量的名称、含义、必填、默认值；转写模型默认 `gpt-transcribe`，说明已弃用模型可在 2027-02-26 前继续使用）(f) 重置数据步骤 (g) 运行测试命令
    - 建立 `src/{db,storage,core,providers,services,http/routes}`、`public/{views,lib}`、`test/{unit,property,integration,helpers}` 目录（以 `.gitkeep` 或首个文件占位）
    - 执行 `npm install` 确认依赖可安装
    - _Requirements: 1.1, 2.1, 2.2, 2.3, 2.4, 2.9_
  - [x] 1.2 编写仓库文件约束测试
    - 在 `test/unit/repoFiles.test.js` 中断言：`docs/SETUP.md` 含七个小节标题；`README.md` 含两处链接；`.env.example` 的键集合与 `src/config.js` 导出的 `ENV_VARS` 一致且值为空/占位；`.gitignore` 含 `.env` 与 `data/`；`public/` 下不含 `http://`/`https://` 外部 URL；`src/core/` 不 import `providers/`、`db/`、`http/`；`package.json` 依赖中不含 `pdf-parse`、`pdfjs-dist`、`pdf-lib` 等 PDF 解析库；Equivalence_Table 只存在于 `src/core/equivalenceTable.js`
    - 对尚不存在的文件（`config.js`、`public/`）用"文件不存在时跳过"的方式写，后续任务完成后自动生效
    - _Requirements: 1.3, 2.1, 2.2, 2.3, 2.4, 9.11, 16.1, 17.3_

- [x] 2. Core：Normalizer 与 Equivalence_Table
  - [x] 2.1 实现 `src/core/equivalenceTable.js`
    - 导出 `EQUIVALENCE_ROWS: Array<{ surface, canonical }>`，覆盖四类：(a) 缩略形式（含 Req 9.10 列出的全部条目及常见人称 × be/have/will/would/not 组合，多义缩略只保留一个展开）；(b) 数词 `zero`…`twenty`、21–99 每个数的空格与连字符两种写法、`hundred`/`one hundred`→`100`、`thousand`→`1000`、`million`→`1000000`；(c) 英式→美式拼写（至少 Req 9.10(c) 列出的条目）；(d) 口语变体（`ok`、`okay`、`yep`、`ya`、`yeah`、`'em`、`till`、`'til`、`alright`）
    - 导出 `validateEquivalenceTable(rows)`：检查 surface 唯一、surface 格式（全小写、只含 `[\p{L}\p{N}' -]`、≤ 3 词、无首尾空格）、canonical 格式（只含 `[\p{L}\p{N} ]`）、闭包（canonical 及其每个单词映射到自身）、`normalize(canonical) === canonical`；返回 `{ ok } | { ok: false, violations: [{ row, surface, reason }] }`
    - 导出 `buildEquivalenceIndex(rows)` → `Map<surface, canonical>` + `maxWords`，并导出数词类表层单词集合供数词连串守卫使用
    - _Requirements: 9.5, 9.10, 9.11_
  - [x] 2.2 实现 `src/core/normalizer.js`
    - `normalize(text)` 按顺序执行：弯引号/撇号统一 → 小写 → `expandEquivalents` → `stripPunctuation`（`\p{P}` 替换为空格，词内 `'`/`-` 两侧为 `\p{L}`/`\p{N}` 时保留）→ 空白合并与首尾去除
    - `expandEquivalents(text, index)`：保留空白片段的 token 化、`{ prefix, core, suffix }` 拆分、以 `'` 结尾的 prefix 回退为 `coreAlt`、先试 3 词再 2 词再 1 词、多词匹配要求内部无标点、`passesNumberRunGuard` 数词连串守卫（整体连串不是任何 surface 时原样保留）
    - `tokenize(text)`：`normalize` 后按单个空格切分并去空片段
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.7, 9.8, 9.9, 9.10_
  - [x] 2.3 编写 Equivalence_Table 闭包与校验的属性测试
    - **Property 28: Equivalence_Table 闭包与校验**
    - 对每行断言 `normalize(surface) === normalize(canonical)`、`normalize(canonical) === canonical`、`expandEquivalents(canonical) === canonical`、canonical 每个单词映射到自身、`validateEquivalenceTable(EQUIVALENCE_ROWS).ok === true`；对随机破坏的表（重复 surface、canonical 指向其他 surface、canonical 含标点、surface 含大写或超过 3 词）断言 `ok === false` 且 `violations` 含被破坏行的 surface
    - **Validates: Requirements 9.6, 9.11**
  - [x] 2.4 编写 Normalizer 输出形态的属性测试
    - **Property 13: Normalizer 输出形态**
    - 生成器混合 `fc.fullUnicodeString()`、弯引号、`\p{P}` 各类别、带变音字母、`\t`/`\n`/`\r`/U+00A0、缩略形式；断言无大写、无弯引号、无 `\t\n\r` 与 U+00A0、无连续空格、无首尾空格、仅 `'`/`-` 可作为标点出现且两侧为字母数字、无字母数字时输出为空串
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.8**
  - [x] 2.5 编写 Normalizer 幂等与确定性的属性测试
    - **Property 14: Normalizer 幂等且确定**
    - 生成器混入表层形式、规范形式、数词连串、紧贴标点的表层形式；断言 `normalize(normalize(t)) === normalize(t)` 且两次独立调用相同
    - **Validates: Requirements 9.6, 9.7**
  - [x] 2.6 编写等价形式展开的属性测试
    - **Property 15: 等价形式展开与"除此之外不改字"**
    - 对表中每行 `(surface, canonical)`、不含表层单词的随机前后缀 `L`/`R`、紧贴标点 `p`/`q`：`tokenize(L + ' ' + p + surface + q + ' ' + R) === tokenize(L + ' ' + canonical + ' ' + R)`；大小写随机化与内部空白变体结果相同；同起点多行匹配时取字符数最多者；2–4 个数词组成且整体不是 surface 的连串原样保留；仅 `[a-z0-9]+` 与单空格组成的 `plain` 满足 `normalize(plain) === plain`
    - **Validates: Requirements 9.5, 9.9, 9.10**
  - [x] 2.7 编写 Normalizer 与 Equivalence_Table 的例子测试
    - 在 `test/unit/normalizer.test.js` 中覆盖：`"I'm,"` → `"i am"`、`"(twenty five)"` → `"25"`、`"one hundred twenty three"` 原样、`"two hundred"` 原样、`"twenty five thousand"` 原样、`"well-known"`/`"o'clock"` 保留、`"'cause"`/`"'em"`/`"'til"` 展开、`"colour"` → `"color"`、`"OK"` → `"okay"`、表外词 `"organisation"` 不变、空串与仅标点输入返回空串
    - _Requirements: 9.2, 9.5, 9.8, 9.9, 9.10_

- [x] 3. Core：Sentence_Splitter
  - [x] 3.1 实现 `src/core/sentenceSplitter.js`
    - 导出 `splitScript(script) → SentenceItemDraft[]`、`isDiscardedLine(line)`、`referenceText(script)`、`matchSpeakerTag(line)`（正则 `^((?:[^\s:.!?]+)(?:[ \t]+[^\s:.!?]+){0,2}):(?=\s|$)` 且捕获组 ≤ 30 字符）
    - 按行切分；丢弃空行、仅空白行、仅说话人标记的行（不并入相邻行）；行内在 `.`/`?`/`!` + 任意右引号/右括号 `"'”’)]»` + 空白/行尾处切句
    - 句点例外：(a) 缩写集合 `{mr., mrs., ms., dr., prof., sr., jr., st., vs., etc., e.g., i.e., a.m., p.m., u.s., u.k.}`（小写比较）；(b) 前后均为数字；(c) 前一字符为单个大写字母且其前为行首/空白/`.`
    - 首段 `compareText` 剔除说话人标记，`displayText` 保留；seq 从 1 连续
    - _Requirements: 8.1, 8.2, 8.3, 8.5, 8.6, 8.7_
  - [x] 3.2 编写切句输出结构的属性测试
    - **Property 10: 切句输出结构**
    - 在 `test/helpers/generators.js` 中实现 Script 生成器（句末标点句、无标点整行、说话人标记、空行、仅空白行、仅标记行、右引号/括号跟随）；断言 seq 连续、`displayText` 非空且等于 `trim()`、`compareText` 非空且等于去掉说话人标记后的 `displayText`、仅标记行不产生 Sentence_Item 且下一句不以该标记开头、k 个句子拼接得到 n === k
    - **Validates: Requirements 8.1, 8.3, 8.5, 8.6**
  - [x] 3.3 编写切句 round-trip 的属性测试
    - **Property 11: 切句不丢字、不改字、不改序（对参考文本的 round-trip）**
    - 断言 `normalize(splitScript(s).map(i => i.displayText).join(' ')) === normalize(referenceText(s))`；对不含被丢弃行的 Script 断言 `referenceText(s) === s`
    - **Validates: Requirements 8.4, 8.6**
  - [x] 3.4 编写句点例外的属性测试
    - **Property 12: 缩写、小数与首字母处不切句**
    - 单行由随机单词、缩写（任意大小写）、`\d+\.\d+` 小数、`X.` 首字母混合且不含其他句末标点；断言 `splitScript(line)` 恰好返回 1 个 Sentence_Item 且 `displayText === line.trim()`
    - **Validates: Requirements 8.2**
  - [x] 3.5 编写 Sentence_Splitter 例子与性能测试
    - 具体案例：`"Lindsay: Hi there! How are you?"` → 2 项，首项 compareText 为 `"Hi there!"`；单独一行 `"Lindsay:"` 被丢弃；`"He said \"Stop.\" Then left."` → 2 项；省略号 `"Well... okay."` → 2 项；`"Dr. Smith arrived at 3.5 p.m."` → 1 项；整个 Script 仅空白 → 空列表；100,000 字符输入 < 1 秒
    - _Requirements: 8.1, 8.2, 8.5, 8.6, 8.7_

- [x] 4. Core：Aligner、Score 与 Comparator
  - [x] 4.1 实现 `src/core/aligner.js`
    - `alignWords(S, T) → Array<[sIndex, tIndex]>`：`Uint16Array((n+1)*(m+1))` 后缀 LCS 表，从右下向左上填表；前向回溯——可匹配且保持最优时立即匹配，否则优先跳过 `S[i]`，再跳过 `T[j]`
    - _Requirements: 10.2_
  - [x] 4.2 编写 LCS 对齐的属性测试
    - **Property 16: LCS 对齐的合法性、最优性、决胜规则与确定性**
    - 词表 2–6、长度 0–40：每对 `S[i] === T[j]`、`i`/`j` 严格递增、长度等于朴素 DP 参考实现、两次调用深度相等；长度 ≤ 8 时穷举全部最大匹配，断言 `j` 序列字典序最小
    - **Validates: Requirements 10.2**
  - [x] 4.3 实现 `src/core/score.js`
    - `sentenceScore(matched, total)`：`total === 0 || matched === total` → 100；`matched === 0` → 0；否则 `clamp(Math.round(100 * matched / total), 1, 99)`
    - `chapterScore(items)`：`sumT === 0 || 全部 passed` → 100；`sumM === 0` → 0；否则 `clamp(Math.round(100 * sumM / sumT), 1, 99)`
    - _Requirements: 10.6, 10.7, 10.8, 10.9_
  - [x] 4.4 实现 `src/core/comparator.js`
    - `compareChapter(items, transcript) → ChapterComparison`：各句 `tokenize(compareText)` 拼接为 `S` 并记录 `offsets`；`T = tokenize(transcript)`；调用 `alignWords`；每句计算 `unmatchedWords`（保序、重复逐个记录）、`matchedWords`、`passed`、`score`；按设计定义的"对应片段" `[tStart, tEnd)` 计算 `recognizedWords`；`total === 0` 的句子 passed/100/空列表
    - `compareItem(item, transcript)` = `compareChapter([item], transcript).items[0]`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.9, 10.12, 11.5_
  - [x] 4.5 编写完美 Transcript 的属性测试
    - **Property 17: 完美 Transcript 全部通过**
    - 非空 Sentence_Item 列表（含规范化后为空的句子），transcript 为全部 compareText 按序拼接并随机加标点/大小写/弯引号；断言每句 passed、score 100、unmatched 空，`chapterScore === 100`，`passedCount === items.length`
    - **Validates: Requirements 10.3, 10.9**
  - [x] 4.6 编写比对结果结构与归因的属性测试
    - **Property 18: 比对结果结构与归因**
    - 在 `test/helpers/generators.js` 中实现 Transcript 生成器（从 S 出发随机删词/替换/插入/交换相邻词/改大小写/加标点，含空串）；断言 `items.length` 与 itemId 顺序一致、`unmatchedWords` 是 `tokenize(compareText)` 子序列、`unmatched.length + matched === total`、`recognizedWords` 是 `tokenize(transcript)` 子序列、相邻句的对应片段互不重叠且保序、`total === 0` 的句子 passed/100/两列表为空
    - **Validates: Requirements 10.1, 10.4, 10.9**
  - [x] 4.7 编写插入多余单词不降低章节分的属性测试
    - **Property 19: 插入多余单词不会降低总匹配数与章节分**
    - 向规范化词序列 `T` 任意位置插入 1–5 个单词得到 `T'`；断言总 `matched(T') ≥ matched(T)` 与 `chapterScore(T') ≥ chapterScore(T)`；保留重复词跨句重新归因的反例，不要求每句单调（见修订后的设计 Property 19）
    - **Validates: Requirements 10.5**
  - [x] 4.8 编写 Sentence_Score 公式不变量的属性测试
    - **Property 20: Sentence_Score 公式不变量**
    - `0 ≤ m ≤ t ≤ 500`：`0 ≤ s ≤ 100`、`s === 100 ⇔ (t === 0 ∨ m === t)`、`s === 0 ⇔ (t > 0 ∧ m === 0)`、否则 `s === clamp(round(100m/t), 1, 99)`、固定 `t` 时随 `m` 单调不减；对比对结果每句 `score === 100 ⇔ passed`、`score === 0 ⇔ (total > 0 ∧ unmatched.length === total)`
    - **Validates: Requirements 10.6, 10.7**
  - [x] 4.9 编写 Chapter_Score 公式不变量的属性测试
    - **Property 21: Chapter_Score 公式不变量**
    - 含空 Transcript 与全部 total 为 0 的列表；断言 `0 ≤ chapterScore ≤ 100`、`=== 100 ⇔ 每句 passed`、`=== 0 ⇔ (Σ matched === 0 ∧ Σ total > 0)`、否则等于 clamp 公式；空 Transcript 时每个 `total > 0` 的句子 score 0 且 unmatched 等于全部单词
    - **Validates: Requirements 10.8, 10.9, 10.12**
  - [x] 4.10 编写单句与整章比对一致的属性测试
    - **Property 22: 单句比对与整章比对规则一致**
    - 断言 `compareItem(item, t)` 与 `compareChapter([item], t).items[0]` 深度相等
    - **Validates: Requirements 11.5**
  - [x] 4.11 编写 Comparator 例子与性能测试
    - 评分边界：`sentenceScore(1, 200)` → 1（计算得 1 不变）、`sentenceScore(199, 200)` → 99（round 得 100 记为 99）、`sentenceScore(1, 8)` → 13（12.5 向上取整）；顺序颠倒 `"world hello"` 对 `"hello world"` 只匹配 1 词；重复单词 `"the the cat"` 对 `"the cat"` 的 unmatched 为 `["the"]`；`compareChapter` 对 9,000 词 Script × 4,500 词 Transcript < 3 秒
    - _Requirements: 10.1, 10.5, 10.6, 10.8_

- [ ] 5. Core：校验、Brief 文本处理与 Settings
  - [ ] 5.1 实现 `src/core/validation.js`
    - `validateTitle(raw)`：trim 后 1–100 字符，返回 `{ ok, value }` 或 `{ ok: false, code: 'VALIDATION_ERROR', field: 'title', message }`
    - `validateScript(raw)`：trim 后非空且 `raw.length ≤ 50000`
    - `validatePdfUpload({ originalName, mimeType, sizeBytes })`：按扩展名（小写后以 `.pdf` 结尾）→ 内容类型 `application/pdf` → 大小 ≤ 32 × 1024 × 1024 的顺序检查，返回首个不满足项的 `limit` 与含上限描述的 `message`
    - _Requirements: 7.1, 7.8, 7.9, 7.10, 17.1, 17.2_
  - [ ] 5.2 编写标题与 Script 校验边界的属性测试
    - **Property 6: 标题与 Script 校验边界**
    - 随机空白包裹、trim 后长度 0–200 的 title：`ok ⇔ 1 ≤ title.trim().length ≤ 100` 且 `value === title.trim()`；长度 0–60,000 的 script：`ok ⇔ script.trim() !== '' ∧ script.length ≤ 50000`
    - **Validates: Requirements 7.1, 7.8, 7.9, 7.10**
  - [ ] 5.3 实现 `src/core/briefText.js`
    - 常量 `BRIEF_SUMMARY_MAX_WORDS = 60`、`BRIEF_KEYWORDS_MAX = 40`、`KEYWORD_MIN_WORDS = 1`、`KEYWORD_MAX_WORDS = 4`
    - `countWords`、`truncateWords`、`normalizeKeywordLines`
    - `sanitizeBrief(raw)`：`JSON.parse(raw.trim())` 失败则回退取首个 `{` 到配对的最后 `}` 子串；summary trim 并按单词边界截到 60 词；keywords 逐条 trim、丢弃空/含 `<>\r\n`/词数不在 1–4 的条目、忽略大小写去重保留首次、最多 40 条；两者皆空 → `{ ok: false, reason: 'empty' }`；无法解析 → `'unparsable'`
    - `validateBrief({ summary, keywords })`：只校验不修正，按 `summary_words → keywords_count → keyword_words → keyword_chars → keyword_duplicate` 顺序返回首个违反的 `rule` 与含上限/违规条目的 `message`
    - _Requirements: 5.2, 5.3, 5.6, 5.9_
  - [ ] 5.4 编写 sanitizeBrief 与 validateBrief 的属性测试
    - **Property 3: sanitizeBrief 输出满足 Brief 不变量、幂等，且 validateBrief 与之一致**
    - 在 `test/helpers/generators.js` 中实现 Brief 原始文本生成器（合法/超限 summary、超 40 条/空/含 `<>`/含换行/0 或 5–8 词/仅大小写不同重复的 keywords、markdown 围栏或说明文字包裹、非 JSON 文本、类型错误变体）；断言 `ok:true` 时满足全部不变量、summary 是原单词序列前缀、keywords 是合法条目的首次出现子序列、`sanitizeBrief(JSON.stringify(brief))` 幂等、`validateBrief(brief).ok`；`ok:false` 时 reason 正确；对直接构造的输入断言 `validateBrief` 的 `ok`、`rule` 顺序与 `message` 内容
    - **Validates: Requirements 5.3, 5.9**
  - [ ] 5.5 实现 `src/config.js`
    - 导出 `ENV_VARS` 列表与 `loadSettings(env)`：`OPENAI_API_KEY` trim 后为空 → `apiKeyConfigured=false`；`TRANSCRIBE_MODEL` 默认 `gpt-transcribe`；`TRANSCRIBE_URL` 默认 `https://api.openai.com/v1/audio/transcriptions`；`CHAT_MODEL` 默认 `gpt-4o-mini`；`CHAT_URL` 默认 `https://api.openai.com/v1/chat/completions`；`PORT` 默认 3000；URL 需 `new URL()` 成功且 http/https 且有 host；PORT 需 1–65535 整数；错误只含变量名与原因
    - 导出 `publicSettings(settings)`（去掉 `apiKey`、`dataDir`）；`dataDir` 默认 `<repo>/data`，可注入
    - 入口处用 `dotenv.config()` 加载 `.env`（缺失不报错）
    - _Requirements: 2.8, 3.1, 3.4, 3.7_
  - [ ] 5.6 编写 Settings 解析的属性测试
    - **Property 1: Settings 解析——默认值、去空白与非法值拒绝**
    - 每个变量随机缺失/空/合法/非法，API Key 随机包裹空白；断言默认值、`apiKey === 原值.trim()`、空 Key → `apiKeyConfigured=false`、非法 URL/PORT → `ok:false` 且 `errors` 含变量名、全部合法 → `ok:true`
    - **Validates: Requirements 3.1, 3.7**
  - [ ] 5.7 实现 `src/providers/providerError.js` 中的 `redactSecret` 并编写 API Key 脱敏的属性测试
    - 实现 `redactSecret(text, apiKey)`：`apiKey` 非空时把文本中每个出现替换为 `***`（`http/errors.js` 与三个 Provider 复用此函数）
    - **Property 2: API Key 从不出现在对外文本中**
    - 长度 ≥ 8 的 Key 与任意前后缀：`redactSecret(prefix + key + suffix, key)` 不含 `key`；`JSON.stringify(publicSettings(settings))` 不含 `key`
    - **Validates: Requirements 3.2**

- [ ] 6. Checkpoint：Core 层全部测试通过
  - 运行 `npm test`，确保任务 1–5 的属性测试与例子测试全部通过；如有疑问向用户确认。

- [ ] 7. 存储层：SQLite、Recording_File 与启动一致性检查
  - [ ] 7.1 实现 `src/db/schema.sql` 与 `src/db/database.js`
    - `schema.sql` 按设计建五张表（`chapters`、`sentence_items`、`recordings`、`comparison_results`、`practice_log`）、两个部分唯一索引 `ux_recordings_chapter`/`ux_recordings_item` 与其余索引，全部 `CREATE ... IF NOT EXISTS`
    - `openDatabase(path)`：`PRAGMA journal_mode = WAL; synchronous = FULL; foreign_keys = ON; busy_timeout = 5000`；`user_version` 为 0 时执行 schema 并置 1；`integrity_check` 失败或无法打开时抛 `StorageInitError`（含路径与原因），不触碰文件
    - DAO 工厂：每张表预编译语句（chapters、sentence_items、recordings、comparison_results、practice_log 的增删改查），`brief_keywords`/`unmatched_words`/`recognized_words`/`items_json`/`failed_item_seqs` 读写时 JSON 序列化；Chapter 列表查询含 `last_practiced_at` 子查询与 Req 7.3 的 ORDER BY
    - _Requirements: 2.6, 2.7, 2.10, 7.3, 15.1, 15.4, 15.7_
  - [ ] 7.2 实现 `src/storage/recordingsStore.js`
    - `writeRecordingFile(dataDir, fileName, bytes)`：写 `.tmp-<fileName>` → `fsync` → `rename` → `fsync` 目录
    - `deleteRecordingFile`（ENOENT 视为成功）、`listRecordingFiles`
    - `generateFileName(mimeType)`：`r_<时间排序随机 ID>` + `.webm`/`.m4a`，不使用客户端输入
    - _Requirements: 15.1, 15.4, 15.5_
  - [ ] 7.3 实现 `src/storage/sweep.js`
    - `sweep({ db, dataDir })`：删除未被引用的文件（含 `.tmp-*`）；删除引用了不存在文件的 Recording 行（级联 `comparison_results`，`practice_log.recording_id` 置 NULL）；`transcribing` → `failed/other`；`brief_status='generating'` → `failed/other`；返回 `{ removedFiles, removedRows }` 并在 stdout 打印计数（为 0 也打印）
    - _Requirements: 6.13, 15.6, 15.8_
  - [ ] 7.4 编写启动一致性检查的属性测试
    - **Property 27: 启动一致性检查消除全部孤儿**
    - 临时目录 + 真实 SQLite，随机注入合法 Recording 行+文件、孤儿文件（含 `.tmp-*`）、孤儿行、`transcribing` 行；`sweep()` 后断言文件集合与 `file_name` 集合相等、无 `transcribing`、合法行与文件内容未变、返回计数等于注入数量
    - **Validates: Requirements 15.8, 6.13**
  - [ ] 7.5 编写存储层例子测试
    - 空目录下 `openDatabase` 创建文件并建表、`user_version === 1`；再次打开已有库不重建且数据保留；向文件写入非 SQLite 字节后打开抛 `StorageInitError` 且文件字节不变；`writeRecordingFile` 后目录中无 `.tmp-*` 残留；`deleteRecordingFile` 对不存在文件不抛错
    - _Requirements: 2.6, 2.7, 2.10, 15.4, 15.7_

- [ ] 8. Providers：OpenAI 转写、Brief 生成与 PDF 提取
  - [ ] 8.1 实现 `src/providers/providerError.js` 的 `ProviderError` 与 `classify`
    - `class ProviderError extends Error { category, status?, hint? }`
    - `classify(errOrResponse, { kind: 'transcribe' | 'chat' | 'pdf' })`：401/403 → `auth`；429 → `quota`；`TypeError`/`AbortError` → `network`；400 且消息同时匹配 `/prompt/i` 与 `/(too long|length|token|limit|exceed)/i`（仅转写）→ `other` + `hint='prompt_too_long'`；400 且匹配 `/page/i`（仅 PDF）→ `other` + `hint='page_limit'`；其余 → `other`；错误文本先经 `redactSecret`
    - 编写表驱动单元测试覆盖上述每一行
    - _Requirements: 3.2, 3.8, 5.5, 6.5, 6.9, 17.2, 17.9_
  - [ ] 8.2 实现 `src/providers/openaiTranscriber.js`
    - `MAX_AUDIO_BYTES = 25 * 1024 * 1024`
    - `buildTranscriptionForm({ settings, audio, mimeType, brief, omitPrompt = false })`：`file`（Blob + `recording.webm`/`recording.m4a`）、`model`、`languages[]` = `en`（不发送单数 `language`）、`prompt` 仅在 `brief.summary !== '' && !omitPrompt` 时、`keywords[]` 逐条仅在非空时；不添加其他字段
    - `transcribe({ settings, audio, mimeType, brief, fetch })`：全局 `fetch` + `AbortController` 60 秒；`Authorization: Bearer`；首次失败且 `hint === 'prompt_too_long'` 且 summary 非空 → 以 `omitPrompt: true` 立即重试一次；重试再得该 hint → `category='other'`；只读取响应 `text`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.9, 16.5_
  - [ ] 8.3 编写转写请求字段白名单的属性测试
    - **Property 4: 转写请求字段白名单**
    - 随机 Chapter 数据、合法 Brief、Settings、`omitPrompt`；断言字段名集合 ⊆ `{file, model, languages[], prompt, keywords[]}` 且恒含前三者、无 `language`、`languages[]` 恰为 `["en"]`、`model` 恰为 `transcribeModel`、`keywords[]` 与 `brief.keywords` 逐条相等、`prompt` 若存在恰为 `brief.summary`、所有非 file 字段值 ∈ 允许集合、不含 Script/displayText/compareText/标题/旧 Transcript/Comparison_Result 文本
    - **Validates: Requirements 6.2, 6.3**
  - [ ] 8.4 编写 prompt 与 keywords[] 省略规则及一次重试的属性测试
    - **Property 5: prompt 与 keywords[] 的省略规则**
    - 断言 `has('prompt') ⇔ summary !== '' ∧ !omitPrompt`、`has('keywords[]') ⇔ keywords.length > 0`、两者皆省略时字段恰为 `{file, model, languages[]}`；用假 fetch 模拟首次 `prompt_too_long` 拒绝：恰好 2 次请求、第 2 次无 `prompt` 且 `keywords[]` 相同；第 2 次再拒绝时抛 `category === 'other'` 且无第 3 次请求
    - **Validates: Requirements 6.2, 6.5**
  - [ ] 8.5 实现 `src/providers/openaiChat.js`
    - `BRIEF_SYSTEM_PROMPT` 常量（设计文档原文）
    - `buildBriefRequestBody({ settings, script })`：`model`、`temperature: 0.2`、`max_tokens: 600`、`response_format: { type: 'json_object' }`、system + user（`TRANSCRIPT:\n\n<Script>`）两条消息，无其他字段
    - `generateBrief({ settings, script, fetch, signal })`：60 秒超时、返回 `{ rawText: choices[0].message.content }`，失败经 `classify`
    - 单元测试：请求体含 `response_format` json_object、system 消息等于 `BRIEF_SYSTEM_PROMPT` 原文、user 消息含完整 Script、无会话/响应标识字段
    - _Requirements: 5.1, 5.2, 5.5, 5.8_
  - [ ] 8.6 实现 `src/providers/openaiPdfExtractor.js`
    - `PDF_EXTRACTION_PROMPT` 常量（设计文档原文）
    - `buildPdfExtractionBody({ settings, pdf, filename })`：`model`、`temperature: 0`、单条 user 消息，`content` 为 `[{ type: 'file', file: { filename, file_data: 'data:application/pdf;base64,…' } }, { type: 'text', text: PDF_EXTRACTION_PROMPT }]`
    - `extractPdfText({ settings, pdf, filename, fetch })`：60 秒超时，返回 `{ text: choices[0].message.content }`（不 trim，由 service 处理），失败经 `classify({ kind: 'pdf' })`
    - _Requirements: 17.3, 17.4, 17.9, 17.12_
  - [ ] 8.7 编写 Pdf_Extraction 请求体白名单的属性测试
    - **Property 30: Pdf_Extraction 请求体白名单**
    - 随机字节（1 B–1 MB）、文件名、Settings、Chapter 数据；断言 `body.model === chatModel`、恰 1 条 user 消息、恰 2 个部分、`file_data` 去前缀后 base64 解码逐字节相等、`filename` 一致、`text === PDF_EXTRACTION_PROMPT`、`JSON.stringify(body)` 不含 apiKey 与任何 Chapter 文本、两次构造深度相等
    - **Validates: Requirements 17.3, 17.4, 17.12**
  - [ ] 8.8 实现测试用假 Provider `test/helpers/fakeOpenAI.js`
    - `createFakeFetch({ transcribeUrl, chatUrl })`：按 URL 分派；解析 multipart 表单记录每次请求的字段名与值；按请求体区分 Brief（`content` 为字符串 + `response_format`）与 Pdf_Extraction（`content` 数组含 `type='file'`），记录 `file_data`
    - 可编程行为：返回 200/400/401/429/500、延迟、挂起（触发超时）、抛 `TypeError`；转写侧"首次含 prompt 返回 400 prompt too long，省略 prompt 返回 200"与"两次都拒绝"；返回含 `languages`/`words` 额外字段的成功响应；Brief 侧返回超限/围栏包裹/非 JSON/两者皆空；PDF 侧返回成功文本、空文本、带 "page" 的 400
    - 记录全部请求的 `Authorization` 头与 URL，供"Key 只随两个 URL 发送"断言
    - _Requirements: 1.4, 3.3, 6.5, 16.5_

- [ ] 9. 服务层
  - [ ] 9.1 实现事件总线与 `src/services/chapterService.js`
    - `src/http/sse.js` 中的 `createEventBus()`（`emit('chapter.changed', { chapterId, reason })` + 订阅），services 通过注入使用
    - `create({ title, script })`：校验、`splitScript`、事务写 chapter + sentence_items（passed=0、score=0、空列表）、`brief_summary=''`、`brief_keywords=[]`、`script_version=1`，返回 `ChapterDetail`，触发 `briefService.generate`
    - `get(id)` 组装 `ChapterDetail`（items 含各自 Item_Recording、chapterRecording、comparison、practiceLog 新→旧、`apiKeyConfigured`）；`list()` 返回排序后的 `ChapterSummary[]`
    - `update(id, { title?, script? })`：仅标题时只改 `title`/`updated_at`；含 script 时 `script_version += 1`、重建 `sentence_items`、删除全部 Item_Recording（行 + 文件 + 关联）、删除 `comparison_results`、保留 Chapter_Recording 与 practice_log，触发 Brief 重新生成
    - `remove(id)`：事务删除行（级联）并删除全部 Recording_File
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 14.8_
  - [ ] 9.2 编写创建 Chapter 初始状态的属性测试
    - **Property 7: 创建 Chapter 的初始状态**
    - 合法 Script 经 `chapterService.create` 写入临时 SQLite 后读回：items 的 `(seq, displayText, compareText)` 与 `splitScript(script)` 一致，每项 `passed=false`、`score=0`、两列表为空，`brief_summary=''`、`brief_keywords=[]`、`script_version=1`
    - **Validates: Requirements 7.2**
  - [ ] 9.3 实现 `src/services/recordingService.js`
    - `save({ chapterId, kind, itemId, bytes, mimeType, durationMs })`：三步组合写入——`writeRecordingFile` 失败 → 500 且 DB 不变；事务删除同目标旧行（及其 `comparison_results`）并插入新行（`script_version` 快照），失败 → 删除新文件并返回 500；提交后删除旧文件，失败只记日志
    - 替换 Chapter_Recording 时不触碰 `sentence_items` 与 Item_Recording；返回 `{ recording, replacedRecordingId }` 并触发 `transcriptionService.start`
    - `getAudio(id)` 返回 `{ filePath, mimeType, sizeBytes }` 或 null
    - _Requirements: 4.3, 4.6, 11.3, 12.1, 13.1, 13.2, 13.3, 13.4, 13.6, 15.5, 15.6_
  - [ ] 9.4 编写录音保存后读回一致的属性测试
    - **Property 26: 录音保存后读回逐字节一致**
    - 随机字节（1 B–64 KB）、`mimeType ∈ {audio/webm, audio/mp4}`、`durationMs ∈ [1000, 1800000]`；保存后读文件逐字节相等、`size_bytes`/`duration_ms`/`mime_type` 正确、`file_name` 无路径分隔符且扩展名对应
    - **Validates: Requirements 15.1, 15.4**
  - [ ] 9.5 实现 `src/services/transcriptionService.js`
    - 内存 `inFlight: Set<recordingId>`；`start(recordingId)`：API Key 未配置 → `failed/auth`；`size_bytes > 25 MB` → `failed/too_large` 不出站；否则置 `transcribing`，读取 Chapter 当前已保存的 Brief，调用 `openaiTranscriber.transcribe`；回调时行已不存在则丢弃；成功 → 事务保存 `transcript`、`transcribed_at`、`done`，调用 `comparisonService.onTranscriptSaved`；失败 → `failed/<category>` 保留旧 transcript
    - `retranscribe(recordingId)`：`transcribing` → 409 BUSY；`too_large` → 409 `AUDIO_TOO_LARGE`（含 `sizeBytes`、`limitBytes`）；API Key 未配置 → 409 `API_KEY_MISSING`；否则 `start`
    - 每次状态变化 `emit('chapter.changed', { reason: 'transcription' })`
    - _Requirements: 3.5, 3.6, 3.8, 6.1, 6.6, 6.8, 6.9, 6.10, 6.11, 6.12, 6.14, 11.4, 11.9_
  - [ ] 9.6 实现 `src/services/briefService.js`
    - `inFlight: Map<chapterId, { scriptVersion, controller }>`；`generate(chapterId)`：API Key 未配置 → `brief_status='no_api_key'`；进行中 → abort 旧请求；置 `generating`，调用 `generateBrief`；成功时比较 `script_version`，不一致则丢弃；`sanitizeBrief` `ok:false` → `failed/other` 现有 Brief 不变；`ok:true` → 事务同时写 `brief_summary`、`brief_keywords`、`done`
    - `regenerate(chapterId)`：进行中 → 409 BUSY；无 Key → 409 `API_KEY_MISSING`
    - `update(chapterId, { summary, keywords })`：进行中 → 409 BUSY；`validateBrief` 失败 → 400 `VALIDATION_ERROR`（`field='brief'`、`rule`）；成功写入
    - 每次状态变化 `emit(..., { reason: 'brief' })`
    - _Requirements: 5.1, 5.3, 5.5, 5.6, 5.7, 5.9, 5.10, 5.11_
  - [ ] 9.7 实现 `src/services/comparisonService.js` 与 `src/services/practiceLogService.js`
    - `onTranscriptSaved(recording)`：`recording.script_version !== chapter.script_version` → `compare_status='stale'`；Chapter_Recording → `compareChapter`，事务内 upsert `comparison_results`（`chapter_id` UNIQUE）、更新全部 `sentence_items`、追加 `type='chapter'` practice_log（含 `failed_item_seqs`）；Item_Recording → `compareItem`，事务内更新该 `sentence_item`、追加 `type='item'` 快照记录；异常 → 回滚、`compare_status='failed'`
    - `practiceLogService.append/listByChapter`
    - 每次完成 `emit(..., { reason: 'comparison' })`
    - _Requirements: 10.1, 10.11, 10.13, 10.14, 11.5, 11.8, 11.9, 13.5, 14.1, 14.5, 14.8_
  - [ ] 9.8 实现 `src/services/pdfExtractionService.js`
    - `extract({ buffer, originalName, mimeType })`：`validatePdfUpload` 失败 → 抛 `VALIDATION_ERROR`（含 `limit`）；API Key 未配置 → 抛 `API_KEY_MISSING`；调用 `extractPdfText`，`trim()` 后为空 → 抛 `ProviderError(other, hint='no_text')`；成功返回 `{ text }`；不触碰 DB、不发 SSE、不持有 Buffer 引用
    - _Requirements: 17.2, 17.3, 17.6, 17.8, 17.10, 17.11, 17.13_
  - [ ] 9.9 编写每个对象至多一条录音且无孤儿的模型化属性测试
    - **Property 25: 每个对象至多一条录音且无孤儿（模型化）**
    - `fc.commands` 定义 `saveChapterRecording`、`saveItemRecording`、`deleteChapter`、`editScript`（长度 1–30），真实系统为 `recordingService` + `chapterService` + 临时目录，模型为 `Map<目标, 最新录音>`；每步后断言 `kind='chapter'` 按 `chapter_id` 唯一、`kind='item'` 按 `item_id` 唯一、被替换的旧行与旧文件不存在、文件集合等于 `file_name` 集合、替换 Chapter_Recording 时 `sentence_items` 与 Item_Recording 不变
    - **Validates: Requirements 13.1, 13.2, 13.3, 15.6**
  - [ ] 9.10 编写仅修改标题不触碰其他数据的属性测试
    - **Property 8: 仅修改标题不触碰其他数据**
    - 构造含 Sentence_Item、Brief、Chapter_Recording、Item_Recording、Practice_Log 的 Chapter，`update(id, { title })` 后除 `title`/`updatedAt` 外 `ChapterDetail` 深度相等，`scriptVersion` 不变
    - **Validates: Requirements 7.5**
  - [ ] 9.11 编写服务层错误注入例子测试
    - DB insert 抛错 → 新文件被删、无新行、旧 Recording 不变；fs 写失败 → 无行；Comparator 抛错 → `compare_status='failed'`、`sentence_items`/`comparison_results` 不变；> 25 MB Recording 保存后为 `failed/too_large` 且 fakeFetch 未被调用；API Key 未配置时保存 Recording → `failed/auth` 且 fakeFetch 未被调用；Script 修改后旧 Chapter_Recording 的 Transcript 到达 → `stale`；Brief 成功响应到达时 `script_version` 已变 → 丢弃；`sanitizeBrief` 失败 → `failed/other` 且旧 Brief 保留；Item_Recording 转写失败 → 不追加 practice_log
    - _Requirements: 3.5, 5.5, 5.11, 6.12, 6.14, 10.13, 10.14, 11.9, 13.4, 13.6, 15.5_

- [ ] 10. HTTP 层：REST API、SSE 与启动入口
  - [ ] 10.1 实现 `src/http/app.js`、`src/http/errors.js` 与 `src/http/sse.js` 的 SSE 端点
    - `createApp({ settings, db, dataDir, providers, fetch, events })`：`express.json()`、静态服务 `public/`、挂载路由、统一错误中间件
    - `errors.js`：`ApiError(code, status, extra)`；错误中间件输出 `{ error: { code, message, field?, limit?, rule?, category?, hint?, sizeBytes?, limitBytes? } }`；`express.raw` 大小超限、`MulterError`、JSON 解析错误映射为 400；未预期异常 → 500 `INTERNAL_ERROR`；所有 message 经 `redactSecret`
    - `GET /api/events`：`text/event-stream`，订阅事件总线输出 `event: chapter.changed\ndata: {...}`，每 25 秒 `: keep-alive`，连接关闭时取消订阅
    - `GET /api/health` → `{ ok: true, apiKeyConfigured }`；`GET /api/settings` → `publicSettings`
    - _Requirements: 1.3, 3.2, 3.4, 15.9_
  - [ ] 10.2 实现 `src/http/routes/chapters.js`
    - `GET /api/chapters`、`POST /api/chapters`（201）、`GET /api/chapters/:id`、`PATCH /api/chapters/:id`、`DELETE /api/chapters/:id`（204）、`PUT /api/chapters/:id/brief`、`POST /api/chapters/:id/brief/regenerate`（202）；不存在 → 404 `NOT_FOUND`；校验失败 → 400 `VALIDATION_ERROR`
    - _Requirements: 5.6, 5.7, 5.9, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10_
  - [ ] 10.3 实现 `src/http/routes/recordings.js`
    - `POST /api/chapters/:id/recordings`：`express.raw({ type: 'audio/*', limit: '200mb' })`；query `kind`、`itemId`、`durationMs` 校验；调用 `recordingService.save` → 201 `{ recording, replacedRecordingId }`
    - `POST /api/recordings/:id/retranscribe` → 202 `{ transcribeStatus: 'transcribing' }` / 409 BUSY / 409 `AUDIO_TOO_LARGE` / 409 `API_KEY_MISSING`
    - `GET /api/recordings/:id/audio`：仅 DB 中存在行时返回文件，`Content-Type` 来自元数据，支持 `Range`（206）；否则 404
    - _Requirements: 4.3, 6.10, 6.14, 12.1, 13.3_
  - [ ] 10.4 实现 `src/http/routes/pdf.js`
    - `POST /api/pdf/extract`：multer `memoryStorage`，`limits.fileSize = 32 MB`、`limits.files = 1`，单字段 `file`；缺少文件/多文件/`LIMIT_FILE_SIZE` → 400 `VALIDATION_ERROR`（`field='file'`、`limit`）；调用 `pdfExtractionService.extract` → 200 `{ text }`；`ProviderError` → 502 `PROVIDER_ERROR`（`category`、`hint`）；不写 DB、不发 SSE
    - _Requirements: 17.2, 17.3, 17.6, 17.8, 17.9, 17.10, 17.11, 17.12_
  - [ ] 10.5 实现 `src/server.js` 启动序列
    - 顺序：`dotenv.config()`（缺失跳过）→ `loadSettings`（错误 → stderr 变量名 + 原因，exit 1）→ `validateEquivalenceTable`（违规 → stderr 每行 `equivalenceTable.js: row N (surface "…"): <原因>`，exit 1）→ 确保 `data/` 与 `data/recordings/`（EACCES → stderr 路径 + 原因 + "见 docs/SETUP.md 第 (f) 节"，exit 1）→ `openDatabase`（`StorageInitError` → stderr 路径 + 原因，不删不建，exit 1）→ `sweep`（stdout 计数）→ Key 未配置时 stdout 警告（含变量名与 SETUP.md 第 (e) 节）→ `app.listen(port, '127.0.0.1')`（`EADDRINUSE` → stderr 端口号 + `PORT` 变量名，exit 1）→ stdout `http://127.0.0.1:<port>`
    - _Requirements: 1.2, 1.10, 2.5, 2.6, 2.8, 2.10, 2.11, 3.7, 9.11, 15.7, 15.8_
  - [ ] 10.6 编写集成测试基础设施与启动场景测试
    - `test/helpers/testServer.js`：`fs.mkdtemp` 临时目录、`createFakeFetch`、`createApp` 监听端口 0，返回 `{ baseUrl, fakeFetch, db, dataDir, close }`
    - 以子进程启动 `src/server.js` 测试：空目录自动创建 `data/`、`recordings/`、`trainer.sqlite` 并打印地址；已有库不重建；非 SQLite 文件 → 非零退出且文件不变；非法 `PORT`/`TRANSCRIBE_URL` → 非零退出且 stderr 含变量名、不含 Key；端口被占用 → 非零退出且 stderr 含端口号与 `PORT`；无 Key → stdout 含警告仍启动；注入含重复 surface 的 Equivalence_Table（通过环境变量指向测试表文件或直接调用启动函数）→ 非零退出；启动时 sweep 打印两个计数并把 `transcribing` 置为 `failed`
    - _Requirements: 1.2, 1.10, 2.5, 2.6, 2.7, 2.8, 2.10, 2.11, 3.7, 6.13, 9.11, 15.7, 15.8_
  - [ ] 10.7 编写 Chapter 与 Brief 的集成测试
    - 创建 Chapter → 201、items 与 `splitScript` 一致、Brief 自动生成写入两列、fake Chat 收到 `response_format` 与完整 Script；Brief 返回超限内容 → 整理后写入；非 JSON → `failed/other`；两者皆空 → `failed/other`；并发修改 Script 后旧响应被丢弃；`PUT /brief` 五条规则各一例 400 + `rule`；生成中 `PUT` → 409 BUSY；`regenerate` 无 Key → 409 `API_KEY_MISSING`；`PATCH {title}` 不改其他字段；`PATCH {script}` 重置 items、删除 Item_Recording 与 comparison、保留 Chapter_Recording 与 practice_log、`script_version += 1`；`DELETE` 级联删除行与文件；列表排序与 `lastPracticedAt`/`chapterScore` 为 null 的情形；标题/Script 校验 400
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 5.6, 5.7, 5.9, 5.10, 5.11, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 14.8_
  - [ ] 10.8 编写录音、转写与比对的集成测试
    - 上传 Chapter_Recording → 201、文件存在、SSE 收到 `chapter.changed`；fake Transcription 收到 `languages[]=en`、无 `language`、`prompt` 等于 summary、`keywords[]` 逐条、空 summary/空 keywords 时省略；提示过长一次重试与二次失败归 `other`；401/429/网络错误/500 四类映射；成功响应含 `languages`/`words` 额外字段被忽略；空文本保存为 `''`；Transcript 到达后 `comparison_results` 写入、`sentence_items` 更新、practice_log 追加整章记录；上传 Item_Recording → 单句比对 → 该 item 更新 + 单句 practice_log，Chapter_Score 不变；替换录音后旧 `GET /audio` 返回 404；`retranscribe` 对 `transcribing` 返回 409 BUSY、对 `too_large` 返回 409 `AUDIO_TOO_LARGE`；> 25 MB 上传 → `failed/too_large` 且 fake 未被调用；`GET /audio` 支持 `Range`；Script 修改后旧录音 Transcript 到达 → `stale`
    - _Requirements: 4.3, 6.1, 6.2, 6.3, 6.4, 6.5, 6.8, 6.9, 6.10, 6.11, 6.14, 10.1, 10.11, 10.14, 11.4, 11.5, 11.8, 11.12, 12.1, 13.1, 13.2, 13.3, 14.1, 16.5_
  - [ ] 10.9 编写 Pdf_Extraction 的集成测试
    - 上传合法 PDF → 200 `{ text }`，fake Chat 收到的 `file_data` 解码后与上传字节一致、`text` 部分等于 `PDF_EXTRACTION_PROMPT`；四类失败 → 502 + `category`；带 "page" 的 400 → `hint='page_limit'`；空文本 → `hint='no_text'`；扩展名/类型/大小/多文件/缺文件 → 400 + `limit`；无 Key → 409 `API_KEY_MISSING` 且 fake 未被调用；全过程 `data/` 文件集合与 DB 行数不变、未创建 Chapter；响应与 fake 记录的日志中不含 API Key
    - _Requirements: 17.2, 17.3, 17.4, 17.6, 17.8, 17.9, 17.10, 17.11, 17.12_
  - [ ] 10.10 编写出站请求与 API Key 边界的集成测试
    - 无 Key 时：创建 Chapter、上传录音、`retranscribe`、`regenerate`、上传 PDF 均不触发 fakeFetch；有 Key 时：fakeFetch 收到的全部请求 URL ∈ `{transcribeUrl, chatUrl}` 且 `Authorization` 为 `Bearer <key>`；所有 API 响应体、`GET /api/settings`、SSE 数据、DB 全部文本列、stdout/stderr 捕获中均不含 Key 字符串；Provider 错误消息中注入 Key 后响应中显示为 `***`
    - _Requirements: 1.4, 3.2, 3.3, 3.5, 3.6, 17.11, 17.12_

- [ ] 11. Checkpoint：服务端全部测试通过
  - 运行 `npm test`，确保任务 7–10 的属性测试、例子测试与集成测试全部通过；`npm start` 能启动并打印地址；如有疑问向用户确认。

- [ ] 12. Web_UI 基础：路由、API 封装与纯函数库
  - [ ] 12.1 实现 `public/index.html`、`public/styles.css`、`public/app.js` 与 `public/api.js`
    - `index.html`：单页、`<script type="module" src="app.js">`、不引用任何外部 URL；`styles.css` 定义通过/未通过/未匹配高亮/禁用态/横幅样式
    - `app.js`：hash 路由 `#/`、`#/new`、`#/chapters/:id`、`#/chapters/:id/items/:itemId`、`#/settings`；全局 `state`（`recording`、`capabilities`、`serverUnreachable`）；`render(state)` + `bind(root, actions)` 视图协议；启动时能力检测（`navigator.mediaDevices?.getUserMedia && window.MediaRecorder`）
    - `api.js`：`request(path, opts)` 10 秒 `AbortController` 超时，连接拒绝/中断/超时 → `ServerUnreachableError`；`uploadPdf(file)` 70 秒超时；`uploadRecording`；`subscribeEvents(onChange)` 用 `EventSource` 订阅 `chapter.changed`
    - _Requirements: 1.3, 1.5, 1.6, 1.8, 15.2_
  - [ ] 12.2 实现 `public/lib/` 纯函数
    - `sortChapters(summaries)`、`filterItems(items, filter)`、`formatDuration(ms)`（`mm:ss`）、`countWords(text)`、`markUnmatched(displayText, unmatchedWords)`（按多重集逐个消费规范化后相同的单词位置，返回 `[{ word, unmatched }]`）、`validatePdfFile(file)`（扩展名不区分大小写、`type === 'application/pdf'`、`size ≤ 32 MB`，返回与服务端相同的 `ok`/`limit`）
    - `public/lib/briefRules.js`：`keywordLinesToList(text)`、`validateBrief({ summary, keywords })`，与 `src/core/briefText.js` 同一规则集与 `rule` 命名
    - `public/lib/normalizeLite.js`：供 `markUnmatched` 使用的单词规范化（可直接 import `src/core/normalizer.js` 的同一实现，若 `public/` 不能引用 `src/` 则复制纯函数并在仓库测试中断言两者源码一致）
    - _Requirements: 7.3, 10.10, 12.3, 12.6, 14.4, 5.9, 17.1_
  - [ ] 12.3 编写 Chapter 列表排序的属性测试
    - **Property 9: Chapter 列表排序**
    - 随机 `ChapterSummary[]`：结果是原数组的排列、非 null `lastPracticedAt` 全在 null 之前、前组按 `lastPracticedAt` 降序、后组按 `createdAt` 降序
    - **Validates: Requirements 7.3**
  - [ ] 12.4 编写未匹配单词高亮位置的属性测试
    - **Property 23: 未匹配单词高亮位置**
    - 随机 displayText 及其 `tokenize` 结果的保序子多重集 `U`：标记位置数等于 `U.length`、被标记单词依次规范化后等于 `U`、未标记单词覆盖其余全部单词
    - **Validates: Requirements 10.10**
  - [ ] 12.5 编写筛选保序且完备的属性测试
    - **Property 24: 筛选保序且完备**
    - `filter ∈ {all, failed, passed}`：结果是子序列、每项满足谓词、满足谓词的每项都在结果中
    - **Validates: Requirements 14.4**
  - [ ] 12.6 编写 PDF 上传校验边界的属性测试
    - **Property 29: PDF 上传校验边界**
    - 随机 `{ originalName, mimeType, sizeBytes }`（含 `.PDF`/`.pdf.exe`/无扩展名、三种 mimeType、0–40 MB 含 32 MB 与 32 MB + 1）：`validatePdfUpload(meta).ok ⇔` 三条件同时成立；拒绝时 `limit` 为按扩展名 → 内容类型 → 大小顺序的首个不满足项，`message` 含上限描述；`lib/validatePdfFile` 对同一输入（构造 `{ name, type, size }`）给出相同 `ok` 与 `limit`
    - **Validates: Requirements 17.1, 17.2**
  - [ ] 12.7 编写 Web_UI 基础单元测试
    - `briefRules.validateBrief` 与 `src/core/briefText.validateBrief` 对随机输入返回相同 `ok` 与 `rule`；`keywordLinesToList` 去各行首尾空白并删空行；`formatDuration(0)` → `00:00`、`formatDuration(61000)` → `01:01`；`api.request` 用假 fetch 模拟连接拒绝/挂起 10 秒 → `ServerUnreachableError`，`uploadPdf` 在 10 秒不超时、70 秒超时；路由解析各 hash 得到正确视图名与参数
    - _Requirements: 1.8, 5.6, 5.9, 12.3, 17.1_

- [ ] 13. Web_UI 视图与媒体组件
  - [ ] 13.1 实现 `public/views/home.js`
    - 渲染 Chapter 列表（标题、`itemCount`、`passedCount`、`chapterScore` 或"未比对"、`lastPracticedAt` 或"未练习"），列表已由服务端排序；每项点击进入 Chapter 视图（1 次点击可达"开始录音"）；无 Chapter 时显示引导文字与"新建 Chapter"入口；顶部"新建 Chapter"入口
    - _Requirements: 1.5, 1.9, 7.3_
  - [ ] 13.2 实现 `public/views/newChapter.js`
    - 标题输入框、Script 文本框、`<input type="file" accept="application/pdf,.pdf">` 并列；选择文件 → `validatePdfFile` 失败时显示指出具体限制的提示且不上传；通过 → `uploadPdf`，状态 `extracting`（显示"PDF 解析中"，禁用文件控件与提交按钮，标题与文本框可编辑）；成功 → 文本填入 Script 文本框、回到 `idle`；失败 → `failed`，显示"PDF 解析失败" + 四类文案 + `hint` 补充文案（`page_limit`/`no_text`），恢复文件控件，不改标题与文本框；`API_KEY_MISSING` → 提示配置 `OPENAI_API_KEY` 并重启
    - 提交 → 本地 `validateTitle`/`validateScript` 等价校验 → `POST /api/chapters` → 1 秒内跳转 Chapter 视图；400 时显示错误并保留输入；离开表单丢弃状态并忽略迟到的 PDF 响应
    - _Requirements: 3.6, 7.1, 7.2, 7.8, 7.9, 7.10, 17.1, 17.2, 17.5, 17.6, 17.7, 17.9, 17.10, 17.11, 17.13_
  - [ ] 13.3 实现 `public/recorder.js`
    - `createRecorder({ onTick, onStop, onError })`：`start()` 调 `getUserMedia({ audio: true })`，mimeType 取 `['audio/webm;codecs=opus','audio/webm','audio/mp4']` 中首个 `isTypeSupported`，`MediaRecorder.start(1000)`，`performance.now()` 计时，每秒 `onTick(elapsedMs)`；30 分钟自动 `stop()` 并标记 `reason='max_duration'`；`track.onended`/`recorder.onerror` → 结束采集并标记中断原因；`stop()` 返回 `{ blob, mimeType, durationMs }`；权限拒绝 → `onError({ reason })` 并回到未录音态
    - 上传封装：`durationMs < 1000` → 提示过短不上传；上传失败保留 blob 并提供"重试上传"；离开 Chapter 视图释放
    - 录音中设置 `state.recording = true`，由视图据此禁用全部"开始录音"/"重练"与 Player 控件
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 11.3, 11.10, 12.9_
  - [ ] 13.4 实现 `public/player.js`
    - 单个共享 `HTMLAudioElement`；`play(recordingId, audioUrl)` 切换 src 前把上一个的进度归零并通知其视图重置；`pause()`/`resume()`/`stop()`；`timeupdate` 每秒回调 `mm:ss` 已播放/总时长；`ended` → 隐藏控件、进度归零；`error` → 该录音旁显示"无法播放"，其他控件不受影响；`state.recording` 时全部控件 disabled
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.7, 12.8, 12.9_
  - [ ] 13.5 实现 `public/views/chapter.js`
    - 顶部：标题、Chapter_Score（无 comparison 时"未比对"）与来源时间、"通过句数/总句数"、"开始录音"/"停止录音"与录音时长、Chapter_Recording 播放控件与时长、转写状态（转写中/完成显示 Transcript 全文/失败四类文案/未识别出任何文字/`too_large` 含实际大小与 25 MB/`stale` 提示 Script 已变更）与"重新转写"控件
    - Brief 区域：五态（暂无 Brief / 生成中禁用控件 / 失败四类文案 / 未配置 API Key / 展示 summary 全文与 keywords 逐条标签）；编辑态两个多行文本框（summary、每行一条 keywords），保存前 `briefRules.validateBrief` 预校验并显示违规规则、保留输入；`PUT /brief` 成功后 1 秒内显示保存成功；"重新生成 Brief" 在现有内容非空时二次确认
    - Sentence_Item 列表：筛选项"全部/未通过/已通过"（默认全部，无结果时显示"该筛选条件下无句子"）、每句 seq、`displayText`（用 `markUnmatched` 以 `<mark class="unmatched">` 高亮）、`score`、通过/未通过两种视觉标记、`recognizedWords`、"重练"控件（通过与未通过都显示）、Item_Recording 播放控件（无录音时 disabled）与时长
    - Practice_Log 区域：新→旧，整章记录显示时间/Chapter_Score/通过数/总数，单句记录显示时间/原文/状态/score/未匹配单词；无记录显示"尚无练习记录"；不含任何评价性文案
    - 编辑标题/Script（相同校验；Script 修改且已有 Recording/Comparison/通过句子时二次确认并说明后果）、删除 Chapter（二次确认后返回列表）
    - 订阅 SSE `chapter.changed` 后重新 `GET /api/chapters/:id` 刷新
    - _Requirements: 4.1, 4.2, 4.3, 5.4, 5.5, 5.6, 5.7, 5.9, 5.10, 6.7, 6.8, 6.9, 6.11, 6.12, 6.14, 7.4, 7.5, 7.6, 7.7, 7.11, 10.10, 10.13, 10.14, 11.1, 11.7, 11.12, 12.2, 12.3, 12.6, 13.5, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 16.2, 16.3, 16.4_
  - [ ] 13.6 实现 `public/views/retry.js`
    - 显示该句原文、当前 `score` 与未匹配单词、现有 Item_Recording 播放控件（若有）、"开始录音"控件；停止后上传 `kind=item`；转写中状态；完成后显示本次通过/未通过、score、高亮未匹配单词、`recognizedWords`，保留"再次重练"与新录音播放控件；转写失败显示错误与"重新转写"；"返回"回到 Chapter 视图并刷新
    - _Requirements: 11.2, 11.3, 11.4, 11.6, 11.9, 11.11, 12.2_
  - [ ] 13.7 实现 `public/views/settings.js` 与全局横幅
    - Settings 视图只读显示 `apiKeyConfigured`、`transcribeModel`、`transcribeUrl`、`chatModel`、`chatUrl`、`port`，以及"修改配置需编辑 .env 文件并重启 Local_Server"与 SETUP.md 第 (e) 节名称
    - 不支持麦克风横幅（列出缺失能力与受支持浏览器，持续可见，仅禁用录音/重练控件）；"无法连接本地服务"横幅（含 `npm start`，持续可见）
    - _Requirements: 1.6, 1.8, 3.4_
  - [ ] 13.8 编写视图渲染单元测试
    - 在 Node 中以字符串渲染断言：home 空列表显示引导文字；newChapter 三态（`extracting` 禁用文件控件与提交、标题可编辑；成功填入文本；失败显示四类文案与 `hint` 补充、保留输入；`API_KEY_MISSING` 文案含 `OPENAI_API_KEY`）；chapter 视图 Brief 五态、`too_large` 文案含实际大小与 25 MB、`stale` 提示、筛选为空的提示、Practice_Log 为空的提示、`state.recording` 时全部开始录音/重练/播放控件 disabled、未匹配单词 `<mark>` 数量等于 `unmatchedWords.length`、不含评价性文案；retry 视图各状态；settings 显示六项值；两种横幅
    - _Requirements: 1.6, 1.8, 1.9, 3.4, 4.2, 5.4, 5.5, 5.6, 5.10, 6.7, 6.9, 6.11, 6.14, 7.4, 10.10, 10.14, 11.1, 11.2, 11.6, 11.10, 12.6, 12.9, 14.2, 14.3, 14.6, 14.7, 16.2, 17.5, 17.6, 17.9, 17.10, 17.11_
  - [ ] 13.9 编写 recorder 与 player 状态机单元测试
    - 用手写 mock 替代 `navigator.mediaDevices`、`MediaRecorder`、`Audio`、`performance.now`、定时器：权限拒绝 → `onError` 且回到 idle；正常 start/stop 返回 blob 与 durationMs；< 1000 ms 不上传；30 分钟自动停止且 `reason='max_duration'`；`track.onended` 中断按停止流程处理；上传失败保留 blob；player 切换录音时前一个进度归零、`ended` 隐藏控件、`error` 标记"无法播放"
    - _Requirements: 4.1, 4.3, 4.4, 4.5, 4.8, 4.9, 4.10, 12.4, 12.5, 12.7, 12.8_

- [ ] 14. Checkpoint：Web_UI 测试通过并与服务端联调
  - 运行 `npm test`，确保任务 12–13 的测试全部通过；`npm start` 后在浏览器打开 `http://127.0.0.1:3000` 能看到主界面；如有疑问向用户确认。

- [ ] 15. 文档验证与端到端冒烟测试
  - [ ] 15.1 编写 SETUP.md 命令可执行性测试
    - `test/integration/setupDoc.test.js`：解析 `docs/SETUP.md` 中的代码块，断言 `npm install`、`npm start`、`npm run dev`、`npm test` 均出现且对应脚本存在于 `package.json`；第 (e) 节列出的变量名集合等于 `ENV_VARS`，每项标注默认值与 `gpt-transcribe`；第 (d) 节包含 `data/trainer.sqlite` 与 `data/recordings/`；以子进程执行 `node src/server.js`（临时 `dataDir`、空闲端口）并断言 5 秒内 stdout 出现 `http://127.0.0.1:<port>`，`GET /api/health` 返回 `ok: true`；按第 (f) 节步骤删除 `data/` 后再次启动能重新初始化
    - _Requirements: 1.1, 2.1, 2.3, 2.5, 2.6, 2.9_
  - [ ] 15.2 编写端到端冒烟测试
    - `test/integration/e2e.test.js`：用 `testServer` + fake Provider 走完整闭环——`POST /api/chapters`（含说话人标记与缩写的 Script）→ SSE 收到 `brief` 事件且两列写入 → 上传 Chapter_Recording → fake 收到 `prompt`/`keywords[]` → Transcript 保存 → `comparison_results`、`sentence_items`、整章 practice_log → 对一个未通过句子上传 Item_Recording → 单句比对与单句 practice_log、Chapter_Score 不变 → 替换 Chapter_Recording 后旧文件删除、Item_Recording 保留 → `PATCH {script}` 重置 → `GET /api/chapters` 排序正确 → `POST /api/pdf/extract` 返回文本且 DB/`data/` 无变化 → `DELETE` 后 `data/recordings/` 为空；全过程响应不含 API Key
    - _Requirements: 5.1, 5.3, 6.1, 6.2, 7.2, 7.3, 7.6, 7.7, 10.11, 11.5, 11.8, 11.12, 13.1, 13.2, 14.1, 15.6, 17.6, 17.8_

- [ ] 16. Final checkpoint：全部测试通过
  - 运行 `npm test` 确保全部测试通过；核对 `README.md`、`docs/SETUP.md` 与实际脚本、默认值一致；如有疑问向用户确认。

## Notes

- 本规格中全部测试子任务均为必做（无 `*` 标记），因为正确性属性是该特性的核心交付物
- 每个属性测试对应设计文档 "Correctness Properties" 中的一条 Property，文件顶部注释标注 `// Feature: english-shadowing-trainer, Property N: <标题>`，使用 `fast-check` 且 `numRuns: 100`
- 每个任务引用的需求编号为粒度到 Acceptance Criteria 的条目（如 `6.5`）
- 共享的属性测试生成器（Script、Transcript、Brief、Normalizer 文本、Equivalence_Table 破坏）集中在 `test/helpers/generators.js`，假 OpenAI Provider 在 `test/helpers/fakeOpenAI.js`，集成测试服务器在 `test/helpers/testServer.js`
- Checkpoint 任务（6、11、14、16）用于在层与层之间确认 `npm test` 全绿后再继续
- 四种浏览器真实录音/回放、无外网运行、UI 响应时间与真实 PDF 抽查属于手工 checklist，不在本任务列表内（见设计文档 Testing Strategy）

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1", "4.1", "4.3", "5.1", "5.5"] },
    { "id": 2, "tasks": ["2.2", "3.2", "4.2", "4.4", "5.2", "5.3", "5.6", "5.7", "7.1", "7.2"] },
    { "id": 3, "tasks": ["2.3", "2.4", "2.5", "2.6", "2.7", "3.3", "3.4", "3.5", "4.5", "4.6", "4.7", "4.8", "4.9", "4.10", "4.11", "7.3", "7.5", "8.1"] },
    { "id": 4, "tasks": ["5.4", "7.4", "8.2", "8.5", "8.6", "8.8"] },
    { "id": 5, "tasks": ["8.3", "8.4", "8.7", "9.1"] },
    { "id": 6, "tasks": ["9.2", "9.3", "9.6", "9.8"] },
    { "id": 7, "tasks": ["9.4", "9.7"] },
    { "id": 8, "tasks": ["9.5"] },
    { "id": 9, "tasks": ["9.9", "9.10", "9.11", "10.1"] },
    { "id": 10, "tasks": ["10.2", "10.3", "10.4"] },
    { "id": 11, "tasks": ["10.5", "12.1", "12.2"] },
    { "id": 12, "tasks": ["10.6", "10.7", "10.8", "10.9", "10.10", "12.3", "12.4", "12.5", "12.6", "12.7", "13.3", "13.4"] },
    { "id": 13, "tasks": ["13.1", "13.2", "13.5", "13.6", "13.7"] },
    { "id": 14, "tasks": ["13.8", "13.9", "15.1"] },
    { "id": 15, "tasks": ["15.2"] }
  ]
}
```
