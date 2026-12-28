# ModelAdapter 设计与 ParFlow 接入（阶段二 v0.1）

> 目标：让陆面过程数值模型以**统一适配器接口**接入 harness，做到「先预检 → 再准备源码 → 编译 → 运行 → 归档与回溯」，后续地下水模型（MODFLOW 6 / PFLOTRAN）复用同一接口。

## 1. 统一接口

`src/models/adapter.ts` 定义 `ModelAdapter` 与 `ModelAdapterRegistry`：

```ts
export interface ModelAdapter {
  readonly name: string;
  readonly version: string;
  preflight(): Promise<PreflightReport>;                         // 工具链与环境检查
  prepare(): Promise<PrepareResult>;                             // 源码解包与完整性校验
  compile(opts: { jobs?: number; clean?: boolean }): Promise<BuildRecord>;
  run(opts: { input: string; timeout_ms?: number; label?: string }): Promise<JobRecord>;
  status(): Promise<Record<string, unknown>>;
}
```

新增模型只需实现该接口并 `registry.register(adapter)`，再在 `src/plugins.ts` 的 `model-slot` bundle 中注册工具，核心循环不变。

## 2. 注册的 5 个工具（`full` profile）

| 工具 | 作用 | 关键输出 |
|---|---|---|
| `model_preflight` | 检查 cmake / C 编译器 / MPI / make / docker 与源码就绪情况；Docker 模式下 docker 为必需项 | `ready`、`checks`、`blockers`、`guidance` |
| `model_prepare` | 用零依赖 zip 读取器解压 `corpus/01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip`，校验 `CMakeLists.txt`、`pfsimulator`、`examples` | `source_dir`、文件数、`reused` |
| `model_compile` | 按模板编译并归档命令、日志与可执行文件 | `build_id`、`status`、`executable`、`log_file` |
| `model_run` | 以 `.py`/`.tcl` 驱动脚本（或旧式 `.pf` 前缀）运行 ParFlow，记录新增输出文件 | `job_id`、`status`、`outputs`、`stdout_file`、`stderr_file` |
| `model_status` | 查看源码、最近 10 次构建与作业记录 | `builds`、`jobs`、`env_overrides` |

所有路径经 `resolveSafePath` 限制在工作区根目录内；zip 解压防路径穿越与解压炸弹；编译/运行有超时（默认 10 分钟，上限 1 小时）并响应 `AbortSignal`。

## 3. 产物布局

```
models/parflow/
├── src/parflow-master/          # 官方源码（由 model_prepare 解包）
├── builds/<build-id>/
│   ├── build.log                # 完整编译输出
│   ├── build.json               # 构建记录（命令、耗时、退出码、可执行文件）
│   └── install/                 # 安装目录
└── jobs/<job-id>/
    ├── job.json                 # 作业记录（输入、构建 ID、输出文件清单）
    ├── stdout.log
    └── stderr.log
```

ParFlow 的输出文件默认写在 `.pf` 文件所在目录；`model_run` 会对比运行前后的文件列表，把新增文件记入 `outputs`，实现结果可回溯。

## 4. 环境配置与可复现构建

默认编译命令：

```
cmake -S {source} -B {build} -DCMAKE_INSTALL_PREFIX={install} && cmake --build {build} -j{jobs}
```

可通过环境变量覆盖，把编译/运行指向 Docker 容器或已有编译机：

