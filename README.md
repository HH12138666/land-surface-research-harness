# Land Surface Research Harness

面向**陆面过程（Land Surface Process, LSP）**的研究助手 / 研究 Harness，以 **ParFlow + PF-CLM** 为首个模型主线，**地下水模块（MODFLOW 6 / PFLOTRAN / HGS / OGS）作为后续可插拔扩展**。

架构参照 DeepSeek Harness（`dsh`）的开源范式，但保持自研的零运行时依赖 TypeScript 底座，适合从零学习与增量演进：

- **一切皆插件**：工具、知识库、未来模型适配器都是 `HarnessPlugin`，由 `profile → bundle → plugin` 组合装配
- **append-only session log**：`模型可见 ⟺ 已入日志`，历史消息与执行轨迹都从同一条事件流投影，可回放
- **扩展点走事件钩子**：`tool:before / tool:after / turn:before / turn:after`，核心循环保持稳定
- **业务能力不侵入核心**：标签库、资料更新通道、数值模型编译运行均作为插件/工具接入

详细范围与验收口径见 [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md)，标签体系见 [`docs/TAGDB.md`](docs/TAGDB.md)，RAG 语料接入见 [`docs/RAG.md`](docs/RAG.md)，数值模型适配器见 [`docs/MODEL_ADAPTER.md`](docs/MODEL_ADAPTER.md)，用 Docker 编译运行 ParFlow 的完整步骤见 [`docs/DOCKER.md`](docs/DOCKER.md)。

## 当前进度

- ✅ 通用 Agent 循环（OpenAI 兼容协议、流式 SSE、工具调用与错误回灌、上下文原子裁剪）
- ✅ Web UI + CLI 双入口，会话管理、流式输出、工具卡片、**执行轨迹视图**
- ✅ 插件化 profile 与 append-only session log
- ✅ 41 份官方资料的陆面过程标签库（7+2 维受控词表、溯源元数据、更新脚本与 3 个检索工具）
- ✅ HydroClean v1 RAG 语料（68,332 chunks / 110.5 MiB）：导入校验通道、内存倒排索引与 3 个带出处的检索工具
- ✅ 阶段二底座：`ModelAdapter` 统一接口 + ParFlow 适配器（预检、源码准备、编译、运行、作业归档 5 个工具）
- ✅ Docker 工具链镜像与命令模板通道（宿主→容器路径映射、`.py`/`.tcl` 驱动脚本运行入口）
- ✅ 实测跑通：容器内编译 ParFlow 3.15.0（`-DPARFLOW_HAVE_CLM=ON`）并运行 `example_single.py`（PASSED），构建/作业记录与输出已归档
- 🔜 PF-CLM 耦合算例、地下水 `ModelAdapter`、PostgreSQL 持久化与认证

## 快速开始

需要 Node.js 22+（原生 TypeScript 类型擦除，无需编译步骤）。

```bash
npm install
npm run ui                      # Web UI: http://127.0.0.1:3000（默认 research profile）
RUNTIME_PROFILE=full npm run ui # 启用 ParFlow ModelAdapter 的 5 个工具
npm start -- --api-key "sk-..." --model deepseek-chat   # 终端 CLI
```

Web UI 右上角「设置」可填写模型、Base URL、API Key、工作区根目录、最大轮次与上下文预算。也支持环境变量 `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL`；任何 OpenAI 兼容服务（DeepSeek、Ollama、vLLM、OpenRouter 等）均可接入。

```bash
npm run typecheck               # 类型检查
npm test                        # 单元测试（不消耗真实 API）
```

## 语料与标签库

`corpus/` 放 41 份官方资料（约 335 MB，含 ParFlow/PF-CLM 手册与源码、ERA5-Land 说明、代理模型论文、地下水模型手册）；仓库只入库元数据与重建脚本，大体积与版权受限文件不入库。

```bash
python corpus/scripts/fetch_sources.py   # 增量下载/校验，重建 corpus/manifest.json
npm run tagdb:build                       # 按陆面过程受控词表重建 corpus/tagdb.json
```

工具每次调用实时读取 `tagdb.json`，重建后无需重启服务。完整清单与逐项对照见 [`corpus/README.md`](corpus/README.md)。

## RAG 语料

