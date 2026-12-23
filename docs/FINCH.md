# Finch 环境安装与本地迁移

项目统一使用 Finch 管理本地应用环境，提供安装准备、启动、停止、状态检查和导出恢复入口。

应用运行依赖放在本机 Finch 容器里，数据库和录音继续保存在项目的 `data/`，已有 `.env` 保留。安装与迁移脚本不上传镜像、数据库、录音或配置，跨机文件传输由用户自行完成。

仓库中的 `Dockerfile` 和 `.dockerignore` 是 Finch 构建标准容器镜像使用的文件，不需要另装 Docker。镜像包含 Poppler、Tesseract 和英语识别数据，无需在 Mac 宿主机另装工具。上传 PDF 后只在本地检查 32 MB、1–100 页限制并提取全文，保留换行与页序，标题默认文件名且可修改。用户在大文本框修正内容后点击 `Send`，才调用一次 `CHAT_MODEL`，发送确认的全文，生成 Tasks 和统一的 `Recognition context`；核对、编辑 Tasks 与背景后创建，直接保存审核结果，不重复生成。编辑全文后必须重新 `Send`，旧生成结果不能保存。Tasks 保留原有段落或连续发言，不按句号拆分；角色与时间只作标签。程序核对覆盖规模，仍需人工审核。每次处理最长 5 分钟，浏览器等待 330 秒。临时 PDF 与页图处理后清理，不进入 `data/`、数据库或迁移包。

两种输入模式只在全文来源上不同：PDF 本地提取，Custom text 填写标题并粘贴全文，后续共用审核、`Send`、生成 Tasks 与背景、再审核编辑与创建流程。创建复用已审核结果，不再生成第二次背景。修改全文使旧结果失效，精确恢复为成功发送的全文可复用对应结果；背景编辑须先保存或取消，再发送或创建。录音、转写、比对和多 Task 连读也由两种模式共用。

