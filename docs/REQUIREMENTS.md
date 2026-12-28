# 陆面过程 Research Harness 需求确认文档 v1.0

> 定位收窄：从「地球系统」聚焦到 **陆面过程（Land Surface Process, LSP）**，地下水作为**后续可插拔扩展模块**。
> 架构参照 DeepSeek Harness（`dsh`）的开源范式：**一切皆插件**、**append-only session log**、**profile 组合**、**可回放执行轨迹**；底座沿用本项目自研的零依赖 TypeScript 运行时，不引入 Cordis/pnpm monorepo。

## 1. 范围与边界

| 层级 | 内容 | 状态 |
|---|---|---|
| **核心域：陆面过程** | 地表能量/水分通量、土壤水运动、蒸散发、产流与径流、积雪/冻土、植被-大气相互作用；驱动数据（ERA5-Land 等）；代表模型 **ParFlow / PF-CLM** | 本阶段主线 |
| **扩展域：地下水模块** | 饱和带地下水、溶质运移；MODFLOW 6 / PFLOTRAN / HydroGeoSphere / OpenGeoSys 资料已备，作为可插拔 `module` 挂接 | 后续阶段 |
| **方法层** | 代理模型与机器学习（FSTR、PredRNN、PredFormer、FNO、DeepONet、PINN、UQ / 零样本泛化） | 支撑陆面过程 |

- **本期不做**：通用地球系统全覆盖、直连生产超算、未经审核的自动发布、版权受限资料再分发。

## 2. 两阶段目标

- **阶段一 · Research Assistant**：陆面过程标签库 → 官方资料采集整理与更新通道 → 带溯源的检索、问答与标注辅助。
- **阶段二 · Research Harness**：编译并运行数值模型，**先打通 ParFlow + PF-CLM**，再做地下水模块（MODFLOW 6 等）的 `ModelAdapter` 接入；支持情景配置、作业跟踪、结果归档与标签回写。

## 3. 功能需求

### 3.1 插件化运行时（吸收 DSH 范式）
- `Plugin` 为唯一扩展单元：工具、知识库、未来模型适配器均以插件注册；`profile → bundle → plugin` 组合成一次运行（内置 `core` / `research` / `full`）。
- 扩展点以事件钩子（`tool:before` / `tool:after` / `turn:before` / `turn:after`）暴露，新增行为不改核心循环。
- **不变量**：模型可见 ⟺ 已入 append-only `SessionLog`；`deriveMessages()` 投影模型历史，`deriveTrace()` 投影执行轨迹，UI 与回放共用同一条日志流。

### 3.2 陆面过程标签数据库
- 维度：`category`（核心/扩展/方法/个人）、`module`（`core_lsp` / `groundwater_extension` / `personal`）、`process`（陆面过程类型）、`model`、`doctype`、`topic`、`variable`、`license`、`license_class`。
- 受控词表 + 规则自动打标；支持组合筛选、关键词检索、词表查询；`region` / `time_range` 预留审核流程。
- 正式上线迁移至 PostgreSQL（JSONB + 全文检索）+ 对象存储，字段结构可沿用。

### 3.3 官方资料采集与更新通道
- 来源：ParFlow 官方文档与 GitHub、PF-CLM、ERA5-Land/ECMWF、USGS、PFLOTRAN、OGS、arXiv/OSTI 及代理模型论文。
- 入库：可审核的半自动流程——采集元数据 → 规则或人工确认 → 入库打标；原始文件存文件/对象存储，DB 存元数据与指针。
- 更新：登记 URL、版本、SHA-256、许可与获取时间；支持增量校验、变更记录、历史版本保留。
- 溯源：每条记录可回溯官方链接、版本与许可；`restricted` 资料不得对外提供下载或再分发（HGS 手册仅限个人研究）。

### 3.4 Research Assistant 能力（阶段一）
- 基于标签库的检索、摘要、对比与问答，回答附带官方来源；以工具形式接入（`search_library` / `get_source_detail` / `list_vocabulary`），不硬编码进对话逻辑。
- **内容级 RAG**：用户提供 HydroClean v1 清洗语料（68,332 chunks / 110.5 MiB），经 `npm run rag:import` 校验导入，由 `rag` bundle 提供 `rag_search` / `rag_get_chunk` / `rag_status`；回答须引用 chunk 的 `source` / `page` / `line_start` / `url`。当前为词法检索（BM25 风格倒排），未做向量化，详见 `docs/RAG.md`。
- Web UI 提供执行轨迹视图（轮次、工具、参数、耗时、状态、事件流），可定位每次回答的证据链。

### 3.5 Research Harness 能力（阶段二，ParFlow + PF-CLM 先行）
> 进展：`ModelAdapter` 接口与 ParFlow 适配器 v0.1 已实现（预检/源码准备/编译/运行/归档 5 个工具，详见 `docs/MODEL_ADAPTER.md`）；Docker 通道（见 `docs/DOCKER.md`）已实测跑通真实编译 + 基础示例算例，编译含 `-DPARFLOW_HAVE_CLM=ON`。PF-CLM 耦合算例与并行 MPI 作业仍待扩展。
- **编译管理**：从源码构建 ParFlow（含 MPI 等依赖），固定版本、记录构建日志，提供可复现环境（Docker / Singularity 或指定编译机）。
- **运行管理**：PF-CLM 输入配置文件与驱动变量映射、情景参数、作业提交、状态跟踪、超时与资源上限、日志与输出归档。
- **地下水扩展**：`ModelAdapter` 统一接口，后续接入 MODFLOW 6 / PFLOTRAN 等，与标签库联动打标回溯。
- **与陆面过程标签库联动**：输入输出数据、通量/状态变量与情景打标，结果可回溯输入版本与模型版本。

## 4. 非功能需求（正式上线）

- **部署**：单机自托管 Docker Compose 起步（Web UI + API + DB + 任务执行器/工作目录），预留云部署与多用户扩展；对外暴露前必须加认证。
- **认证与权限**：用户登录、角色（管理员/研究员/只读）、工具执行审批、危险命令拦截。
- **数据与审计**：会话日志（append-only）与作业持久化、操作审计、定期备份；API Key 仅存服务端密钥管理或环境变量，不落明文文件。
- **可靠性与可观测性**：任务失败重试与超时、来源更新失败告警、编译与计算环境可复现、token/费用计量与运行日志。

## 5. 待确认决策（已默认推荐项，可逐项改）

1. **部署形态**：默认本地单机自托管；是否需多用户登录与内网/云主机部署？
2. **数据库**：默认 PostgreSQL + 文件/对象存储，是否接受？
3. **标签标准**：默认自有受控词表（陆面过程导向），是否需映射 CF Conventions / GB/T？
4. **更新机制**：默认手动触发 + 版本保留，是否需定时轮询与自动审核？
5. **ParFlow 底座**：默认 Docker/Singularity 本地编译运行，还是连接已有编译机/超算？MPI 与资源上限？
6. **地下水模块启动时点**：ParFlow/PF-CLM 跑通后接入，还是提前并行？

## 6. 最小可上线验收口径

- 可登录；能按陆面过程标签（`module=core_lsp`、`process`、`variable`）检索资料并看到完整溯源；
- 能触发一次来源更新并查看版本/变更记录；
- 会话执行轨迹可从 append-only 日志完整回放；
- 能完成一次 ParFlow + PF-CLM 编译 + 示例算例运行并归档结果；
- 审计日志可查，服务重启数据不丢失。