`rag/` 放已清洗分块的 HydroClean v1 语料（PDF 页文本、源码、示例、BibTeX 等 5 类共 68,332 个 chunk），由独立 `rag` bundle 提供 `rag_search` / `rag_get_chunk` / `rag_status`，回答可引用 `source` / `page` / `line_start` / `url` / `revision`。

```bash
npm run rag:import -- "C:/Users/Administrator/Downloads/HydroClean_v1.zip"   # 或新版压缩包，覆盖加 --force
```

导入时核对压缩包 SHA-256 与各类真实行数，语料本身不入库，仅 `rag/import.json` 溯源入库；索引在首次检索时惰性构建。设计与限制见 [`docs/RAG.md`](docs/RAG.md)、[`rag/README.md`](rag/README.md)。

⚠️ HydroGeoSphere 三本手册为 Aquanty Inc. 版权所有，仅限个人研究、不得再分发；对外提供服务时须替换为官方链接或取得授权。

## 目录速查

| 路径 | 职责 |
|---|---|
| `src/types.ts` | 消息、工具、插件、事件的类型契约 |
| `src/plugins.ts` | `HarnessPlugin`、`HookBus`、profile/bundle 组合与 `createRuntime` |
| `src/session-log.ts` | append-only `SessionLog`、消息投影 `deriveMessages()`、轨迹投影 `deriveTrace()` |
| `src/agent.ts` | 主循环、`maxTurns` 护栏、模型身份锁定；支持 `runWithSession` |
| `src/context.ts` | token 估算、超长输出截断、原子轮次裁剪（防孤儿 `tool_call_id`） |
| `src/provider.ts` | OpenAI 兼容 Chat Completions 客户端与 SSE 分片拼装 |
| `src/tools.ts` | `ToolRegistry`：schema 生成、参数校验、超时与错误回灌 |
| `src/tools/builtins.ts` | 6 个基础工具（文件读写/编辑、列目录、搜索、命令执行）+ 路径沙箱 |
| `src/tools/knowledge.ts` | 3 个标签库工具（`search_library` / `get_source_detail` / `list_vocabulary`） |
| `src/knowledge/tagdb.ts` | 陆面过程受控词表、规则打标、组合筛选 |
| `src/knowledge/build_cli.ts` | `npm run tagdb:build` 构建器 |
| `src/rag/corpus.ts` | HydroClean chunk 加载、分词、倒排索引、BM25 风格检索与惰性 `RagStore` |
| `src/rag/import_cli.ts` | `npm run rag:import` 导入器（ZIP 解压、行数校验、溯源记录） |
| `src/tools/rag.ts` | 3 个 RAG 工具（`rag_search` / `rag_get_chunk` / `rag_status`） |
| `src/models/adapter.ts` | `ModelAdapter` 接口/注册表 + ParFlow 预检、编译、运行与归档实现 |
| `src/models/zip.ts` | 零依赖 ZIP 读取器（防路径穿越与解压炸弹），用于官方源码包解包 |
| `src/cli.ts` / `src/server.ts` | 两种入口，共用同一套插件运行时与 Agent |
| `public/index.html` | 零依赖单页 UI（会话、流式消息、工具卡片、设置、执行轨迹） |
| `corpus/` | 官方资料、清单、标签库与更新脚本 |
| `rag/` | HydroClean 分块语料（本地）、导入溯源与目录说明 |
| `docker/` | ParFlow 工具链镜像与 `pf-build.sh` / `pf-run.sh` 容器内入口 |
| `docs/` | 需求确认文档、标签库设计、RAG 接入、模型适配器与 Docker 方案 |
| `test/` | `node:test` 单元测试 |

## Profile

| Profile | 组合 | 用途 |
|---|---|---|
| `core` | `base` | 6 个基础文件/命令工具，最小可运行闭环 |
| `research` | `base` + `knowledge` + `rag` | **默认**，12 个工具：陆面过程标签库 + HydroClean chunk 级 RAG |
| `full` | `base` + `knowledge` + `rag` + `model-slot` | 17 个工具：再加 ParFlow 预检/源码准备/编译/运行/状态 |

通过 `createRuntime("core")` 或 `RUNTIME_PROFILE=core npm run ui` 切换。阶段二适配器配置见 [`docs/MODEL_ADAPTER.md`](docs/MODEL_ADAPTER.md)。