自动生成背景会按全文长度和信息密度调整目标长度，始终合计不超过 300 words；长材料还有生成时的生成最低词数检查，防止背景过短。背景可点击 `Edit` 手动修改，手动内容和旧背景没有最低字数要求，仍需满足上限与不泄漏台词的检查。具体规则见 [配置参考](SETUP.md#e-env_file-配置方法)。

## 第一次准备与启动

在项目目录执行：

```sh
bash setup-finch.sh
bash sing-english-finch.sh start
```

然后在浏览器打开 **http://127.0.0.1:3000**。

`setup-finch.sh` 检测并复用已有 Finch，按当前系统准备所需运行环境，然后委托 `sing-english-finch.sh setup`：

1. 检查本机 Finch 和容器工具是否可用，只连接本地 Finch 运行时。
2. macOS 的 Finch VM 不存在时初始化，已停止时启动，已运行时保留；不删除或重建已有 VM。
3. 保留已有 `.env`，首次使用时从模板创建配置；准备数据目录。
4. 普通源码目录在本机构建应用镜像；迁移目录先校验并载入随包的本地镜像。
5. 用无网络工具容器初始化或升级数据库，不调用语音转写、简介生成或 PDF 的云端 API。

如果当前仍在运行 `npm start` / `npm run dev`，先在原终端按 Ctrl+C，再切换到 Finch。原生 Node 和 Finch 不能同时使用同一份 `data/`；目录锁会阻止并发访问，不应手工删除运行中实例的锁。

API Key 沿用原有 `.env`。没有 Key 可以提取 PDF、输入或编辑草稿，以及对已有章节录音和回听；两种模式的新章节都要先联网 `Send` 成功，不能离线粘贴后直接创建。配置 Key 后再用 stop、start 重启应用容器，才会读取新配置。

## 平台与安装范围

当前项目提供 macOS / Linux 的 Bash 入口，要求 Finch 1.19 或以上；本机使用 v1.19.0 验证。尚未提供 Windows 原生 PowerShell Finch 脚本。

- **macOS**：识别 Intel / Apple Silicon，优先复用 PATH、Toolbox 或应用目录中已有的 Finch。未安装时，有 Homebrew 才使用 `brew install --cask finch`；没有 Homebrew 时提供 Finch 官方安装指引，不自动安装 Homebrew，也不替换已有工具。
- **Linux**：复用已安装且依赖准备齐全的 Finch。缺少时给出官方安装指引，不擅自改动系统 containerd、BuildKit 或其他容器服务。
- **Windows**：Finch 官方支持的 Windows 条件与本项目入口覆盖不同；目前不能承诺直接运行这些 Bash 脚本即可完成 Windows 原生部署。需要后续补充对应入口并实测。

首次安装、VM 初始化和源码构建可能需要联网下载 Finch、VM 资源、基础镜像和 npm 依赖。工具安装与主机授权由用户按系统提示完成；脚本不修改系统授权设置。

Linux 入口只接受本地 Unix socket 运行时地址；配置不可读或无法明确判断时会停止，不输出配置内容，也不修改配置。

## Finch VM 的共享目录

macOS 的 Finch VM 默认共享用户主目录。项目目录、`.env`、`data/` 以及导出目标的父目录都需要能被 VM 挂载访问。

建议项目和导出目录放在自己的主目录下，例如：

```text
~/IdeaProjects/sing_english/
~/SingEnglish-export/
```

导出父目录需要可写。脚本会通过无网络工具容器检查项目、资料与导出挂载；不可访问时明确失败，不悄悄换一个位置，也不自动修改全局 Finch 共享配置。

如果需要使用主目录之外的磁盘，按 Finch 官方说明，在用户 Finch 配置的 `additional_directories` 中加入所需目录，并在安全窗口重启 VM。重启可能影响该 VM 中其他项目，先安排好正在运行的工作；项目脚本不会替用户停止整台共享 VM 或修改全局配置。

## 日常命令

```sh
bash sing-english-finch.sh start
bash sing-english-finch.sh status
bash sing-english-finch.sh stop
```

start 使用已准备的本地镜像，等待应用健康检查后显示本地网址，不隐式拉取镜像或重建程序。stop 只停止本项目的应用容器，保留主机的资料，不停止整个 Finch VM。

健康检查定义在应用镜像的 `HEALTHCHECK` 中。Finch 自带的 Compose 会忽略服务级 `healthcheck` 配置，因此脚本读取容器实际健康状态，确认 healthy 后才报告启动成功。数据库初始化、校验与导出等短期工具容器关闭网络，并根据工具进程退出码判断成功。

如果 Finch VM 已被关闭，先重新运行 setup 准备运行环境。检查入口可使用：

```sh
bash setup-finch.sh --check
```

检查模式不初始化或启动 VM。VM 未运行时只报告状态，不继续调用可能触发 Finch 自动初始化的 Compose 或引擎命令。

宿主机只发布 `127.0.0.1:3000`。程序不会开放给局域网；Finch 内部容器端口仍为 3000。

## 导出完整应用环境

在原电脑的项目目录执行，指定一个尚不存在、项目目录之外的目标。父目录需要先存在并能被 Finch VM 访问：

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-export"
```

带空格的路径请保留引号。工具不会覆盖已有目录，也不会把资料合并到另一台电脑已有的环境中。

导出先停止本项目的 Finch 应用容器，再生成 SQLite 一致快照和对应录音。若原生 Node 仍在运行，请先停止；原生服务与 Finch 共用数据目录锁。

导出目录包含：

```text
SingEnglish-export/
├── setup-finch.sh、sing-english-finch.sh
├── src/、public/、scripts/、docs/
├── Dockerfile、finch-compose.yaml
├── package.json、package-lock.json
├── .env                         # 保留非密钥配置，默认 Key 留空
├── data/
│   ├── trainer.sqlite           # 一致的数据库快照
│   └── recordings/             # 数据库引用的录音
├── finch-image.tar              # 本机已构建的应用镜像与依赖
├── finch-image.sha256           # 载入前的镜像校验值
├── finch-environment.json       # 镜像 ID、操作系统、CPU 架构等
└── portable-manifest.json       # 应用、镜像与资料的校验清单
```

镜像由本地 Finch 的 save 命令写入 tar，恢复使用本地 load。脚本不执行 push，不上传任何镜像仓库，不通过远程容器运行时或构建器传输环境。导出工具容器关闭网络；首次构建可能联网下载资源，源码构建、打包和资料拷贝均在本机进行。

默认不包含 API Key。自己的受控迁移如需带完整 `.env`，显式使用：

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-private" --include-env
```

带 Key 的目录由用户妥善保管；脚本不将 Key 打印到终端。导出只包含数据库引用的录音，不包含孤儿音频、旧备份、运行时锁、WAL / SHM、主机 `node_modules`、未保存的录音或浏览器草稿。

程序源码变化后先运行 `bash setup-finch.sh --rebuild`，再导出，避免新源码搭配旧镜像。导出完成后不会自动恢复原电脑的应用服务；需要继续练习时再运行 start。

## 在另一台电脑恢复

1. 用户自己复制整个导出目录到新电脑，推荐放在该机用户主目录中。
2. 在新目录运行 `bash setup-finch.sh`，准备本机 Finch，校验并载入随包镜像，初始化资料。
3. 默认包不带 Key；首次校验成功后，在新目录 `.env` 填入自己的 API Key。
4. 运行 `bash sing-english-finch.sh start`，访问 **http://127.0.0.1:3000**。

首次恢复前不要改 `.env` 或资料文件，避免与导出清单不一致。首次恢复成功后，脚本记录只属于本机的安装标记；重复 setup 保留正常变化的数据库和配置，不再用初始清单冻结运行中的资料，但仍核验镜像。标记不随下一份导出迁移。

镜像保存的是来源电脑已有的 Linux CPU 架构，例如 arm64 或 amd64。同架构目标机已安装 Finch、VM 可用且包完整时，可直接从本地载入应用镜像。跨架构不会悄悄改为联网构建；需要显式选择：

```sh
bash setup-finch.sh --rebuild
bash sing-english-finch.sh start
```

重建在目标电脑联网下载对应架构的基础镜像与依赖，保留已复制的用户资料，不上传镜像或资料。

迁移包不包含 Finch 安装程序、整台 VM、操作系统、运行中进程内存、主机登录状态或浏览器麦克风权限。目标电脑仍需准备 Finch 与可用的本地运行环境。

## 云端功能与本地迁移的边界

安装和迁移工具只在本机处理用户环境与资料。PDF 上传提取也在本地完成，不调用云端；两种输入模式都只在点击 Send 后发送确认的全文，一次生成 Tasks 和背景。创建只保存审核结果。录音转写发送音频与最多 300 words 的安全背景，背景重新生成会发送章节正文。这些云端功能沿用应用配置并使用用户自己的 API 额度。

## 初始运行验证

截至 2026-12-12，macOS Apple Silicon 上已复用本机已有的 Finch v1.19.0 与现有 VM，完成 Linux ARM64 应用镜像构建、数据库初始化和应用切换。原生 Node 服务已停止，Finch 应用容器通过真实健康检查，本地网页和 API 可正常访问。

切换前已备份 SQLite；切换后逐表内容、章节列表、配置文件哈希与录音引用核对一致：1 个章节、4 个 Tasks、0 条录音。宿主实际监听为 `127.0.0.1:3000`，`.env` 只读挂载，镜像本身不含真实 Key 或用户资料。

首次切换未包含真实麦克风、付费 AI API、完整 Finch 导出恢复和跨机器迁移验收；不能把该次启动验证当作这些流程已通过。后续验证与当前实际进度以 [PROGRESS.md](PROGRESS.md) 为准。

## 官方参考

- [Finch 官方项目与平台安装说明](https://github.com/runfinch/finch)
- [Finch Linux 安装说明](https://runfinch.com/docs/managing-finch/linux/installation/#generic)
- [nerdctl 命令参考](https://github.com/containerd/nerdctl#command-reference)
