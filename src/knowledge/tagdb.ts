import fs from "node:fs/promises";
import path from "node:path";

/** Controlled vocabulary for the land-surface process corpus (groundwater = pluggable extension). */
export const VOCABULARY = {
  category: [
    "陆面过程核心",
    "地下水扩展模块",
    "代理模型与机器学习",
    "个人科研资料",
  ],
  module: [
    "core_lsp",
    "groundwater_extension",
    "personal",
  ],
  process: [
    "陆面过程",
    "地表能量平衡",
    "水循环",
    "土壤水运动",
    "蒸散发",
    "径流与产流",
    "积雪与冻土",
    "植被-大气相互作用",
    "地表-地下水耦合",
    "溶质运移",
    "气象驱动",
    "数值方法",
  ],
  model: [
    "ParFlow",
    "PF-CLM",
    "CLM",
    "ERA5-Land",
    "MODFLOW 6",
    "PFLOTRAN",
    "HydroGeoSphere",
    "OpenGeoSys",
  ],
  doctype: [
    "user_manual",
    "theory_manual",
    "reference",
    "verification",
    "input_keys",
    "python_api",
    "installation",
    "release_notes",
    "examples",
    "benchmark",
    "source_code",
    "paper",
    "lecture_notes",
    "dataset_doc",
    "html_portal",
    "general",
  ],
  topic: [
    "陆面过程",
    "地表能量平衡",
    "地下水",
    "水文",
    "土壤水",
    "地表-地下水耦合",
    "蒸散发",
    "积雪",
    "植被",
    "土壤水力参数化",
    "溶质运移",
    "数值方法",
    "方程与理论",
    "代理模型",
    "神经算子",
    "物理信息机器学习",
    "不确定性量化",
    "零样本泛化",
    "气象驱动",
  ],
  variable: [
    "降水",
    "蒸散发",
    "径流",
    "土壤含水率",
    "压力水头",
    "渗透系数",
    "温度",
    "地表温度",
    "土壤温度",
    "净辐射",
    "感热通量",
    "潜热通量",
    "叶面积指数",
    "积雪水当量",
    "地表反照率",
    "地下水位",
  ],
  license: [
    "GNU FDL",
    "GNU LGPL 2.1",
    "USGS 公共领域",
    "DOE/OSTI 公开",
    "CC BY",
    "arXiv 开放",
    "Springer 开放",
    "ECMWF 官方(需署名)",
    "Aquanty 版权(仅个人研究)",
    "机构公开(需核对许可)",
  ],
  license_class: ["open", "restricted", "review"],
} as const;

export type TagDimension = keyof typeof VOCABULARY;
export type Tags = Record<TagDimension, string[]>;

export interface ManifestSource {
  status?: string;
  relpath: string;
  url: string;
  section: string;
  item: string;
  version: string;
  note: string;
  bytes?: number;
  sha256?: string;
  fetched_at?: string;
}

export interface Manifest {
  generated_at: string;
  root?: string;
  source_count: number;
  ok_count: number;
  sources: ManifestSource[];
}

export interface TagRecord extends ManifestSource {
  tags: Tags;
}

export interface TagDB {
  schema_version: 2;
  generated_at: string;
  vocabulary: typeof VOCABULARY;
  stats: {
    total: number;
    by_category: Record<string, number>;
    by_module: Record<string, number>;
    by_process: Record<string, number>;
    by_model: Record<string, number>;
    by_license_class: Record<string, number>;
  };
  records: TagRecord[];
}

export interface TagQuery {
  q?: string;
  category?: string;
  module?: string;
  process?: string;
  model?: string;
  doctype?: string;
  topic?: string;
  variable?: string;
  license?: string;
  license_class?: string;
  limit?: number;
}

const CATEGORY_BY_SECTION: Record<string, string> = {
  "ParFlow + PF-CLM": "陆面过程核心",
  "基础理论": "陆面过程核心",
  "其他数值模型": "地下水扩展模块",
  "代理模型与机器学习": "代理模型与机器学习",
  "个人科研资料": "个人科研资料",
};

