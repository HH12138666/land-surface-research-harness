# HydroClean v1 RAG 接入设计

## 1. 定位

用户提供的 `HydroClean_v1.zip` 是「HydroAgent 清洗语料 v1」：由 4 个原始包 + 1 个校验包经 `clean.py` / `finish.py` 处理得到，PDF 按页提取、LaTeX 保留公式、仓库按扩展名白名单抽取，**已按约 2000 字符切块**，并保留完整溯源字段。原包明确「未做向量化或人工逐条核验」。

本项目把它作为**内容级 RAG 层**接入，与 `corpus/` 的目录级标签库互补，不合并、不改写原语料：

```
corpus/  41 份官方资料 → tagdb.json（受控词表 + 溯源）  → search_library
rag/     68,332 chunks → 内存倒排索引（词法检索）      → rag_search / rag_get_chunk
```

## 2. 语料构成（实测，校验自 `counts.json`）

| split | chunks | 内容 |
|---|---:|---|
| `documents` | 8,114 | PDF 页文本、LaTeX / Markdown / RST 文档块 |
| `code` | 37,258 | Fortran / C / Python / TCL 等源码块 |
| `examples` | 17,042 | 配置、示例、测试、纯文本 |
| `bibliography` | 995 | BibTeX 片段 |
| `auxiliary` | 4,923 | 短片段、数字密集内容、部分测试文档 |

合计 **68,332 chunks / 110.5 MiB**（压缩包 20,659,222 B，SHA-256 `47b868f8…eeaf24`）。另有 `manifest.jsonl`（54 个来源及分组计数）、`duplicates.jsonl`、`review.jsonl`、`review_text.jsonl`、`clean.py`、`finish.py`、`README.md`，当前不参与检索索引。

每条 chunk 的字段（保留为元数据，回答时用于引用）：

`id`（24 位哈希主键）、`text`（正文）、`title`、`section`、`source`（外层包 + `!` 内部路径）、`archive`、`url`、`revision`、`page` / `part`（PDF 页序与页内顺序）、`line_start` / `line_end`（源文件行号）、`format`、`flags`。

## 3. 索引与检索

`src/rag/corpus.ts` 零依赖实现：

1. **加载**：`readline` 流式逐行解析 5 个 `.jsonl`，规范化为 `RagChunk`；`RagStore.ensure()` 单飞惰性构建，服务启动不付代价，首次检索后常驻内存。
2. **分词**：英文/数字 token（含点分键 `solver.maxiter`，并补拆片段）、中文二元切分（CJK bigram）、停用词过滤、长度限幅。
3. **倒排**：`Map<token, chunkIndex[]>`；每 chunk 取长度降序的前 220 个唯一 token（长词更具区分度），控制内存；检索时忽略 `df > 45%` 的语料级噪声词。
4. **打分**：BM25 风味的 `idf = ln(1 + (N-df+0.5)/(df+0.5))` 按命中词累加，再对前 100 个候选做完整短语包含奖励（`+0.6 × Σidf`），按分数与 id 稳定排序。
5. **过滤**：`kind` / `source` / `title` 在打分前生效；`snippet()` 从首个查询词附近取窗口，避免总是返回 chunk 开头。

结果格式带 `kind / title / score / id / source / page 或 lines / url / revision / 文本片段`，Agent 可直接据此给出处；`rag_get_chunk` 按 id（或唯一前缀）读全文。

## 4. 工具与 profile

`src/tools/rag.ts` 注册 3 个工具，由 `rag` bundle 的 `rag-tools` 插件装配：

| 工具 | 作用 | 超时 |
|---|---|---|
| `rag_search` | 关键词/短语检索，支持 `kind` / `source` / `title` / `limit` / `snippet_chars` | 300 s（含首次建索引） |
| `rag_get_chunk` | 按 id 取完整 chunk 与全部溯源字段 | 300 s |
| `rag_status` | 报告 `import.json` 溯源、预期行数与索引状态 | — |

`research` 与 `full` profile 均包含 `rag` bundle；`core` 不含。语料缺失时工具返回明确错误并提示 `npm run rag:import -- <zip>`，不会让核心循环崩溃（错误作为数据回灌给模型）。

工具数：`core` 6 / `research` 12 / `full` 17。

## 5. 更新通道

```bash
npm run rag:import -- <新压缩包路径> [--force]   # 解压 → 行数核对 → 原子替换 → 写 import.json
```

导入通过后才替换旧语料；因索引在内存并可用 `rag_status` 查看状态，替换后**需重启服务**（或后续加显式重建工具）才能让索引刷新。`rag/import.json` 入库可追溯压缩包 SHA-256，`rag/HydroClean/` 不入库（体积与版权考虑）。

## 6. 已知限制（沿用原包声明，回答前务必注意）

- **词法检索，非语义向量**：同义改写、跨语言概念关联不保证召回；后续可加 embedding 重排或混合检索。
- **PDF 未 OCR**：图表、数学符号、连字符、跨栏阅读顺序可能有误；文档图表、公式、参数单位**必须核对原件**（`source` / `page` / `url` 可回查）。
- `review.jsonl` / `review_text.jsonl` 是页级复核清单，未做人工逐条核验；`duplicates.jsonl` 指向初次解析 ID，PDF 重分段后 ID 会变。
- 索引仅覆盖 5 类主内容 chunk，不含 `manifest` / `duplicates` / `review`；来源级信息可用 `manifest.jsonl` 或 `search_library` 补充。
- HGS 等版权受限手册仅限个人研究、不得再分发；对外提供服务时替换成官方链接或取得授权。

## 7. 实测记录

| 项 | 结果 |
|---|---|
| 导入 | 13 文件 / 110.5 MiB，5 类行数与 `counts.json` 完全一致，SHA-256 已写入 `rag/import.json` |
| 索引 | 首次构建 **3.0 s**：68,332 chunks、527,439 tokens、4,006,455 postings、54 个来源 |
| 检索 | 「地下水的变化」命中 CoLM `基于物理过程的侧向流模拟.tex` lines 318-367；`Solver.MaxIter` 命中 ParFlow v3.15.0 的 `test/tcl/*.tcl`；`ParFlow CLM` 命中用户手册 page 31/41/14；`ERA5-Land` 命中 OpenBench 与 Coupling 论文。均回填 `page`/`lines`/`url`/`revision` |
