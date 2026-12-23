# 连读练习与便携环境（2026-12-12）

本文件扩展 [双模式与段落 Task](task-modes.md)。PDF / 自定义文本仍然是输入模式；单 Task / 多 Task 连读是两种模式共用的练习方式。

本地运行与完整环境迁移统一使用 Finch，详见 [Finch 本地应用环境](finch-environment.md)。

## 多 Task 连读

1. 章节页的每个 Task 提供复选框，支持全选、清空与明确的已选数量。筛选视图不应悄悄取消已选项；进入练习前展示完整选择。
2. 用户选择至少两个同章 Tasks，可以跨过中间段落。服务端统一按原稿顺序排序，拒绝重复、越界、异章或无效标识。
3. 连读页依次展示所选段落及其角色、时间标签，不合并或重新拆分原有 Tasks。未选段落不出现在本次练习正文中。
4. 用户一次开始、一次停止，生成一条共享录音；默认本地保存后手动发送，也可开启本章自动转写。发送后只向 ASR 发起一次独立转写请求。
5. ASR 仍只收到音频、简短背景与关键词；不发送所选正文、角色、时间、顺序列表、历史转写或答案。
6. 本地 Comparator 仅把本次转写与所选 Tasks 按原序串联后的词列表对齐，再把结果归回对应 Task。更新所选段落的通过状态、匹配率、未匹配词及最近比对时间；未选 Task 不变。
7. 连读结果可以显示本次加权匹配率和通过数量，它代表本次选择，不冒充整章成绩。每个选中 Task 留一条结果快照，标明来自 Continuous reading。
8. 共享录音提供完整回放，不伪装成逐 Task 切割后的音频。单 Task 录音仍独立保留，用户可继续单段重练。
9. 每章只保留最新连读录音；替换它不删除单 Task 录音或旧整章录音。历史结果快照保留，旧音频删除后不再提供回放。
10. 内容版本变化后清空当前选择；旧连读音频、选中段落快照与日志保留，录音标为 stale。旧版本的异步结果不覆盖新内容。单段和连读并发返回时，旧录音的晚到结果不覆盖更新的朗读结果。
11. 开始录音时固定 chapterId、所选 Task IDs 及内容版本；上传失败重试使用该固定目标，不能被后来的选择或页面导航改写。
12. 沿用 1 秒至 30 分钟录音限制与 25 MB 转写限制，不自动切音频、不自动发起多次付费请求。

### 数据与接口

- SQLite schema v3 无损迁移现有库，保留 v1/v2 录音 ID、音频与日志。
- `recordings.kind` 增加 `batch`，保存选中 Task IDs、原文与标签快照、本次比较结果。
- `recording_tasks` 关联连读录音与 Tasks，用于录音已保存但转写尚未完成时的已练进度。
- `practice_log` 增加 `practice_mode`；逐 Task 结果沿用 `type=item`，用 `practiceMode=batch` 标记来源。
- POST `/api/chapters/:id/recordings?kind=batch&itemIds=1,3,4&durationMs=...` 上传一次原始音频。详情返回独立的 `batchRecording`，包含 `itemIds`、`items` 快照与 `comparison`。
- 单 Task 的 `recording` 仍仅指其独立录音；`batchRecordingId` 可指向共享的整段录音，不表示音频已经切割。
- `sentence_items.result_recording_id` 记录当前分数的实际来源，接口返回 `resultSource: { recordingId, kind } | null`。来源录音删除时清空引用但保留评分；旧库无法可靠推断来源时也返回 null，界面不猜测。
- Task 页与章节列表区分最新结果来源、完整连读录音和单段录音。即使连读覆盖了当前分数，旧单段录音仍明确标为 `Individual task recording`，不能让它看起来对应新分数。

## 可迁移的本地环境

### 统一 Finch 入口