const GROUNDWATER_MODELS = ["MODFLOW 6", "PFLOTRAN", "HydroGeoSphere", "OpenGeoSys"];
const LSP_MODELS = ["ParFlow", "PF-CLM", "CLM", "ERA5-Land"];

const MODEL_RULES: Array<[string, RegExp]> = [
  ["ParFlow", /parflow|pf-clm/i],
  ["PF-CLM", /pf-clm|pfsimulator\/clm/i],
  ["CLM", /\bclm\b|community land model/i],
  ["ERA5-Land", /era5-land/i],
  ["MODFLOW 6", /modflow[\s-]*6|\bmf6\b/i],
  ["PFLOTRAN", /pflotran/i],
  ["HydroGeoSphere", /hydrogeosphere|\bhgs_/i],
  ["OpenGeoSys", /opengeosys|\bogs_/i],
];

const DOCTYPE_RULES: Array<[string, RegExp]> = [
  ["release_notes", /release-notes/i],
  ["verification", /verification/i],
  ["theory_manual", /theory|理论|框架/i],
  ["reference", /reference/i],
  ["user_manual", /user[_ ]?(manual|guide)|docs\/user_manual|documentation/i],
  ["python_api", /python api/i],
  ["installation", /installation/i],
  ["input_keys", /input[_ ]?(keys|output|guide)|输入键|输入指南|pf-keys|xt3d|npf|sto|csub/i],
  ["benchmark", /benchmark/i],
  ["examples", /examples?|example_problems/i],
  ["paper", /arxiv|james|gmd|water 13|paper/i],
  ["lecture_notes", /讲义|课件|lecture|course/i],
  ["dataset_doc", /era5-land/i],
  ["source_code", /\.zip$/i],
  ["html_portal", /\.html$/i],
];

const PROCESS_RULES: Array<[string, RegExp]> = [
  ["地表能量平衡", /energy balance|net radiation|sensible heat|latent heat|能量平衡|感热|潜热|净辐射/i],
  ["水循环", /water cycle|hydrolog|水循环|水文/i],
  ["土壤水运动", /soil water|vadose|richards|土壤水|包气带|unsaturated/i],
  ["蒸散发", /evapotranspiration|transpiration|蒸散发|蒸发/i],
  ["径流与产流", /runoff|streamflow|径流|产流|watershed|流域/i],
  ["积雪与冻土", /snow|frozen soil|permafrost|积雪|冻土/i],
  ["植被-大气相互作用", /vegetation|canopy|land-atmosphere|植被|冠层|陆气/i],
  ["地表-地下水耦合", /coupling|coupled|地表-地下水|parflow|hydrogeosphere/i],
  ["溶质运移", /solute|transport|gwt|溶质|粒子追踪/i],
  ["气象驱动", /era5|forcing|meteorolog|气象|驱动变量|climate/i],
  ["数值方法", /finite difference|finite volume|finite element|\bfdm\b|\bfvm\b|\bfem\b|newton|multigrid|多重网格|numerical/i],
];

