# 标签库设计（阶段一 v0.1）

## 数据链路

```text
官方来源 URL 清单 (corpus/scripts/fetch_sources.py)
   ↓ 下载/校验 → corpus/manifest.json（URL、版本、SHA-256、许可）
   ↓ npm run tagdb:build → corpus/tagdb.json（受控词表自动打标）
   ↓ search_library / get_source_detail / list_vocabulary 三个工具
   ↓ Agent 核心循环 → Web UI / CLI 带溯源回答
```

原始文件存 `corpus/`，元数据存 JSON（上线时按需求文档迁移到 PostgreSQL + 对象存储，字段结构可沿用）。

## 标签维度（受控词表）

| 维度 | 取值来源 | 说明 |
|---|---|---|
| `category` | 清单分组 | 5 类，与 `corpus/` 目录对应 |
| `model` | 规则匹配 | ParFlow / PF-CLM / MODFLOW 6 / PFLOTRAN / HydroGeoSphere / OpenGeoSys / ERA5-Land |
| `doctype` | 规则匹配（可多值） | user_manual、theory_manual、reference、verification、input_keys、python_api、installation、release_notes、examples、benchmark、source_code、paper、lecture_notes、dataset_doc、html_portal、general |
| `topic` | 规则匹配（可多值） | 地下水、水文、土壤水、地表-地下水耦合、溶质运移、数值方法、代理模型、神经算子、PINN、UQ、零样本泛化、气象驱动等 14 项 |
| `variable` | 规则匹配（可多值） | 降水、蒸散发、径流、地下水位、土壤含水率、压力水头、渗透系数、温度；当前仅从明确提到变量的描述中自动提取，其余待人工标注 |
| `license` | 来源备注 | GNU FDL / LGPL / USGS 公共领域 / CC BY / arXiv / Aquanty 版权等 |
| `license_class` | 许可映射 | `open`（29）、`review`（9，需核对许可）、`restricted`（3，HGS 仅个人研究） |

## 更新通道（两步）

```bash
cd agent-harness/corpus && python scripts/fetch_sources.py   # 校验/增量下载并重建 manifest.json
cd .. && npm run tagdb:build                                  # 重建 tagdb.json
```

工具每次调用都会重新读取 `tagdb.json`，所以重建后**无需重启服务**即可生效；新增个人资料后，在 `manifest.json` 追加条目并重跑 `npm run tagdb:build` 即可入库。

## 当前边界

- 自动打标基于路径与来源备注的规则，不做正文语义抽取；PDF 正文检索需要后续加解析与向量索引。
- `variable`、`region`、`time_range` 三个维度预留给人工标注/审核，正式上线时配合「入库审核 + 版本历史」实现。
- `restricted` 资料不得在对外服务中提供下载或再分发。
