# 用 Docker 打通 ParFlow / PF-CLM 编译与算例运行

> 结论：**可以，而且这是推荐方案**。适配器已经预留了自定义命令模板，Docker 只作为「Linux 编译机 + 运行环境」，核心循环、标签库、会话日志都不用改。
> 镜像是**工具链镜像**，不预编译 ParFlow；编译对象始终是语料库里带 SHA-256 的归档源码，保证与 `corpus/manifest.json` 的版本一致。

## 1. 前置条件

| 项 | 要求 |
|---|---|
| Docker | Windows 上安装 **Docker Desktop**（WSL2 后端），启动后 `docker version` 可用 |
| 文件共享 | Docker Desktop 需允许挂载项目所在盘（默认 C 盘已共享） |
| 镜像 | 本地构建一次 `lsp-harness/parflow-toolchain:3.15` |
| 语料 | `corpus/01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip` 已存在（`fetch_sources.py` 下载） |

> 当前宿主机实测：`docker` / `cmake` / `gcc` / `mpicc` / `make` 均未安装，`wsl.exe` 被沙箱策略拦截；因此**镜像构建与真实算例运行需要你在桌面安装并启动 Docker Desktop 后触发**。本仓库侧的代码、脚本、文档与测试已备好，未验证的部分不会被当作已完成。

## 2. 构建工具链镜像

```bash
docker build -f docker/Dockerfile -t lsp-harness/parflow-toolchain:3.15 docker
```

镜像内容：Ubuntu 22.04 + CMake/gfortran/OpenMPI/Tcl + NetCDF-C 4.9.0 / NetCDF-Fortran 4.5.4 / Silo 4.12.0 / Hypre 2.33.0，版本与官方 ParFlow v3.15.0 Dockerfile 一致；`pf-build.sh` / `pf-run.sh` 放在 `/opt/bin/`。首次构建需要下载依赖源码并编译，耗时较长。

## 3. 配置命令模板

Windows `cmd`（与适配器实际使用的 shell 一致）：

```bat
set RUNTIME_PROFILE=full
set PARFLOW_DOCKER_WORKSPACE=/workspace
set PARFLOW_BUILD_COMMAND=docker run --rm -v "{workspace}:/workspace" --entrypoint /opt/bin/pf-build.sh lsp-harness/parflow-toolchain:3.15 {source} {build} {install} {jobs}
set PARFLOW_RUN_COMMAND=docker run --rm -v "{workspace}:/workspace" -w {workdir} --entrypoint /opt/bin/pf-run.sh lsp-harness/parflow-toolchain:3.15 {executable} {script} {install}
set PORT=3000
npm run ui
```

PowerShell 等价写法：`$env:PARFLOW_BUILD_COMMAND = 'docker run ...'`（单引号包裹整串，花括号原样保留）。

**Git Bash / MSYS2 注意**：它会自动把以 `/` 开头的环境变量值转成 Windows 路径，`export PARFLOW_DOCKER_WORKSPACE=/workspace` 实际传给服务的是 `D:/.../PortableGit/workspace`，容器内路径会全部失效。用 Git Bash 启动时必须加：

```bash
export MSYS2_ENV_CONV_EXCL=PARFLOW_DOCKER_WORKSPACE
```

或直接用上面的 `cmd` / PowerShell 写法。适配器会校验该值必须是容器内 POSIX 路径，配置错误时 `model_preflight` 直接给出 blocker，不会静默执行错路径。

| 占位符 | 含义 | Docker 模式下 |
|---|---|---|
| `{workspace}` | 宿主工作区根（不加引号，模板自行加引号） | `C:/.../agent-harness` |
| `{source}` `{build}` `{install}` | 源码 / 构建 / 安装目录 | 容器内 `/workspace/models/parflow/...` |
| `{jobs}` | 并行编译数 | — |
| `{executable}` | 编译记录的 parflow 可执行文件 | 容器内路径 |
| `{script}` `{workdir}` `{jobdir}` | 输入脚本 / 工作目录 / 作业目录 | 容器内路径 |
| `{prefix}` `{input}` | 旧式 `.pf` 前缀 / 工作区相对输入路径 | 保持宿主语义 |

`PARFLOW_DOCKER_WORKSPACE=/workspace` 会把所有路径占位符与 `PF_*` 环境变量映射到容器内；不设它时行为与原先完全一致。`model_preflight` 在检测到 `PARFLOW_DOCKER_WORKSPACE` 或模板含 `docker` 时，把 docker 列为必需项并给出镜像构建提示。

## 4. 走一遍工具链

在 Web UI（`profile=full`）或 CLI 依次让 Agent 调用：