const TOPIC_RULES: Array<[string, RegExp]> = [
  ["陆面过程", /land surface|parflow|pf-clm|era5-land|陆面/i],
  ["地表能量平衡", /energy balance|radiation|sensible heat|latent heat|能量平衡|感热|潜热/i],
  ["地表-地下水耦合", /coupling|coupled|地表-地下水|parflow|hydrogeosphere/i],
  ["地下水", /groundwater|地下水|\bgwf\b|\bgwt\b|modflow|pflotran|water table/i],
  ["水文", /hydrolog|水文|runoff|径流|watershed|流域/i],
  ["土壤水", /soil|土壤|vadose|包气带|richards/i],
  ["蒸散发", /evapotranspiration|蒸散发/i],
  ["积雪", /snow|积雪|冻土/i],
  ["植被", /vegetation|canopy|植被|冠层/i],
  ["土壤水力参数化", /van genuchten|mualem|brooks|swcc|soil hydraulic|水力参数|水力特性/i],
  ["溶质运移", /solute|transport|gwt|溶质|粒子追踪/i],
  ["数值方法", /finite difference|finite volume|finite element|\bfdm\b|\bfvm\b|\bfem\b|newton|multigrid|多重网格|数值方法|numerical/i],
  ["方程与理论", /darcy|richards|theory|方程|理论/i],
  ["代理模型", /surrogate|emulator|代理模型|predrnn|predformer|convlstm|fstr|parflow-ml/i],
  ["神经算子", /neural operator|\bfno\b|deeponet/i],
  ["物理信息机器学习", /physics-informed|\bpinn\b/i],
  ["不确定性量化", /uncertainty|\buq\b|不确定性/i],
  ["零样本泛化", /zero-shot|generalization|零样本/i],
  ["气象驱动", /era5|forcing|气象|驱动变量/i],
];

const VARIABLE_RULES: Array<[string, RegExp]> = [
  ["降水", /precipitation|降水/i],
  ["蒸散发", /evapotranspiration|蒸散发/i],
  ["径流", /runoff|径流/i],
  ["土壤含水率", /soil moisture|soil water content|含水率/i],
  ["压力水头", /pressure head|压力水头/i],
  ["渗透系数", /hydraulic conductivity|渗透系数|permeability/i],
  ["温度", /temperature|温度/i],
  ["地表温度", /land surface temperature|land temperature|地表温度/i],
  ["土壤温度", /soil temperature|土壤温度/i],
  ["净辐射", /net radiation|净辐射/i],
  ["感热通量", /sensible heat|感热/i],
  ["潜热通量", /latent heat|潜热/i],
  ["叶面积指数", /leaf area index|\blai\b|叶面积/i],
  ["积雪水当量", /snow water equivalent|\bswe\b|积雪水当量/i],
  ["地表反照率", /albedo|反照率/i],
  ["地下水位", /water table|groundwater level|地下水位/i],
];

const LICENSE_RULES: Array<[string, "open" | "restricted" | "review", RegExp]> = [
  ["Aquanty 版权(仅个人研究)", "restricted", /Aquanty 版权|禁止再分发/i],
  ["GNU FDL", "open", /GNU FDL/i],
  ["GNU LGPL 2.1", "open", /GNU LGPL/i],
  ["USGS 公共领域", "open", /USGS 公共领域/i],
  ["DOE/OSTI 公开", "open", /DOE\/OSTI|OSTI 开放/i],
  ["CC BY", "open", /CC BY/i],
  ["arXiv 开放", "open", /arXiv 开放/i],
  ["Springer 开放", "open", /Springer 开放/i],
  ["ECMWF 官方(需署名)", "open", /ECMWF 官方/i],
];

function haystack(source: ManifestSource, fields: Array<keyof ManifestSource>): string {
  return fields.map((key) => String(source[key] ?? "")).join(" ");
}

function inferModule(section: string, models: string[]): string {
  if (models.some((m) => GROUNDWATER_MODELS.includes(m))) return "groundwater_extension";
  if (models.some((m) => LSP_MODELS.includes(m))) return "core_lsp";
  if (section === "基础理论" || section === "代理模型与机器学习") return "core_lsp";
  if (section === "个人科研资料") return "personal";
  return "core_lsp";
}

