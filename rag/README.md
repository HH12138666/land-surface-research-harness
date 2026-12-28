# RAG 语料目录

本目录放**内容级检索语料**（已清洗、已分块的 chunk 集合），与 `corpus/` 的**目录级标签库**并列：

| | `corpus/` | `rag/` |
|---|---|---|
| 粒度 | 一份资料一条记录（41 条） | 约 2000 字符一个 chunk（68,332 条） |
| 检索 | 受控词表 + 溯源元数据 | 全文倒排 / BM25 风格打分 + 出处 |
| 工具 | `search_library` / `get_source_detail` / `list_vocabulary` | `rag_search` / `rag_get_chunk` / `rag_status` |

## 导入

资料包 `HydroClean_v1.zip`（用户提供，约 20 MB / 解压 110.5 MiB）不入库，本地执行：

```bash
npm run rag:import -- "C:/Users/Administrator/Downloads/HydroClean_v1.zip"
# 覆盖已有语料：追加 --force
```

导入器复用 `src/models/zip.ts` 的零依赖 ZIP 读取器（防路径穿越 / 解压炸弹），把 `HydroClean/` 解到本目录，并：

- 逐文件核对真实行数与 `counts.json`，不一致即中止、不覆盖旧语料；
- 写 `rag/import.json` 记录压缩包 SHA-256、字节数、导入时间与各类 chunk 数；
- `rag/HydroClean/` 与 `.staging-*` 被 `.gitignore` 忽略，仓库只留溯源与说明。

索引**不落盘**：首次调用 `rag_search` / `rag_get_chunk` 时惰性构建（单飞，构建一次常驻内存），`rag_status` 可查看是否已构建。

字段、评分与已知限制见 [`docs/RAG.md`](../docs/RAG.md)。
