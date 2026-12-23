# 本地环境与资料迁移

项目统一使用 Finch 运行和迁移应用环境。日常使用不需要在宿主机单独安装 Node.js、npm 或 SQLite；完整的准备与运行说明见 [FINCH.md](FINCH.md)。

## 准备与启动

在项目目录运行：

```sh
bash setup-finch.sh --check
bash setup-finch.sh
bash sing-english-finch.sh start
```

浏览器打开 **http://127.0.0.1:3000**。已有 Finch、`.env`、数据库和录音会保留。检查模式不安装或启动 VM；setup 按需启动已有 VM，未建立 VM 时才初始化。首次构建可能联网下载基础镜像和依赖，但用户资料始终保存在本地。

当前提供 macOS / Linux Bash 入口，要求 Finch 1.19 或以上；macOS Apple Silicon 已完成真实构建和启动验证，其他平台的验证范围见 [开发进度](PROGRESS.md)。当前没有 Windows 原生 Finch 脚本。

日常命令：

```sh
bash sing-english-finch.sh start
bash sing-english-finch.sh status
bash sing-english-finch.sh stop
```

start 使用已准备的本地镜像，不隐式联网拉取或构建；stop 只停止本项目，不停止整台 VM。宿主机只发布 `127.0.0.1:3000`，不开放给局域网。项目目录及导出父目录需要能被 Finch VM 访问，推荐放在用户主目录内。脚本不会修改全局共享配置。

## 导出完整环境

先在原电脑的项目目录指定一个尚不存在、位于项目之外的导出目录，父目录需先存在：

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-export"
```

脚本先检查源码与本地镜像一致，再停止本项目的 Finch 应用容器，导出数据库快照和引用录音。若原生 `npm start` / `npm run dev` 仍在运行，先在其终端按 Ctrl+C；目录锁会拒绝运行中的服务与导出同时访问资料。导出完成后原应用保持停止，需要继续使用时再运行 start。

导出内容：

```text
SingEnglish-export/
├── setup-finch.sh、sing-english-finch.sh
├── src/、public/、scripts/、docs/
├── Dockerfile、finch-compose.yaml
├── package.json、package-lock.json
├── .env                         # 非密钥配置，默认 API Key 留空
├── data/
│   ├── trainer.sqlite           # 一致的 SQLite 快照
│   └── recordings/             # 数据库引用的录音
├── finch-image.tar              # 本机应用镜像与运行依赖
├── finch-image.sha256           # 镜像文件校验值
├── finch-environment.json       # 镜像标识、系统与 CPU 架构
└── portable-manifest.json       # 应用、镜像与资料校验清单
```

`Dockerfile` 和 `.dockerignore` 是 Finch 构建标准容器镜像所需的文件，不代表另一套安装或运行入口。

导出使用本机 Finch save 写入本地 tar，恢复使用本地 load。**不执行 push，不上传任何镜像仓库，不代替用户向其他电脑传输资料。** 数据打包和校验工具容器关闭网络；首次构建或明确重建可能联网下载依赖。

目录不能位于当前项目内，也不能覆盖或合并已有目录。带空格的路径请加引号；挂载路径不能含逗号。SQLite 通过 backup API 生成快照，不复制 WAL / SHM、目录锁或孤儿音频；数据库引用的录音缺失、大小不符或路径非法时终止导出。失败只清理本次建立的临时目录。

修改源码后先执行 `bash setup-finch.sh --rebuild`，确保新源码和本地镜像一致，再导出。

默认不导出 API Key。自己的受控迁移如需带完整 `.env`，显式加上：

```sh
bash sing-english-finch.sh export "$HOME/SingEnglish-private" --include-env
```

包含 Key 的目录需自行妥善保管；脚本不把 Key 打印到终端。

## 在新电脑恢复

1. 自己把整个导出目录复制到新电脑，推荐放在其用户主目录内。
2. 在新目录执行 `bash setup-finch.sh`，准备本地 Finch，校验并载入镜像，初始化资料。
3. 默认包不含 Key；首次校验完成后，在新目录 `.env` 填入自己的 API Key。
4. 执行 `bash sing-english-finch.sh start`，访问 **http://127.0.0.1:3000**。

首次恢复前不要修改 `.env` 或资料文件，以免与导出清单不一致。首次恢复成功后，本机安装标记允许数据库和配置正常变化；重复 setup 仍校验镜像，但不会用初始清单冻结运行中的用户资料。本机标记不随下一次导出迁移。

数据库、章节、Tasks、结果、练习日志和录音从新目录的 `data/` 加载。每章 `Auto-transcribe recordings` 设置与 `pending` 待提交录音也会保留；恢复和启动不会自动发送旧录音。旧库升级至 schema v5 时默认关闭自动转写，并保留旧音频、转写、结果与日志。

### 跨 CPU 架构

镜像保留来源电脑的 Linux 架构，例如 arm64 或 amd64。同架构且 Finch 已就绪时可以本地载入；Apple Silicon 与 Intel 之间迁移需要显式在目标电脑重建：

```sh
bash setup-finch.sh --rebuild
bash sing-english-finch.sh start
```

重建会联网下载目标架构的基础镜像和依赖，保留复制来的用户资料，不上传环境。

## 导出范围

迁移包不包含 Finch 安装程序、整台 VM、操作系统、运行中进程内存、`.git`、`.idea`、宿主机 `node_modules`、旧备份、运行时锁或未引用的录音。浏览器草稿、尚未保存的录音、最近 Task 位置及麦克风权限也不在服务端导出内。原版播客音频由用户另行保管。

`npm run portable:export` 是 Finch 脚本内部复用的源码与资料打包工具，也可供开发者使用；它不包含应用镜像。用户的完整环境迁移统一使用上面的 Finch export 入口。

## 本地迁移与云端功能

安装与迁移只处理本地环境和资料。PDF 上传由本地工具提取；两种模式的全文在用户点击新建流程的 Send 后才发送给配置的 LLM，生成 Tasks 与背景。默认关闭自动转写时，录音和回听只在本地进行；明确点击 `Send for transcription` 或开启本章自动转写后保存新录音，才发送对应音频与安全背景。背景重新生成会发送章节正文。这些云端功能使用用户自己的 API 额度，与本地导出独立。

## 常见问题

- Finch VM 未运行：先重新执行 setup；检查模式不会自动启动它。
- 项目或导出目录不可访问：使用 VM 可访问的用户目录，或按 Finch 官方说明调整共享目录后重试。
- 源码和镜像不一致：执行 `bash setup-finch.sh --rebuild` 后重新导出。
- 架构不匹配：在目标电脑显式重建，不会隐式使用模拟运行。
- 数据目录正在使用：停止其他实例；异常退出后等待锁回收，不手动删除运行中的锁。
- 校验失败：重新复制完整导出目录，不跳过镜像或资料校验。

实际验证范围见 [PROGRESS.md](PROGRESS.md)。假 CLI 测试不能替代跨系统真机、完整镜像导出恢复或跨机迁移验收。