- 用户日常安装不要求宿主机具备 Node.js、npm 或 SQLite。macOS / Linux 使用 `bash setup-finch.sh`，再运行 `bash sing-english-finch.sh start` 访问 `http://127.0.0.1:3000`；当前不提供 Windows 原生 Finch 脚本。
- 检测并复用已有 Finch，不重新安装、升级或覆盖。macOS 按需准备 VM，已有运行中的 VM 保留；不修改全局配置或共享目录。
- `setup-finch.sh --check` 只检查，不安装、初始化或启动 VM。源码构建通过本地 Finch 执行；迁移包校验后载入本地镜像。
- `sing-english-finch.sh start|stop|status|export` 是统一运行与迁移入口。普通 start 使用已准备的镜像，不隐式拉取或构建。
- 初始化与数据库迁移使用无网络工具容器，不调用云端 AI。原有 `.env` 和用户资料保留。

### 运行时与资料

- Finch 镜像封装 Node.js、应用代码、npm 依赖及 PDF 工具；SQLite 为嵌入式数据库，无需独立数据库服务。
- `Dockerfile` 和 `.dockerignore` 用于 Finch 的标准镜像构建；运行配置为 `finch-compose.yaml`，没有另一套容器引擎安装入口。
- `./data` 可写挂载为 `/app/data`，`.env` 独立只读挂载；真实 Key 和用户资料不进入镜像或构建上下文。
- 容器内端口为 3000，宿主机只发布 `127.0.0.1:3000`。原生开发服务只监听 loopback，与 Finch 共用数据目录锁，不同时运行。
- 同架构迁移可直接从本地载入完整镜像；跨架构时明确拒绝，只有显式 `setup-finch.sh --rebuild` 才联网本地重建并保留资料。
- 目标机需准备 Finch，安装程序、整台 VM、系统状态和浏览器权限不属于应用迁移包。

### 本地导出与恢复

- `bash sing-english-finch.sh export DESTINATION [--include-env]` 先校验源码和本地镜像，再停止本项目 trainer，不停止其他项目或整台 VM，导出后不自动恢复服务。
- 使用带心跳的数据目录锁拒绝运行与导出并发；异常退出的陈旧锁可回收，不要求手工删除。
- 产物包括启动所需源码、脚本、配置、SQLite 快照、引用录音，以及 `finch-image.tar`、`finch-image.sha256`、`finch-environment.json` 和 `portable-manifest.json`。
- 镜像通过本机 Finch save / load 写入和读取本地 tar。数据打包与校验工具容器关闭网络，不执行 push、不上传仓库，也不替用户跨机传输资料。
- SQLite 使用 backup API 生成一致快照；校验数据库引用、路径、录音大小与完整性，缺失文件即失败。不复制 WAL / SHM、目录锁、旧备份或孤儿录音。
- 只复制白名单源码和所需资料，拒绝覆盖已有目录或导出到项目内部；失败只清理自己的临时目录。
- 默认保留非密钥配置，Key 留空；显式 `--include-env` 才包含完整 `.env`，日志不打印 Key。
- 首次恢复先校验文件、数据库引用与镜像，再初始化资料；生成本机安装标记后允许配置和数据库正常变化。标记不随下一次导出迁移。
- 每章自动转写设置与 `pending` 录音随快照保留；启动和恢复不自动提交这些录音。浏览器草稿、未保存录音和最近 Task 位置不随服务端目录迁移。
- `npm run portable:export` 保留为通用源码与资料打包工具，不含应用镜像；完整迁移统一由 Finch export 入口完成。

## 验证

- 两种输入模式的选择、手动与自动提交、单次转写、未选结果保持、共享音频、替换、回滚、版本保护和重启持久化。
- 历史库迁移后保留 ID、录音、历史与有效外键。
- 导出和服务互斥；已有目标不覆盖；默认排除 Key，完整 `.env` 仅在显式选项下导出且日志不泄漏。
- 临时库与录音导出、校验、独立目录恢复后内容一致；损坏或丢失文件被拒绝。
- 使用假 Finch 验证生命周期、已有安装复用、本地运行限制、save / load、架构不匹配、显式重建、完整性和失败清理，不安装真实软件或上传资料。
- 真实 Finch 验证 loopback 端口、健康状态、只读配置与原资料一致性；假 CLI 测试不等同于跨系统真机验收，当前结果以 [开发进度](../../../docs/PROGRESS.md) 为准。
