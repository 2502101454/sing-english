# Finch 本地应用环境（2026-12-12）

本文件补充 [连读练习与便携环境](continuous-and-portability.md) 中的运行环境设计。项目统一使用 Finch，保留单套安装、运行和导出入口，使用独立的镜像标签、Compose 配置和本机安装标记。

## 安装和运行

- macOS / Linux 提供 `setup-finch.sh` 与 `sing-english-finch.sh`；当前不提供 Windows 原生 Finch PowerShell 入口，不把模拟测试视为跨平台验收。
- 复用本机已有 Finch，不替换安装、不改全局 VM 配置、不修改共享目录。macOS 缺少时可使用已有 Homebrew 安装官方 cask；其他缺少运行时的情况给出官方安装指引。
- macOS 显式检查 VM：不存在才初始化，停止才启动，运行中则复用。Linux 使用已准备好的本地 Finch 运行时。
- `setup-finch.sh --check` 不安装、不初始化、不启动 VM；VM 未运行时不得调用可能触发隐式初始化的容器或 Compose 命令。
- 源码安装通过 Finch 在本机构建标准容器镜像，标签为 `sing-english:finch-local`。迁移包使用本地 load；日常 start 不拉取、不构建镜像。
- 应用通过 `finch-compose.yaml` 运行，只发布宿主机 `127.0.0.1:3000`。`data/` 可写挂载，`.env` 只读挂载；镜像和构建上下文不包含真实配置与用户资料。
- 初始化使用无网络工具容器，只进行数据库迁移与资料检查。原生 Node 与容器共用数据目录锁，切换前必须停止原服务。
- 要求 Finch 1.19 或以上；当前在 v1.19.0 验证。Finch Compose 启动使用其支持的 up 参数，再查询容器健康状态，不使用 `up --wait`。
- 健康检查写入镜像的 `HEALTHCHECK`；Finch Compose 会忽略服务级 `healthcheck`，不能依赖该配置判断就绪。
- 本机保存镜像 ID，启动与导出检查该 ID，避免不同目录使用相同标签时误用其他版本。导出还检查源码与镜像中的程序一致。

## 导出和恢复

- `bash sing-english-finch.sh export DESTINATION [--include-env]` 写入新的本地目录。目标不能位于项目内部或覆盖已有目录；失败只清理自己的临时目录。
- 导出先检查项目及目标父目录能被 Finch 访问，再停止本项目 trainer。数据快照沿用 SQLite backup、引用录音检查与带心跳目录锁；不停止整台 VM 或其他项目。
- macOS 的源码和导出位置必须在 VM 的可写共享范围。脚本只检查和报错，不自动修改全局共享配置。
- 导出包含启动所需源码、脚本、配置、数据库快照、引用录音，以及 `finch-image.tar`、`finch-image.sha256`、`finch-environment.json`、`portable-manifest.json`。
- 使用本机 Finch save / load。所有资料打包与校验工具容器关闭网络；不调用 push、不上传仓库、不代替用户向其他电脑传输资料。初次构建允许下载基础镜像和依赖。
- 默认导出不包含 API Key；只有显式 `--include-env` 才保存完整 `.env`，终端不打印其内容。
- 首次恢复校验全部文件、数据库引用和镜像，成功后写本机安装标记。重复 setup 仍检查镜像完整性，但允许配置和数据库正常变化；标记不随新导出复制。
- 镜像架构不匹配时拒绝自动恢复。用户显式选择 `setup-finch.sh --rebuild` 后，才在目标电脑为对应架构重新构建并保留资料。
- 导出应用环境与资料，不导出整台 VM、Finch 安装程序、系统登录状态或浏览器权限。

## 验收边界

自动化测试使用临时资料和假 Finch，覆盖生命周期分支、导出失败清理、重复恢复、镜像校验、跨架构、Key 排除和本地运行限制。真实只读验证包含已安装的 Finch 版本、VM 状态、info 与 Compose 配置解析。

2026-12-12 已在 macOS Apple Silicon + Finch v1.19.0 完成真实构建与切换，验证健康检查、loopback 端口、只读配置挂载、数据库完整性及切换前后逐表内容一致。镜像 ID 使用 nerdctl 原生 `.ID` 模板字段，避免旧 `.Id` 兼容回退重复输出前缀。

初次切换不覆盖真实录音、付费 API 和完整 Finch 导出 / 跨机恢复验收。后续进度与当前实际状态见 [PROGRESS.md](../../../docs/PROGRESS.md)，用户操作见 [FINCH.md](../../../docs/FINCH.md)。
