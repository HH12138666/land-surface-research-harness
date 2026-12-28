# 标签库设计（陆面过程 v0.2 / schema_version 2）

## 定位

以**陆面过程（Land Surface Process, LSP）**为主线：ParFlow / PF-CLM、土壤水、蒸散发、径流、能量平衡、ERA5-Land 驱动与代理模型。
**地下水模型（MODFLOW 6 / PFLOTRAN / HydroGeoSphere / OpenGeoSys）归入 `groundwater_extension` 模块**，作为后续可插拔扩展层，不与核心域混在一起。

## 数据链路

```text
官方来源 URL 清单 (corpus/scripts/fetch_sources.py)
   ↓ 下载/校验 → corpus/manifest.json（URL、版本、SHA-256、许可）
   ↓ npm run tagdb:build → corpus/tagdb.json（受控词表自动打标，schema v2）
   ↓ search_library / get_source_detail / list_vocabulary 三个插件工具
   ↓ Agent 核心循环（append-only session log）→ Web UI / CLI 带溯源回答与轨迹回放
```

原始文件存 `corpus/`，元数据存 JSON（上线时按需求文档迁移到 PostgreSQL + 对象存储，字段结构可沿用）。

## 标签维度（9 维受控词表）

| 维度 | 取值来源 | 说明 |
|---|---|---|
| `category` | 清单分组映射 | 陆面过程核心（10）/ 地下水扩展模块（20）/ 代理模型与机器学习（9）/ 个人科研资料（2） |
| `module` | 主模型归属 | `core_lsp`（21）/ `groundwater_extension`（20）/ `personal`（预留给人工标注的纯个人笔记） |
| `process` | 规则匹配（可多值） | 默认含 `陆面过程`，另可打地表能量平衡、土壤水运动、蒸散发、径流与产流、积雪与冻土、植被-大气相互作用、地表-地下水耦合、溶质运移、气象驱动、数值方法、水循环 |
| `model` | 规则匹配 | ParFlow / PF-CLM / CLM / ERA5-Land / MODFLOW 6 / PFLOTRAN / HydroGeoSphere / OpenGeoSys |
| `doctype` | 规则匹配（可多值） | user_manual、theory_manual、reference、verification、input_keys、python_api、installation、release_notes、examples、benchmark、source_code、paper、lecture_notes、dataset_doc、html_portal、general |
| `topic` | 规则匹配（可多值） | 陆面过程、地表能量平衡、地下水、水文、土壤水、地表-地下水耦合、蒸散发、积雪、植被、土壤水力参数化、溶质运移、数值方法、方程与理论、代理模型、神经算子、PINN、UQ、零样本泛化、气象驱动 |
| `variable` | 规则匹配（可多值，保守） | 降水、蒸散发、径流、土壤含水率、压力水头、渗透系数、温度、地表温度、土壤温度、净辐射、感热通量、潜热通量、叶面积指数、积雪水当量、地表反照率、地下水位 |
| `license` | 来源备注 | GNU FDL / LGPL / USGS 公共领域 / CC BY / arXiv / Aquanty 版权等 |
| `license_class` | 许可映射 | `open`（29）、`review`（9，需核对许可）、`restricted`（3，HGS 仅个人研究） |

> `module` 按主模型单值归属，因此 `core_lsp + groundwater_extension = 41`；`process` 和 `variable` 仅从文件名、标题与备注中的明确关键词提取，不做正文语义抽取，未命中的留给人工标注/审核。

## 查询示例（工具参数）

```json
{"module": "core_lsp", "doctype": "input_keys"}
{"module": "groundwater_extension", "model": "MODFLOW 6", "doctype": "theory_manual"}
{"process": "地表-地下水耦合", "license_class": "open"}
{"q": "ERA5-Land"}
```

## 更新通道（两步）

```bash
cd agent-harness/corpus && python scripts/fetch_sources.py   # 校验/增量下载并重建 manifest.json
cd .. && npm run tagdb:build                                  # 重建 tagdb.json（schema v2）
```

工具每次调用都会重新读取 `tagdb.json`，所以重建后**无需重启服务**即可生效；新增个人资料后，在 `manifest.json` 追加条目并重跑 `npm run tagdb:build` 即可入库。

## 当前边界

- 自动打标基于路径与来源备注的规则，不做 PDF 正文语义抽取；正文检索需后续加解析与向量索引。
- `region`、`time_range` 与人工 `module=personal` 标注预留给审核流程，正式上线时配合「入库审核 + 版本历史」实现。
- `restricted` 资料不得在对外服务中提供下载或再分发。
