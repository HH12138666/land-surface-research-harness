# 个人科研资料（需你手动放入）

这一目录对应清单中的「个人科研资料」。这些是你本地或私有文件，无法从公开网络自动下载；已按清单建好子目录与命名规范，直接把文件复制进来即可，后续入库打标时使用这里的路径与元数据。

```text
05_Personal_Research/
├── 01_ParFlow_Inputs/          # ParFlow 输入配置文件（.tcl / .py / .pfidb / .yaml）
├── 02_PF-CLM_Forcing/          # PF-CLM 驱动变量说明与样例（ERA5-Land → CLM 映射表等）
├── 03_Static_Hydrogeology/     # 静态水文地质属性说明（渗透系数、孔隙度、地形、土壤质地等）
├── 04_PredFormer_Code/         # PredFormer 模型代码说明与仓库快照
├── 05_Weights_Configs/         # 模型权重和配置元数据（.pt / .pth / config.yaml / checksums）
├── 06_Experiments_Eval/        # 实验记录和评估代码（日志、指标、notebook、作图脚本）
└── 07_Papers_Notes/            # 自己的论文及科研笔记
```

## 建议的文件命名

`<主题>_<版本或日期>_<来源或说明>.<扩展名>`，例如：

- `01_ParFlow_Inputs/little_washita_v3.15.0_20261228.tcl`
- `02_PF-CLM_Forcing/era5land_to_clm_var_mapping_v1.md`
- `05_Weights_Configs/predformer_conus2_config_20261228.yaml`
- `07_Papers_Notes/my_parflow_surrogate_draft_v1.pdf`

## 溯源元数据

每放入一批文件，建议在对应子目录写一个 `meta.json`，字段与 `corpus/manifest.json` 保持一致：

```json
{
  "title": "",
  "version": "",
  "source": "personal / 实验产出",
  "created_at": "2026-12-28",
  "license": "内部使用",
  "tags": ["ParFlow", "PF-CLM", "ERA5-Land"]
}
```

## 关于 ERA5-Land 数据说明

ERA5-Land 是公开数据集，官方说明页面：
- ECMWF 知识库：https://confluence.ecmwf.int/display/CKB/ERA5-Land%3A+data+documentation
- Copernicus Climate Data Store：https://cds.climate.copernicus.eu/datasets/reanalysis-era5-land?tab=documentation

ECMWF Confluence 对自动脚本返回 403，但已下载 ECMWF 官方 Overview PDF 与产品页到 `02_PF-CLM_Forcing/`；完整的 50 个变量说明表可在浏览器打开上面两个链接后「另存为 PDF」，或把页面内容粘给我，我帮你整理成 PF-CLM 驱动变量映射表。