export function tagSource(source: ManifestSource): Tags {
  const all = haystack(source, ["relpath", "item", "note", "version", "section"]);
  const semantic = haystack(source, ["relpath", "item", "note"]);

  const category = CATEGORY_BY_SECTION[source.section] ? [CATEGORY_BY_SECTION[source.section]!] : [];
  const models = MODEL_RULES.filter(([, re]) => re.test(all)).map(([tag]) => tag);
  const module = [inferModule(source.section, models)];

  const doctypeHits = DOCTYPE_RULES.filter(([, re]) => re.test(all)).map(([tag]) => tag);
  if (/\.zip$/i.test(source.relpath) && !doctypeHits.includes("source_code")) {
    doctypeHits.push("source_code");
  }
  const doctype = doctypeHits.length ? doctypeHits : ["general"];

  const processHits = PROCESS_RULES.filter(([, re]) => re.test(all)).map(([tag]) => tag);
  const process = processHits.length ? ["陆面过程", ...processHits] : ["陆面过程"];

  const topics = TOPIC_RULES.filter(([, re]) => re.test(all)).map(([tag]) => tag);
  const variables = VARIABLE_RULES.filter(([, re]) => re.test(semantic)).map(([tag]) => tag);

  const licenseMatch = LICENSE_RULES.find(([, , re]) => re.test(source.note));
  const license = licenseMatch ? licenseMatch[0] : "机构公开(需核对许可)";
  const licenseClass = licenseMatch ? licenseMatch[1] : "review";

  return {
    category,
    module,
    process,
    model: models,
    doctype,
    topic: topics,
    variable: variables,
    license: [license],
    license_class: [licenseClass],
  };
}

function countBy(records: TagRecord[], dim: TagDimension): Record<string, number> {
  const out: Record<string, number> = {};
  for (const rec of records) {
    for (const value of rec.tags[dim]) out[value] = (out[value] ?? 0) + 1;
  }
  return out;
}

export function buildTagDB(manifest: Manifest, generatedAt?: string): TagDB {
  const records: TagRecord[] = manifest.sources.map((source) => ({
    ...source,
    tags: tagSource(source),
  }));
  return {
    schema_version: 2,
    generated_at: generatedAt ?? new Date().toISOString(),
    vocabulary: VOCABULARY,
    stats: {
      total: records.length,
      by_category: countBy(records, "category"),
      by_module: countBy(records, "module"),
      by_process: countBy(records, "process"),
      by_model: countBy(records, "model"),
      by_license_class: countBy(records, "license_class"),
    },
    records,
  };
}

export function queryTagDB(db: TagDB, query: TagQuery = {}): TagRecord[] {
  const exactDims: TagDimension[] = [
    "category",
    "module",
    "process",
    "model",
    "doctype",
    "topic",
    "variable",
    "license",
    "license_class",
  ];
  const q = query.q?.trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, query.limit ?? 30));

  return db.records
    .filter((rec) => {
      for (const dim of exactDims) {
        const wanted = query[dim];
        if (!wanted) continue;
        const values = rec.tags[dim].map((v) => v.toLowerCase());
        if (!values.includes(String(wanted).toLowerCase())) return false;
      }
      if (q) {
        const text = [
          rec.relpath,
          rec.item,
          rec.note,
          rec.version,
          rec.section,
          ...Object.values(rec.tags).flat(),
        ].join(" ").toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    })
    .slice(0, limit);
}

export async function loadTagDB(corpusRoot: string): Promise<TagDB> {
  const dbPath = path.join(corpusRoot, "tagdb.json");
  try {
    const raw = await fs.readFile(dbPath, "utf8");
    return JSON.parse(raw) as TagDB;
  } catch {
    const manifest = JSON.parse(
      await fs.readFile(path.join(corpusRoot, "manifest.json"), "utf8")
    ) as Manifest;
    return buildTagDB(manifest);
  }
}

export function formatRecord(rec: TagRecord): string {
  const tags = Object.entries(rec.tags)
    .map(([dim, values]) => `${dim}=${values.join("|") || "-"}`)
    .join("; ");
  return [
    `- ${rec.relpath}`,
    `  item: ${rec.item} | version: ${rec.version}`,
    `  tags: ${tags}`,
    `  url: ${rec.url}`,
  ].join("\n");
}
