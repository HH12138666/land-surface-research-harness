# 地球系统科研资料库（Corpus）

生成时间：2026-12-28T12:04:27+08:00　|　已下载：41/41 个官方文件

本目录按需求清单分组存放官方资料，可直接作为后续「标签数据库 + 更新通道」的原始文件层。
每个文件的来源 URL、版本、获取时间、SHA-256 与许可说明见 [`manifest.json`](manifest.json)。
重新校验/增量更新：`python scripts/fetch_sources.py`（只在文件缺失或内容异常时下载）。

**标签库**：[`tagdb.json`](tagdb.json) 为 41 份资料自动生成受控词表标签（模型 / 文档类型 / 主题 / 变量 / 许可分级），设计说明见 [`../docs/TAGDB.md`](../docs/TAGDB.md)。重建命令：`cd .. && npm run tagdb:build`；重建后 Agent 的 `search_library` 工具立即生效，无需重启服务。

## 目录结构

```text
corpus/
├── 01_ParFlow_PF-CLM/          # ParFlow 手册、发布说明、官方源码/算例/测试
├── 02_Other_Numerical_Models/  # MODFLOW 6 / PFLOTRAN / HydroGeoSphere / OpenGeoSys
├── 03_Fundamental_Theory/      # 基础方程、土壤水力模型、数值方法讲义与论文
├── 04_Surrogate_ML/            # 代理模型、时空预测、神经算子与 UQ 论文
├── 05_Personal_Research/       # 个人科研资料（需你自己放入，见该目录 README）
├── scripts/fetch_sources.py    # 更新通道原型（URL 清单 + 校验和）
├── manifest.json               # 溯源元数据
└── README.md                   # 本文件
```

## 下载明细（按你的清单）