1. `model_preflight` → `ready: true`，`docker` 检查通过；
2. `model_prepare` → 解压归档到 `models/parflow/src/parflow-master`；
3. `model_compile` → 容器内 CMake 构建（`-DPARFLOW_HAVE_CLM=ON -DPARFLOW_AMPS_LAYER=mpi1 ...`）+ `cmake --install`，归档 `builds/<id>/{build.log,build.json,install/}`；
4. `model_run` → 以官方最小算例 `models/parflow/src/parflow-master/examples/example_single.py` 作为 `input`，`pf-run.sh` 用 `pfpython` 执行（ParFlow 3.15 用 `.py`/`.tcl` 驱动脚本，不是老式 `.pf` 前缀）；
5. `model_status` → 查看构建与作业记录；输出文件由 `model_run` 对比运行前后目录自动记入 `job.json` 的 `outputs`。

也可在 CLI 直接触发：`node src/cli.ts --profile full -p "依次调用 model_preflight、model_prepare、model_compile、model_run（input 为 models/parflow/src/parflow-master/examples/example_single.py）、model_status"`。

## 5. 实测结果（本机 Windows + Docker Desktop 4.103.0）

| 步骤 | 结果 |
|---|---|
| 镜像构建 | `lsp-harness/parflow-toolchain:3.15`，1.25 GB，约 7 分钟（依赖层缓存后重建只需秒级） |
| `model_preflight` | `ready: true`，docker 为必需检查且通过，源码已准备 |
| `model_compile` | `status: ok`，约 25 分 51 秒（含 `cmake --install` 的 pip 阶段），可执行文件 `models/parflow/builds/<id>/install/bin/parflow` |
| `model_run` | `status: ok`，6.8 秒，`example_single.py` 输出 `ParFlow ran successfully / example_single : PASSED`，生成 `examples/test_output/` 下 28 个文件 |
| `model_status` | 可读到成功 build/job 记录与 `PARFLOW_DOCKER_WORKSPACE=/workspace` |

> 编译耗时主要在 `cmake --install` 的 Python 依赖安装（走 pypi 镜像）；ParFlow 本体编译约 9 分钟。`models/` 被 `.gitignore` 忽略，产物只保留本机。

## 6. 已知限制与排错

- **PATH 必须包含 Docker bin**：Docker Desktop 装在用户目录时，CLI 在 `C:\Users\<user>\AppData\Local\Programs\DockerDesktop\resources\bin`。启动 UI 服务与执行 `docker build` 的 shell 都要把该目录加入 PATH，否则会出现两种症状：构建报 `docker-credential-desktop: executable file not found in %PATH%`，以及 `model_preflight` 找不到 docker（适配器用 `docker --version` 探测）。安装后已打开的终端/服务需重启才会刷新 PATH。
- **apt 偶发 502 / 网络慢**：官方 `archive.ubuntu.com` 偶尔单个 `.deb` 返回 502，导致整层失败。Dockerfile 已带 `-o Acquire::Retries=5`。**不要改成国内镜像源**：构建容器不继承宿主的 `HTTP_PROXY`（127.0.0.1 在容器内指向容器自身），实测国内源从容器内只有约 41 kB/s 并连接失败，比官方源慢得多。宿主的 VPN / 本地代理会明显影响镜像构建期的出网质量（实测关闭后 apt 从约 493 kB/s 升到约 1717 kB/s，registry 的 EOF 也消失）；镜像一旦构建完成，编译和算例都只用本地归档源码与镜像内依赖，**不再需要外网**。
- **挂载失败**：Windows 下 `-v` 需要 Docker Desktop 共享该盘；若 `C:/...` 形式不被接受，把模板里的 `{workspace}` 换成宿主绝对路径（如 `C:\Users\...\agent-harness`），`PARFLOW_DOCKER_WORKSPACE` 仍为 `/workspace`。
- **首次编译耗时**：Hypre/NetCDF 等依赖在镜像构建期编译；ParFlow 本体在 `model_compile` 时编译（本机实测约 9–10 分钟）。超时由 `PARFLOW_BUILD_TIMEOUT_MS` 控制，默认 30 分钟（原 10 分钟会在 `cmake --install` 的 pip 阶段被截断）。
- **pip 源**：`cmake --install` 会创建 `py-env` 并用 pip 安装 ParFlow Python 包（numpy 等）。容器默认网络直连 `pypi.org` 超时，`pf-build.sh` 已把 `PIP_INDEX_URL` 指向阿里云 pypi 镜像（容器内实测约 0.12s 可达）；如需换源可改脚本或预设同名环境变量。
- **MPI 以 root 运行**：镜像已设 `PARFLOW_MPIEXEC_EXTRA_FLAGS` 与 `HWLOC_HIDE_ERRORS`，与官方 Dockerfile 一致。
- **并行算例**：当前 `pf-run.sh` 单进程启动 ParFlow；多进程 MPI 场景（`mpiexec -n`）可在后续版本扩展模板，不影响适配器接口。
- **产物不入库**：`models/` 被 `.gitignore` 忽略，构建与作业产物只保留在本机，不推送 GitHub。
- 上线前仍需 `docs/REQUIREMENTS.md` 第 4 节的认证、审批与危险命令拦截；`run_command` 与 Docker 模板同属高权限能力。