| 变量 | 作用 | 模板占位符 / 注入的环境变量 |
|---|---|---|
| `PARFLOW_BUILD_COMMAND` | 自定义编译命令（设置后预检不再要求本机 cmake/MPI） | `{source}` `{build}` `{install}` `{jobs}`；另有 `PF_SOURCE_DIR` `PF_BUILD_DIR` `PF_INSTALL_DIR` `PF_JOBS` |
| `PARFLOW_RUN_COMMAND` | 自定义运行命令 | `{executable}` `{prefix}` `{input}` `{workdir}` `{jobdir}`；另有 `PF_EXE` `PF_PREFIX` `PF_INPUT` `PF_WORKDIR` `PF_JOBDIR` |
| `PARFLOW_EXECUTABLE` | 直接指定已编译的 `parflow` 可执行文件 | — |
| `PARFLOW_CMAKE` | 指定 cmake 路径 | — |
| `PARFLOW_DOCKER_WORKSPACE` | 设为 `/workspace` 时启用宿主→容器路径映射，所有路径占位符与 `PF_*` 环境变量改为容器内路径；**必须是容器内 POSIX 路径** | 另增 `{workspace}`（宿主根）、`{script}`、`{install}` 占位符 |
| `PARFLOW_BUILD_TIMEOUT_MS` | 真实编译的墙钟超时，默认 1,800,000（30 分钟），范围 60s–1h | — |
| `RUNTIME_PROFILE=full` | 启用 `model-slot` bundle 与上述 5 个工具 | — |

编译模板占位符：`{source}` `{build}` `{install}` `{jobs}` `{workspace}`；运行模板另增 `{executable}` `{script}` `{input}` `{workdir}` `{jobdir}` `{prefix}`。`{workspace}` 是**不加引号**的宿主路径，模板里写成 `-v "{workspace}:/workspace"`；其余路径占位符自动加引号。

示例（在具备编译工具链的 Linux / Docker 环境中）：

```bash
RUNTIME_PROFILE=full PORT=3000 npm run ui
```

```bash
# 在容器内挂载工作区后，通过自定义命令把编译放进容器执行
export PARFLOW_BUILD_COMMAND='cmake -S {source} -B {build} -DCMAKE_INSTALL_PREFIX={install} && cmake --build {build} -j{jobs}'
export PARFLOW_RUN_COMMAND='{executable} {prefix}'
```

## 5. Docker 通道（推荐）

`docker/Dockerfile` 提供与官方 ParFlow v3.15.0 Dockerfile 同版本依赖的 Linux 工具链镜像；`pf-build.sh` 在容器内用 CMake 编译**挂载的归档源码**（`-DPARFLOW_HAVE_CLM=ON`、MPI、Hypre/Silo/NetCDF/Python），`pf-run.sh` 按扩展名用 `pfpython` / `tclsh` 运行算例。设置 `PARFLOW_DOCKER_WORKSPACE=/workspace` 后，编译与运行命令模板直接写 `docker run`，宿主与容器路径自动对齐，`model_preflight` 会把 docker 列为必需检查项。

完整安装、镜像构建、环境变量模板、五步工具调用与排错见 [`docs/DOCKER.md`](DOCKER.md)。

## 6. 当前宿主机限制（Windows）

本机实测：`cmake` / `gcc` / `mpicc` / `make` / `docker` 均未安装；`wsl.exe` 存在但**被沙箱安全策略列入程序黑名单**，连 `wsl --version` 都会触发拦截并终止宿主进程。因此：

- `model_preflight` 在本机返回 `ready: false` 并给出 Docker / 远程编译机建议，**故意不探测 `wsl.exe`**；
- `model_prepare` 与工具注册、记录归档、路径安全等逻辑可在本机完整验证；
- 真正的 ParFlow 编译与示例算例运行已在 Docker 容器内跑通（ParFlow 3.15.0、`-DPARFLOW_HAVE_CLM=ON`，`example_single.py` 结果 PASSED，28 个输出文件），配置好上表环境变量后无需改代码；完整步骤与实测数据见 `docs/DOCKER.md`。PF-CLM 耦合算例与多进程 MPI 场景仍待扩展。

同时，`run_command` 属于高权限工具，上线前需加入工具审批与危险命令拦截（见 `docs/REQUIREMENTS.md` 第 4 节）。

## 7. 验证

```bash
npm run typecheck
npm test            # 51/51 通过，含 zip 解压、路径安全、预检、编译/运行模板、Docker 路径映射与产物归档
```