| 清单项 | 本地文件 | 版本 / 说明 | 状态 |
|---|---|---|---|
| ParFlow User Manual | `01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf`（1.1 MB） | v3.15.0 (2026-11-16) | ✅ 已下载 |
| ParFlow User Manual | `01_ParFlow_PF-CLM/ParFlow_Documentation_v3.13.0.pdf`（1005.9 KB） | v3.13.0 (2024-04-18) | ✅ 已下载 |
| ParFlow Release Notes | `01_ParFlow_PF-CLM/ParFlow_RELEASE-NOTES.md`（33.3 KB） | master (滚动更新) | ✅ 已下载 |
| ParFlow GitHub 文档及测试案例 / ParFlow Examples / Benchmarks / PF-CLM 相关说明 / ParFlow Input Keys Reference | `01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip`（73.0 MB） | master (滚动更新) | ✅ 已下载 |
| MODFLOW 6 User Guide / MODFLOW 6 Input/Output Guide / MODFLOW 6 Benchmark | `02_Other_Numerical_Models/MODFLOW6/MODFLOW6_Documentation_latest.pdf`（1.1 MB） | latest | ✅ 已下载 |
| MODFLOW 6 Theory Guide / MODFLOW 6 GWF / NPF / STO 文档 | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A55_GWF_Model.pdf`（16.1 MB） | USGS TM 6-A55 (2017) | ✅ 已下载 |
| MODFLOW 6 GWF / NPF / STO 文档 | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A56_XT3D_NPF.pdf`（3.9 MB） | USGS TM 6-A56 (2017) | ✅ 已下载 |
| MODFLOW 6 Theory Guide | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A57_Framework.pdf`（2.4 MB） | USGS TM 6-A57 (2017) | ✅ 已下载 |
| MODFLOW 6 Theory Guide | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A58_Particle_Tracking_GWT.pdf`（2.9 MB） | USGS TM 6-A58 (2018) | ✅ 已下载 |
| MODFLOW 6 Theory Guide | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A59.pdf`（9.7 MB） | USGS TM 6-A59 | ✅ 已下载 |
| MODFLOW 6 Theory Guide | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A61_GWT.pdf`（3.1 MB） | USGS TM 6-A61 (2022) | ✅ 已下载 |
| MODFLOW 6 GWF / NPF / STO 文档 | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A62_CSUB_Storage_Subsidence.pdf`（5.0 MB） | USGS TM 6-A62 (2022) | ✅ 已下载 |
| MODFLOW 6 Theory Guide | `02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A63.pdf`（3.8 MB） | USGS TM 6-A63 | ✅ 已下载 |
| MODFLOW 6 Benchmark / MODFLOW 6 GitHub 源码 | `02_Other_Numerical_Models/MODFLOW6/modflow6_develop.zip`（19.6 MB） | develop (滚动更新) | ✅ 已下载 |
| MODFLOW 6 Benchmark | `02_Other_Numerical_Models/MODFLOW6/modflow6-examples_master.zip`（12.9 MB） | master (滚动更新) | ✅ 已下载 |
| PFLOTRAN User Guide | `02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_User_Manual_LA-UR-15-20403.pdf`（3.1 MB） | LA-UR-15-20403 (2015) | ✅ 已下载 |
| PFLOTRAN Theory Guide | `02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Overview_Chapter.pdf`（2.0 MB） | Hammond et al. | ✅ 已下载 |
| PFLOTRAN Theory Guide | `02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Introduction_OSTI_1399303.pdf`（1.8 MB） | OSTI 1399303 (2016) | ✅ 已下载 |
| PFLOTRAN Developer Guide / PFLOTRAN Examples / Benchmarks / PFLOTRAN Theory Guide | `02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Source_main.zip`（56.8 MB） | main (滚动更新) | ✅ 已下载 |
| HydroGeoSphere Theory / Reference / Verification Manual | `02_Other_Numerical_Models/HydroGeoSphere/HGS_Theory_Manual.pdf`（4.6 MB） | Aquanty 官方 (2026) | ✅ 已下载 |
| HydroGeoSphere Theory / Reference / Verification Manual | `02_Other_Numerical_Models/HydroGeoSphere/HGS_Reference_Manual_v2992.pdf`（3.8 MB） | v2992 (2026-07-03) | ✅ 已下载 |
| HydroGeoSphere Theory / Reference / Verification Manual | `02_Other_Numerical_Models/HydroGeoSphere/HGS_Verification_Manual_v2898.pdf`（6.6 MB） | v2898 (2025-12-03) | ✅ 已下载 |
| OpenGeoSys User Guide / Tutorials / Benchmarks | `02_Other_Numerical_Models/OpenGeoSys/OGS_Tutorial_Computational_Hydrology_III.pdf`（6.8 MB） | Springer / UFZ (2018) | ✅ 已下载 |
| OpenGeoSys User Guide / Tutorials / Benchmarks | `02_Other_Numerical_Models/OpenGeoSys/OGS_User_Guide_Portal.html`（27.3 KB） | stable | ✅ 已下载 |
| Darcy's Law / Richards Equation / Finite Difference / Volume / Element Methods / Newton-Raphson / Multigrid Methods | `03_Fundamental_Theory/Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf`（28.1 MB） | Heidelberg Univ. (2013) | ✅ 已下载 |
| van Genuchten Model / Mualem Model / Brooks-Corey Model / Richards Equation | `03_Fundamental_Theory/Schaap_Soil_Hydraulic_Functions.pdf`（2.2 MB） | Univ. of Arizona | ✅ 已下载 |
| van Genuchten Model / Brooks-Corey Model / Richards Equation | `03_Fundamental_Theory/Jerabek_Hydraulic_Characteristics.pdf`（3.8 MB） | CVUT (2020) | ✅ 已下载 |
| Newton-Raphson / Multigrid Methods / Finite Difference / Volume Methods | `03_Fundamental_Theory/Wesseling_Introduction_to_Multigrid_Methods.pdf`（4.9 MB） | NASA-CR-195045 (1995) | ✅ 已下载 |
| Finite Difference / Volume / Element Methods / Multigrid Methods | `03_Fundamental_Theory/Matthies_PDEs_and_Numerical_Methods.pdf`（855.7 KB） | TU Braunschweig | ✅ 已下载 |
| Surface-Subsurface Coupling / Richards Equation | `03_Fundamental_Theory/Kuffour_ParFlow_v3.5.0_GMD_2020.pdf`（7.7 MB） | GMD 13, 1373-1397 (2020) | ✅ 已下载 |
| FSTR / PredRNN 相关论文 | `04_Surrogate_ML/PredRNN_2103.09504.pdf`（11.7 MB） | arXiv:2103.09504 (TPAMI 2023) | ✅ 已下载 |
| PredFormer 相关论文 | `04_Surrogate_ML/PredFormer_2410.04733.pdf`（2.5 MB） | arXiv:2410.04733 (TMLR 2026) | ✅ 已下载 |
| Fourier Neural Operator / DeepONet | `04_Surrogate_ML/FNO_2010.08895.pdf`（2.3 MB） | arXiv:2010.08895 (ICLR 2021) | ✅ 已下载 |
| Fourier Neural Operator / DeepONet | `04_Surrogate_ML/DeepONet_1910.02924.pdf`（2.3 MB） | arXiv:1910.02924 (Nat. Mach. Intell. 2021) | ✅ 已下载 |
| Physics-informed ML | `04_Surrogate_ML/PINN_Raissi_1711.10561.pdf`（565.7 KB） | arXiv:1711.10561 (JCP 2019) | ✅ 已下载 |
| Zero-shot Transfer / Generalization / Error Propagation / Uncertainty Quantification | `04_Surrogate_ML/SURGIN_2509.13189.pdf`（9.1 MB） | arXiv:2509.13189 (2025) | ✅ 已下载 |
| FSTR / PredRNN 相关论文 | `04_Surrogate_ML/ConvLSTM_1506.04214.pdf`（553.5 KB） | arXiv:1506.04214 (NeurIPS 2015) | ✅ 已下载 |
| FSTR / PredRNN 相关论文 / 地下水代理模型代表论文 | `04_Surrogate_ML/FSTR_Bennett_2024_JAMES.pdf`（9.6 MB） | JAMES 16(6), e2023MS004095 (2024) | ✅ 已下载 |
| 地下水代理模型代表论文 / FSTR / PredRNN 相关论文 | `04_Surrogate_ML/ParFlow-ML_Wang_2021_Water.pdf`（5.1 MB） | Water 13(23):3393 (2021) | ✅ 已下载 |
| ERA5-Land 数据说明 | `05_Personal_Research/02_PF-CLM_Forcing/ERA5-Land_ECMWF_Overview.pdf`（1.4 MB） | ECMWF / C3S (2020) | ✅ 已下载 |
| ERA5-Land 数据说明 | `05_Personal_Research/02_PF-CLM_Forcing/ERA5-Land_ECMWF_Product_Page.html`（41.3 KB） | ECMWF 官方页面 | ✅ 已下载 |

## 清单逐项对照（36/43 项已覆盖）

| 分组 | 清单项 | 状态 | 说明 |
|---|---|---|---|
| ParFlow + PF-CLM | ParFlow User Manual | ✅ 已覆盖 | `ParFlow_User_Manual_v3.15.0.pdf` |
| ParFlow + PF-CLM | ParFlow Theory Manual | ✅ 已覆盖 | `ParFlow_User_Manual_v3.15.0.pdf`、`Kuffour_ParFlow_v3.5.0_GMD_2020.pdf` |
| ParFlow + PF-CLM | ParFlow Input Keys Reference | ✅ 已覆盖 | `ParFlow_User_Manual_v3.15.0.pdf`、`ParFlow_GitHub_master.zip` |
| ParFlow + PF-CLM | ParFlow Python API Documentation | ✅ 已覆盖 | `ParFlow_User_Manual_v3.15.0.pdf`、`ParFlow_GitHub_master.zip` |
| ParFlow + PF-CLM | ParFlow Installation Guide | ✅ 已覆盖 | `ParFlow_User_Manual_v3.15.0.pdf`、`ParFlow_GitHub_master.zip` |
| ParFlow + PF-CLM | ParFlow Release Notes | ✅ 已覆盖 | `ParFlow_RELEASE-NOTES.md` |
| ParFlow + PF-CLM | PF-CLM 相关说明 | ✅ 已覆盖 | `ParFlow_User_Manual_v3.15.0.pdf`、`ParFlow_GitHub_master.zip` |
| ParFlow + PF-CLM | ParFlow Examples / Benchmarks | ✅ 已覆盖 | `ParFlow_GitHub_master.zip` |
| ParFlow + PF-CLM | ParFlow GitHub 文档及测试案例 | ✅ 已覆盖 | `ParFlow_GitHub_master.zip` |
| 其他数值模型 | MODFLOW 6 User Guide | ✅ 已覆盖 | `MODFLOW6_Documentation_latest.pdf`、`USGS_TM_6-A56_XT3D_NPF.pdf` |
| 其他数值模型 | MODFLOW 6 Theory Guide | ✅ 已覆盖 | `USGS_TM_6-A55_GWF_Model.pdf`、`USGS_TM_6-A57_Framework.pdf`、`USGS_TM_6-A61_GWT.pdf` 等 5 个文件 |
| 其他数值模型 | MODFLOW 6 Input/Output Guide | ✅ 已覆盖 | `MODFLOW6_Documentation_latest.pdf` |
| 其他数值模型 | MODFLOW 6 GWF / NPF / STO 文档 | ✅ 已覆盖 | `USGS_TM_6-A55_GWF_Model.pdf`、`USGS_TM_6-A56_XT3D_NPF.pdf`、`USGS_TM_6-A62_CSUB_Storage_Subsidence.pdf` |
| 其他数值模型 | MODFLOW 6 Benchmark | ✅ 已覆盖 | `modflow6-examples_master.zip`、`modflow6_develop.zip` |
| 其他数值模型 | PFLOTRAN User Guide | ✅ 已覆盖 | `PFLOTRAN_User_Manual_LA-UR-15-20403.pdf` |
| 其他数值模型 | PFLOTRAN Theory Guide | ✅ 已覆盖 | `PFLOTRAN_Overview_Chapter.pdf`、`PFLOTRAN_Introduction_OSTI_1399303.pdf` |
| 其他数值模型 | PFLOTRAN Developer Guide | ✅ 已覆盖 | `PFLOTRAN_Source_main.zip` |
| 其他数值模型 | PFLOTRAN Examples / Benchmarks | ✅ 已覆盖 | `PFLOTRAN_Source_main.zip` |
| 其他数值模型 | HydroGeoSphere Theory / Reference / Verification Manual | ✅ 已覆盖 | `HGS_Theory_Manual.pdf`、`HGS_Reference_Manual_v2992.pdf`、`HGS_Verification_Manual_v2898.pdf` |
| 其他数值模型 | OpenGeoSys User Guide / Tutorials / Benchmarks | ✅ 已覆盖 | `OGS_Tutorial_Computational_Hydrology_III.pdf`、`OGS_User_Guide_Portal.html` |
| 基础理论 | Richards Equation | ✅ 已覆盖 | `Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf`、`Jerabek_Hydraulic_Characteristics.pdf`、`Kuffour_ParFlow_v3.5.0_GMD_2020.pdf` |
| 基础理论 | Darcy's Law | ✅ 已覆盖 | `Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf` |
| 基础理论 | van Genuchten Model | ✅ 已覆盖 | `Schaap_Soil_Hydraulic_Functions.pdf`、`Jerabek_Hydraulic_Characteristics.pdf` |
| 基础理论 | Mualem Model | ✅ 已覆盖 | `Schaap_Soil_Hydraulic_Functions.pdf` |
| 基础理论 | Brooks-Corey Model | ✅ 已覆盖 | `Schaap_Soil_Hydraulic_Functions.pdf`、`Jerabek_Hydraulic_Characteristics.pdf` |
| 基础理论 | Finite Difference / Volume / Element Methods | ✅ 已覆盖 | `Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf`、`Matthies_PDEs_and_Numerical_Methods.pdf` |
| 基础理论 | Newton-Raphson / Multigrid Methods | ✅ 已覆盖 | `Wesseling_Introduction_to_Multigrid_Methods.pdf`、`Matthies_PDEs_and_Numerical_Methods.pdf` |
| 基础理论 | Surface-Subsurface Coupling | ✅ 已覆盖 | `Kuffour_ParFlow_v3.5.0_GMD_2020.pdf`、`ParFlow_User_Manual_v3.15.0.pdf` |
| 代理模型与机器学习 | 地下水代理模型代表论文 | ✅ 已覆盖 | `ParFlow-ML_Wang_2021_Water.pdf`、`FSTR_Bennett_2024_JAMES.pdf`、`SURGIN_2509.13189.pdf` |
| 代理模型与机器学习 | FSTR / PredRNN 相关论文 | ✅ 已覆盖 | `FSTR_Bennett_2024_JAMES.pdf`、`ParFlow-ML_Wang_2021_Water.pdf`、`PredRNN_2103.09504.pdf` 等 4 个文件 |
| 代理模型与机器学习 | PredFormer 相关论文 | ✅ 已覆盖 | `PredFormer_2410.04733.pdf` |
| 代理模型与机器学习 | Fourier Neural Operator / DeepONet | ✅ 已覆盖 | `FNO_2010.08895.pdf`、`DeepONet_1910.02924.pdf` |
| 代理模型与机器学习 | Physics-informed ML | ✅ 已覆盖 | `PINN_Raissi_1711.10561.pdf` |
| 代理模型与机器学习 | Zero-shot Transfer / Generalization | ✅ 已覆盖 | `SURGIN_2509.13189.pdf` |
| 代理模型与机器学习 | Error Propagation / Uncertainty Quantification | ✅ 已覆盖 | `SURGIN_2509.13189.pdf` |
| 个人科研资料 | ParFlow 输入配置文件 | ⬜ 未获取 | 放入 05_Personal_Research/01_ParFlow_Inputs/ |
| 个人科研资料 | PF-CLM 驱动变量说明 | ⬜ 未获取 | 放入 05_Personal_Research/02_PF-CLM_Forcing/ |
| 个人科研资料 | ERA5-Land 数据说明 | ✅ 已覆盖 | `ERA5-Land_ECMWF_Overview.pdf`、`ERA5-Land_ECMWF_Product_Page.html` |
| 个人科研资料 | 静态水文地质属性说明 | ⬜ 未获取 | 放入 05_Personal_Research/03_Static_Hydrogeology/ |
| 个人科研资料 | PredFormer 模型代码说明 | ⬜ 未获取 | 放入 05_Personal_Research/04_PredFormer_Code/ |
| 个人科研资料 | 模型权重和配置元数据 | ⬜ 未获取 | 放入 05_Personal_Research/05_Weights_Configs/ |
| 个人科研资料 | 实验记录和评估代码 | ⬜ 未获取 | 放入 05_Personal_Research/06_Experiments_Eval/ |
| 个人科研资料 | 自己的论文及科研笔记 | ⬜ 未获取 | 放入 05_Personal_Research/07_Papers_Notes/ |

## 尚未自动获取的项目与原因

- **van Genuchten (1980)、Mualem (1976)、Brooks & Corey (1964)、Darcy (1856)、Richards (1931) 原始论文**：
  多数受版权保护，目录中已放入覆盖这些模型的大学公开讲义与课件；原始论文请通过学校/机构订阅获取。
- **ERA5-Land 完整 50 变量表**：已下载 ECMWF 官方 Overview PDF 与产品页；
  逐变量清单在 Confluence（返回 403），可在浏览器打开
  `https://confluence.ecmwf.int/display/CKB/ERA5-Land%3A+data+documentation` 后另存 PDF。
- **OpenGeoSys 在线 User Guide / Benchmarks 正文**：官网为前端动态渲染页面，
  已保存入口页与官方 Springer 教程 PDF；需要离线全文可在浏览器逐页另存。
- **05_Personal_Research 中的个人文件**：属于你本地/私有资料，无法从网络下载；
  已建好目录和命名规范，直接把文件放进去即可。

## 许可提醒

- HydroGeoSphere 三本手册为 Aquanty Inc. 版权所有，**仅限个人研究使用，不得再分发**；
  正式上线时请改为链接跳转或取得书面授权。
- 其余文件为开放许可（USGS 公共领域 / CC BY / GNU / arXiv 开放获取），按要求署名即可。
