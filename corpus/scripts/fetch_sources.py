#!/usr/bin/env python3
"""Download and verify official research sources for the Earth-system corpus.

This is the first working prototype of the "update channel" described in
docs/REQUIREMENTS.md: every source has a stable URL, expected file kind,
version label, license note and SHA-256 recorded in manifest.json.

Usage:
    python scripts/fetch_sources.py            # download missing / mismatched files
    python scripts/fetch_sources.py --report   # regenerate README.md & manifest.json from existing files
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "manifest.json"
README = ROOT / "README.md"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36"

# (checklist section, checklist item, relative path, url, expected magic, version, license/note)
SOURCES: list[tuple[str, str, str, str, str, str, str]] = [
    # ---------------- 01 ParFlow + PF-CLM ----------------
    ("ParFlow + PF-CLM", "ParFlow User Manual", "01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf",
     "https://parflow.readthedocs.io/_/downloads/en/latest/pdf/", "%PDF", "v3.15.0 (2026-11-16)",
     "GNU FDL；含用户手册、模型方程、输入键、Python API、安装指南、CLM 驱动与算例"),
    ("ParFlow + PF-CLM", "ParFlow User Manual", "01_ParFlow_PF-CLM/ParFlow_Documentation_v3.13.0.pdf",
     "https://parflow.readthedocs.io/_/downloads/en/v3.13.0/pdf/", "%PDF", "v3.13.0 (2024-04-18)",
     "GNU FDL；历史版本快照，便于版本对照"),
    ("ParFlow + PF-CLM", "ParFlow Release Notes", "01_ParFlow_PF-CLM/ParFlow_RELEASE-NOTES.md",
     "https://raw.githubusercontent.com/parflow/parflow/master/RELEASE-NOTES.md", "",
     "master (滚动更新)", "GNU LGPL 2.1；官方发布说明"),
    ("ParFlow + PF-CLM", "ParFlow GitHub 文档及测试案例 / ParFlow Examples / Benchmarks / PF-CLM 相关说明 / ParFlow Input Keys Reference",
     "01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip",
     "https://github.com/parflow/parflow/archive/refs/heads/master.zip", "PK", "master (滚动更新)",
     "GNU LGPL 2.1；含 docs/、examples/、test/、pf-keys/、pfsimulator/clm/"),

    # ---------------- 02 MODFLOW 6 ----------------
    ("其他数值模型", "MODFLOW 6 User Guide / MODFLOW 6 Input/Output Guide / MODFLOW 6 Benchmark",
     "02_Other_Numerical_Models/MODFLOW6/MODFLOW6_Documentation_latest.pdf",
     "https://modflow6.readthedocs.io/_/downloads/en/latest/pdf/", "%PDF", "latest",
     "USGS 公共领域；含输入指南、基准对比、开发者指南"),
    ("其他数值模型", "MODFLOW 6 Theory Guide / MODFLOW 6 GWF / NPF / STO 文档",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A55_GWF_Model.pdf",
     "https://pubs.usgs.gov/tm/06/a55/tm6a55.pdf", "%PDF", "USGS TM 6-A55 (2017)",
     "USGS 公共领域；GWF 数值理论与 NPF/STO 等包"),
    ("其他数值模型", "MODFLOW 6 GWF / NPF / STO 文档",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A56_XT3D_NPF.pdf",
     "https://pubs.usgs.gov/tm/06/a56/tm6a56.pdf", "%PDF", "USGS TM 6-A56 (2017)",
     "USGS 公共领域；NPF 包 XT3D 三维各向异性选项"),
    ("其他数值模型", "MODFLOW 6 Theory Guide",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A57_Framework.pdf",
     "https://pubs.usgs.gov/tm/06/a57/tm6a57.pdf", "%PDF", "USGS TM 6-A57 (2017)",
     "USGS 公共领域；MODFLOW 6 框架理论"),
    ("其他数值模型", "MODFLOW 6 Theory Guide",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A58_Particle_Tracking_GWT.pdf",
     "https://pubs.usgs.gov/tm/06/a58/tm6a58.pdf", "%PDF", "USGS TM 6-A58 (2018)",
     "USGS 公共领域；GWT 体积加权粒子追踪"),
    ("其他数值模型", "MODFLOW 6 Theory Guide",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A59.pdf",
     "https://pubs.usgs.gov/tm/06/a59/tm6a59.pdf", "%PDF", "USGS TM 6-A59",
     "USGS 公共领域"),
    ("其他数值模型", "MODFLOW 6 Theory Guide",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A61_GWT.pdf",
     "https://pubs.usgs.gov/tm/06/a61/tm6a61.pdf", "%PDF", "USGS TM 6-A61 (2022)",
     "USGS 公共领域；溶质运移模型理论"),
    ("其他数值模型", "MODFLOW 6 GWF / NPF / STO 文档",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A62_CSUB_Storage_Subsidence.pdf",
     "https://pubs.usgs.gov/tm/06/a62/tm6a62.pdf", "%PDF", "USGS TM 6-A62 (2022)",
     "USGS 公共领域；CSUB 储水/压缩/沉降包"),
    ("其他数值模型", "MODFLOW 6 Theory Guide",
     "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A63.pdf",
     "https://pubs.usgs.gov/tm/06/a63/tm6a63.pdf", "%PDF", "USGS TM 6-A63",
     "USGS 公共领域"),
    ("其他数值模型", "MODFLOW 6 Benchmark / MODFLOW 6 GitHub 源码",
     "02_Other_Numerical_Models/MODFLOW6/modflow6_develop.zip",
     "https://github.com/MODFLOW-USGS/modflow6/archive/refs/heads/develop.zip", "PK", "develop (滚动更新)",
     "USGS 公共领域；含 autotest/"),
    ("其他数值模型", "MODFLOW 6 Benchmark",
     "02_Other_Numerical_Models/MODFLOW6/modflow6-examples_master.zip",
     "https://github.com/MODFLOW-USGS/modflow6-examples/archive/refs/heads/master.zip", "PK", "master (滚动更新)",
     "USGS 公共领域；官方示例与基准模型"),

    # ---------------- 02 PFLOTRAN ----------------
    ("其他数值模型", "PFLOTRAN User Guide",
     "02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_User_Manual_LA-UR-15-20403.pdf",
     "https://www.osti.gov/servlets/purl/1168703", "%PDF", "LA-UR-15-20403 (2015)",
     "DOE/OSTI 公开；含安装、关键词输入与理论"),
    ("其他数值模型", "PFLOTRAN Theory Guide",
     "02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Overview_Chapter.pdf",
     "https://climatemodeling.org/~rmills/pubs/PFLOTRAN_ebook_chapter.pdf", "%PDF", "Hammond et al.",
     "作者公开章节；PFLOTRAN 架构与方程概述"),
    ("其他数值模型", "PFLOTRAN Theory Guide",
     "02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Introduction_OSTI_1399303.pdf",
     "https://www.osti.gov/servlets/purl/1399303", "%PDF", "OSTI 1399303 (2016)",
     "DOE/OSTI 公开；PFLOTRAN 介绍与并行实现"),
    ("其他数值模型", "PFLOTRAN Developer Guide / PFLOTRAN Examples / Benchmarks / PFLOTRAN Theory Guide",
     "02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Source_main.zip",
     "https://bitbucket.org/pflotran/pflotran/get/main.zip", "PK", "main (滚动更新)",
     "LGPL；官方源码，含 docs/user_manual/ 手册 LaTeX 源与 example_problems/"),

    # ---------------- 02 HydroGeoSphere ----------------
    ("其他数值模型", "HydroGeoSphere Theory / Reference / Verification Manual",
     "02_Other_Numerical_Models/HydroGeoSphere/HGS_Theory_Manual.pdf",
     "https://hydrogeosphere.blob.core.windows.net/hydrogeosphere/hgs/hydrosphere_theory.pdf", "%PDF",
     "Aquanty 官方 (2026)", "Aquanty 版权所有；仅限个人研究，禁止再分发"),
    ("其他数值模型", "HydroGeoSphere Theory / Reference / Verification Manual",
     "02_Other_Numerical_Models/HydroGeoSphere/HGS_Reference_Manual_v2992.pdf",
     "https://hydrogeosphere.blob.core.windows.net/hydrogeosphere/hgs/hydrosphere_ref.pdf", "%PDF",
     "v2992 (2026-07-03)", "Aquanty 版权所有；仅限个人研究，禁止再分发"),
    ("其他数值模型", "HydroGeoSphere Theory / Reference / Verification Manual",
     "02_Other_Numerical_Models/HydroGeoSphere/HGS_Verification_Manual_v2898.pdf",
     "https://hydrogeosphere.blob.core.windows.net/hydrogeosphere/hgs/hydrosphere_verif.pdf", "%PDF",
     "v2898 (2025-12-03)", "Aquanty 版权所有；仅限个人研究，禁止再分发"),

    # ---------------- 02 OpenGeoSys ----------------
    ("其他数值模型", "OpenGeoSys User Guide / Tutorials / Benchmarks",
     "02_Other_Numerical_Models/OpenGeoSys/OGS_Tutorial_Computational_Hydrology_III.pdf",
     "https://vip.s3.ufz.de/ogs/public/web/Books/Computational-Hydrology-III/Computational-Hydrology-III.pdf",
     "%PDF", "Springer / UFZ (2018)", "Springer 开放教程；含 OGS-PHREEQC 耦合与基准"),
    ("其他数值模型", "OpenGeoSys User Guide / Tutorials / Benchmarks",
     "02_Other_Numerical_Models/OpenGeoSys/OGS_User_Guide_Portal.html",
     "https://docs.opengeosys.org/", "<!doc", "stable",
     "UFZ 官方在线文档入口（含 User Guide / Benchmarks / Tutorials）"),

    # ---------------- 03 基础理论 ----------------
    ("基础理论", "Darcy's Law / Richards Equation / Finite Difference / Volume / Element Methods / Newton-Raphson / Multigrid Methods",
     "03_Fundamental_Theory/Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf",
     "https://conan.iwr.uni-heidelberg.de/old-site/teaching/numpormed_ws2012/numpormed.pdf", "%PDF",
     "Heidelberg Univ. (2013)", "大学公开讲义；覆盖 Darcy、Richards、FDM/FEM/FVM、多重网格"),
    ("基础理论", "van Genuchten Model / Mualem Model / Brooks-Corey Model / Richards Equation",
     "03_Fundamental_Theory/Schaap_Soil_Hydraulic_Functions.pdf",
     "https://hopmans.lawr.ucdavis.edu/hyd210/unsaturatedhydraulicfunctionsppt.pdf", "%PDF",
     "Univ. of Arizona", "大学公开课件；SWCC、van Genuchten、Brooks-Corey、Mualem"),
    ("基础理论", "van Genuchten Model / Brooks-Corey Model / Richards Equation",
     "03_Fundamental_Theory/Jerabek_Hydraulic_Characteristics.pdf",
     "https://storm.fsv.cvut.cz/data/files/prezentace(2).pdf", "%PDF",
     "CVUT (2020)", "大学公开讲义；Richards 方程与土壤水力参数化"),
    ("基础理论", "Newton-Raphson / Multigrid Methods / Finite Difference / Volume Methods",
     "03_Fundamental_Theory/Wesseling_Introduction_to_Multigrid_Methods.pdf",
     "https://ntrs.nasa.gov/api/citations/19950019975/downloads/19950019975.pdf", "%PDF",
     "NASA-CR-195045 (1995)", "NASA 公开报告；多重网格经典入门"),
    ("基础理论", "Finite Difference / Volume / Element Methods / Multigrid Methods",
     "03_Fundamental_Theory/Matthies_PDEs_and_Numerical_Methods.pdf",
     "https://www.cec.uchile.cl/cinetica/pcordero/MC_libros/pde1en.pdf", "%PDF",
     "TU Braunschweig", "大学公开讲义；FDM/FEM/FVM 与多重网格"),
    ("基础理论", "Surface-Subsurface Coupling / Richards Equation",
     "03_Fundamental_Theory/Kuffour_ParFlow_v3.5.0_GMD_2020.pdf",
     "https://gmd.copernicus.org/articles/13/1373/2020/gmd-13-1373-2020.pdf", "%PDF",
     "GMD 13, 1373-1397 (2020)", "CC BY；ParFlow 地表-地下水耦合官方描述论文"),

    # ---------------- 04 代理模型与机器学习 ----------------
    ("代理模型与机器学习", "FSTR / PredRNN 相关论文",
     "04_Surrogate_ML/PredRNN_2103.09504.pdf",
     "https://arxiv.org/pdf/2103.09504", "%PDF", "arXiv:2103.09504 (TPAMI 2023)",
     "arXiv 开放；PredRNN 原论文"),
    ("代理模型与机器学习", "PredFormer 相关论文",
     "04_Surrogate_ML/PredFormer_2410.04733.pdf",
     "https://arxiv.org/pdf/2410.04733", "%PDF", "arXiv:2410.04733 (TMLR 2026)",
     "arXiv 开放；PredFormer 原论文"),
    ("代理模型与机器学习", "Fourier Neural Operator / DeepONet",
     "04_Surrogate_ML/FNO_2010.08895.pdf",
     "https://arxiv.org/pdf/2010.08895", "%PDF", "arXiv:2010.08895 (ICLR 2021)",
     "arXiv 开放；FNO 原论文"),
    ("代理模型与机器学习", "Fourier Neural Operator / DeepONet",
     "04_Surrogate_ML/DeepONet_1910.02924.pdf",
     "https://arxiv.org/pdf/1910.02924", "%PDF", "arXiv:1910.02924 (Nat. Mach. Intell. 2021)",
     "arXiv 开放；DeepONet 原论文"),
    ("代理模型与机器学习", "Physics-informed ML",
     "04_Surrogate_ML/PINN_Raissi_1711.10561.pdf",
     "https://arxiv.org/pdf/1711.10561", "%PDF", "arXiv:1711.10561 (JCP 2019)",
     "arXiv 开放；PINN 奠基论文"),
    ("代理模型与机器学习", "Zero-shot Transfer / Generalization / Error Propagation / Uncertainty Quantification",
     "04_Surrogate_ML/SURGIN_2509.13189.pdf",
     "https://arxiv.org/pdf/2509.13189", "%PDF", "arXiv:2509.13189 (2025)",
     "arXiv 开放；U-FNO + 生成反演 + 零样本同化 + 不确定性量化"),
    ("代理模型与机器学习", "FSTR / PredRNN 相关论文",
     "04_Surrogate_ML/ConvLSTM_1506.04214.pdf",
     "https://arxiv.org/pdf/1506.04214", "%PDF", "arXiv:1506.04214 (NeurIPS 2015)",
     "arXiv 开放；时空预测基础模型"),
    ("代理模型与机器学习", "FSTR / PredRNN 相关论文 / 地下水代理模型代表论文",
     "04_Surrogate_ML/FSTR_Bennett_2024_JAMES.pdf",
     "https://www.osti.gov/servlets/purl/2396626", "%PDF", "JAMES 16(6), e2023MS004095 (2024)",
     "CC BY / OSTI 开放；FSTR 原文，ParFlow-CLM 大陆尺度地下水代理模型"),
    ("代理模型与机器学习", "地下水代理模型代表论文 / FSTR / PredRNN 相关论文",
     "04_Surrogate_ML/ParFlow-ML_Wang_2021_Water.pdf",
     "https://www.mdpi.com/2073-4441/13/23/3393/pdf?version=1638427111", "%PDF",
     "Water 13(23):3393 (2021)", "MDPI CC BY；基于 PredRNN 的 ParFlow 深度学习代理模型"),

    # ---------------- 05 个人科研资料（仅公开数据说明；个人文件需用户自行放入） ----------------
    ("个人科研资料", "ERA5-Land 数据说明",
     "05_Personal_Research/02_PF-CLM_Forcing/ERA5-Land_ECMWF_Overview.pdf",
     "https://www.ecmwf.int/sites/default/files/2022-12/UEF2020_Munoz_Sabater.pdf", "%PDF",
     "ECMWF / C3S (2020)", "ECMWF 官方介绍；数据集分辨率、变量、强迫与许可"),
    ("个人科研资料", "ERA5-Land 数据说明",
     "05_Personal_Research/02_PF-CLM_Forcing/ERA5-Land_ECMWF_Product_Page.html",
     "https://www.ecmwf.int/en/era5-land", "<!doc", "ECMWF 官方页面",
     "产品说明与更新时间"),
]


# Every item from the user's checklist, mapped to the relative paths that satisfy it.
# Items with an empty path list require subscription / personal files (see README).
CHECKLIST: list[tuple[str, str, list[str], str]] = [
    ("ParFlow + PF-CLM", "ParFlow User Manual",
     ["01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf"], ""),
    ("ParFlow + PF-CLM", "ParFlow Theory Manual",
     ["01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf",
      "03_Fundamental_Theory/Kuffour_ParFlow_v3.5.0_GMD_2020.pdf"],
     "模型方程见用户手册第 5 章；另附 GMD 耦合论文"),
    ("ParFlow + PF-CLM", "ParFlow Input Keys Reference",
     ["01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf",
      "01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip"],
     "手册输入键章节 + 源码 pf-keys/ YAML 定义"),
    ("ParFlow + PF-CLM", "ParFlow Python API Documentation",
     ["01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf",
      "01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip"],
     "手册 Python / Tutorials 章节 + pftools/python"),
    ("ParFlow + PF-CLM", "ParFlow Installation Guide",
     ["01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf",
      "01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip"],
     "手册 Installation Guides 章节 + CMake 配置"),
    ("ParFlow + PF-CLM", "ParFlow Release Notes",
     ["01_ParFlow_PF-CLM/ParFlow_RELEASE-NOTES.md"], ""),
    ("ParFlow + PF-CLM", "PF-CLM 相关说明",
     ["01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf",
      "01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip"],
     "手册 CLM 驱动输入/输出章节 + 源码 pfsimulator/clm"),
    ("ParFlow + PF-CLM", "ParFlow Examples / Benchmarks",
     ["01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip"], "源码 examples/ 与 test/"),
    ("ParFlow + PF-CLM", "ParFlow GitHub 文档及测试案例",
     ["01_ParFlow_PF-CLM/ParFlow_GitHub_master.zip"], "4500 个文件，含 docs/、test/、examples/"),

    ("其他数值模型", "MODFLOW 6 User Guide",
     ["02_Other_Numerical_Models/MODFLOW6/MODFLOW6_Documentation_latest.pdf",
      "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A56_XT3D_NPF.pdf"], ""),
    ("其他数值模型", "MODFLOW 6 Theory Guide",
     ["02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A55_GWF_Model.pdf",
      "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A57_Framework.pdf",
      "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A61_GWT.pdf",
      "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A59.pdf",
      "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A63.pdf"], ""),
    ("其他数值模型", "MODFLOW 6 Input/Output Guide",
     ["02_Other_Numerical_Models/MODFLOW6/MODFLOW6_Documentation_latest.pdf"], ""),
    ("其他数值模型", "MODFLOW 6 GWF / NPF / STO 文档",
     ["02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A55_GWF_Model.pdf",
      "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A56_XT3D_NPF.pdf",
      "02_Other_Numerical_Models/MODFLOW6/USGS_TM_6-A62_CSUB_Storage_Subsidence.pdf"], ""),
    ("其他数值模型", "MODFLOW 6 Benchmark",
     ["02_Other_Numerical_Models/MODFLOW6/modflow6-examples_master.zip",
      "02_Other_Numerical_Models/MODFLOW6/modflow6_develop.zip"], ""),
    ("其他数值模型", "PFLOTRAN User Guide",
     ["02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_User_Manual_LA-UR-15-20403.pdf"], ""),
    ("其他数值模型", "PFLOTRAN Theory Guide",
     ["02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Overview_Chapter.pdf",
      "02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Introduction_OSTI_1399303.pdf"], ""),
    ("其他数值模型", "PFLOTRAN Developer Guide",
     ["02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Source_main.zip"],
     "源码 docs/user_manual/ 含 developer_guide.tex 等手册源文件"),
    ("其他数值模型", "PFLOTRAN Examples / Benchmarks",
     ["02_Other_Numerical_Models/PFLOTRAN/PFLOTRAN_Source_main.zip"],
     "源码 example_problems/ 与 shortcourse/"),
    ("其他数值模型", "HydroGeoSphere Theory / Reference / Verification Manual",
     ["02_Other_Numerical_Models/HydroGeoSphere/HGS_Theory_Manual.pdf",
      "02_Other_Numerical_Models/HydroGeoSphere/HGS_Reference_Manual_v2992.pdf",
      "02_Other_Numerical_Models/HydroGeoSphere/HGS_Verification_Manual_v2898.pdf"],
     "Aquanty 版权，仅限个人研究"),
    ("其他数值模型", "OpenGeoSys User Guide / Tutorials / Benchmarks",
     ["02_Other_Numerical_Models/OpenGeoSys/OGS_Tutorial_Computational_Hydrology_III.pdf",
      "02_Other_Numerical_Models/OpenGeoSys/OGS_User_Guide_Portal.html"], ""),

    ("基础理论", "Richards Equation",
     ["03_Fundamental_Theory/Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf",
      "03_Fundamental_Theory/Jerabek_Hydraulic_Characteristics.pdf",
      "03_Fundamental_Theory/Kuffour_ParFlow_v3.5.0_GMD_2020.pdf"], ""),
    ("基础理论", "Darcy's Law",
     ["03_Fundamental_Theory/Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf"], ""),
    ("基础理论", "van Genuchten Model",
     ["03_Fundamental_Theory/Schaap_Soil_Hydraulic_Functions.pdf",
      "03_Fundamental_Theory/Jerabek_Hydraulic_Characteristics.pdf"], ""),
    ("基础理论", "Mualem Model",
     ["03_Fundamental_Theory/Schaap_Soil_Hydraulic_Functions.pdf"], ""),
    ("基础理论", "Brooks-Corey Model",
     ["03_Fundamental_Theory/Schaap_Soil_Hydraulic_Functions.pdf",
      "03_Fundamental_Theory/Jerabek_Hydraulic_Characteristics.pdf"], ""),
    ("基础理论", "Finite Difference / Volume / Element Methods",
     ["03_Fundamental_Theory/Ippisch_Numerical_Simulation_of_Transport_Processes_in_Porous_Media.pdf",
      "03_Fundamental_Theory/Matthies_PDEs_and_Numerical_Methods.pdf"], ""),
    ("基础理论", "Newton-Raphson / Multigrid Methods",
     ["03_Fundamental_Theory/Wesseling_Introduction_to_Multigrid_Methods.pdf",
      "03_Fundamental_Theory/Matthies_PDEs_and_Numerical_Methods.pdf"], ""),
    ("基础理论", "Surface-Subsurface Coupling",
     ["03_Fundamental_Theory/Kuffour_ParFlow_v3.5.0_GMD_2020.pdf",
      "01_ParFlow_PF-CLM/ParFlow_User_Manual_v3.15.0.pdf"], ""),

    ("代理模型与机器学习", "地下水代理模型代表论文",
     ["04_Surrogate_ML/ParFlow-ML_Wang_2021_Water.pdf",
      "04_Surrogate_ML/FSTR_Bennett_2024_JAMES.pdf",
      "04_Surrogate_ML/SURGIN_2509.13189.pdf"], ""),
    ("代理模型与机器学习", "FSTR / PredRNN 相关论文",
     ["04_Surrogate_ML/FSTR_Bennett_2024_JAMES.pdf",
      "04_Surrogate_ML/ParFlow-ML_Wang_2021_Water.pdf",
      "04_Surrogate_ML/PredRNN_2103.09504.pdf",
      "04_Surrogate_ML/ConvLSTM_1506.04214.pdf"], ""),
    ("代理模型与机器学习", "PredFormer 相关论文",
     ["04_Surrogate_ML/PredFormer_2410.04733.pdf"], ""),
    ("代理模型与机器学习", "Fourier Neural Operator / DeepONet",
     ["04_Surrogate_ML/FNO_2010.08895.pdf", "04_Surrogate_ML/DeepONet_1910.02924.pdf"], ""),
    ("代理模型与机器学习", "Physics-informed ML",
     ["04_Surrogate_ML/PINN_Raissi_1711.10561.pdf"], ""),
    ("代理模型与机器学习", "Zero-shot Transfer / Generalization",
     ["04_Surrogate_ML/SURGIN_2509.13189.pdf"], ""),
    ("代理模型与机器学习", "Error Propagation / Uncertainty Quantification",
     ["04_Surrogate_ML/SURGIN_2509.13189.pdf"], ""),

    ("个人科研资料", "ParFlow 输入配置文件", [], "放入 05_Personal_Research/01_ParFlow_Inputs/"),
    ("个人科研资料", "PF-CLM 驱动变量说明", [], "放入 05_Personal_Research/02_PF-CLM_Forcing/"),
    ("个人科研资料", "ERA5-Land 数据说明",
     ["05_Personal_Research/02_PF-CLM_Forcing/ERA5-Land_ECMWF_Overview.pdf",
      "05_Personal_Research/02_PF-CLM_Forcing/ERA5-Land_ECMWF_Product_Page.html"],
     "完整变量表另见 05_Personal_Research/README.md 中的 ECMWF 知识库链接"),
    ("个人科研资料", "静态水文地质属性说明", [], "放入 05_Personal_Research/03_Static_Hydrogeology/"),
    ("个人科研资料", "PredFormer 模型代码说明", [], "放入 05_Personal_Research/04_PredFormer_Code/"),
    ("个人科研资料", "模型权重和配置元数据", [], "放入 05_Personal_Research/05_Weights_Configs/"),
    ("个人科研资料", "实验记录和评估代码", [], "放入 05_Personal_Research/06_Experiments_Eval/"),
    ("个人科研资料", "自己的论文及科研笔记", [], "放入 05_Personal_Research/07_Papers_Notes/"),
]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def size_str(n: int) -> str:
    if n < 1024:
        return f"{n} B"
    if n < 1024 * 1024:
        return f"{n / 1024:.1f} KB"
    return f"{n / (1024 * 1024):.1f} MB"


def fetch(entry: tuple[str, str, str, str, str, str, str], force: bool = False) -> dict:
    section, item, rel, url, magic, version, note = entry
    target = ROOT / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".part")

    if target.exists() and not force:
        head = target.open("rb").read(16)
        ok = (not magic) or magic.encode() in head or (magic == "<!doc" and b"<!DOCTYPE html" in head.upper())
        if ok and target.stat().st_size > 100:
            return {"status": "cached", "relpath": rel, "bytes": target.stat().st_size,
                    "sha256": sha256(target), "url": url, "section": section, "item": item,
                    "version": version, "note": note}

    try:
        proc = subprocess.run(
            ["curl", "-fLsS", "--retry", "2", "--retry-delay", "1", "--max-time", "180",
             "-A", UA, "-o", str(tmp), url],
            capture_output=True, text=True, timeout=200,
        )
        if proc.returncode != 0:
            return {"status": "error", "relpath": rel, "url": url, "section": section,
                    "item": item, "version": version, "note": note,
                    "error": proc.stderr.strip()[:200]}
        data = tmp.open("rb").read(256)
        valid = True
        if magic == "%PDF":
            valid = data.startswith(b"%PDF")
        elif magic == "PK":
            valid = data.startswith(b"PK")
        elif magic == "<!doc":
            valid = b"<!doctype html" in data.lower() or b"<html" in data.lower()
        if not valid or tmp.stat().st_size < 100:
            head = data[:80].decode("utf-8", "replace").replace("\n", " ")
            tmp.unlink(missing_ok=True)
            return {"status": "invalid", "relpath": rel, "url": url, "section": section,
                    "item": item, "version": version, "note": note,
                    "error": f"unexpected content ({tmp.stat().st_size if tmp.exists() else 0} B): {head}"}
        tmp.replace(target)
        return {"status": "downloaded", "relpath": rel, "bytes": target.stat().st_size,
                "sha256": sha256(target), "url": url, "section": section, "item": item,
                "version": version, "note": note}
    except Exception as exc:  # noqa: BLE001
        tmp.unlink(missing_ok=True)
        return {"status": "error", "relpath": rel, "url": url, "section": section,
                "item": item, "version": version, "note": note, "error": str(exc)[:200]}


def write_outputs(records: list[dict]) -> None:
    fetched_at = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat(timespec="seconds")
    manifest = {
        "generated_at": fetched_at,
        "root": "agent-harness/corpus",
        "source_count": len(records),
        "ok_count": sum(1 for r in records if r["status"] in ("downloaded", "cached")),
        "sources": records,
    }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    lines = [
        "# 陆面过程科研资料库（Corpus）",
        "",
        f"生成时间：{fetched_at}　|　已下载：{manifest['ok_count']}/{manifest['source_count']} 个官方文件",
        "",
        "本目录以陆面过程（ParFlow / PF-CLM、ERA5-Land、基础理论、代理模型）为主线，"
        "地下水模型资料作为可插拔扩展层；供「标签数据库 + 更新通道」使用。",
        "每个文件的来源 URL、版本、获取时间、SHA-256 与许可说明见 [`manifest.json`](manifest.json)。",
        "重新校验/增量更新：`python scripts/fetch_sources.py`（只在文件缺失或内容异常时下载）。",
        "",
        "## 目录结构",
        "",
        "```text",
        "corpus/",
        "├── 01_ParFlow_PF-CLM/          # ParFlow 手册、发布说明、官方源码/算例/测试",
        "├── 02_Other_Numerical_Models/  # MODFLOW 6 / PFLOTRAN / HydroGeoSphere / OpenGeoSys",
        "├── 03_Fundamental_Theory/      # 基础方程、土壤水力模型、数值方法讲义与论文",
        "├── 04_Surrogate_ML/            # 代理模型、时空预测、神经算子与 UQ 论文",
        "├── 05_Personal_Research/       # 个人科研资料（需你自己放入，见该目录 README）",
        "├── scripts/fetch_sources.py    # 更新通道原型（URL 清单 + 校验和）",
        "├── manifest.json               # 溯源元数据",
        "└── README.md                   # 本文件",
        "```",
        "",
        "## 下载明细（按你的清单）",
        "",
        "| 清单项 | 本地文件 | 版本 / 说明 | 状态 |",
        "|---|---|---|---|",
    ]
    for r in records:
        status = "✅ 已下载" if r["status"] in ("downloaded", "cached") else f"⚠️ {r['status']}"
        nm = r.get("bytes")
        size = f"（{size_str(nm)}）" if nm else ""
        lines.append(f"| {r['item']} | `{r['relpath']}`{size} | {r['version']} | {status} |")

    ok_paths = {r["relpath"] for r in records if r["status"] in ("downloaded", "cached")}
    done = sum(1 for _s, _i, paths, _n in CHECKLIST if any(p in ok_paths for p in paths))
    lines += [
        "",
        f"## 清单逐项对照（{done}/{len(CHECKLIST)} 项已覆盖）",
        "",
        "| 分组 | 清单项 | 状态 | 说明 |",
        "|---|---|---|---|",
    ]
    for section, item, paths, note in CHECKLIST:
        hit = [p for p in paths if p in ok_paths]
        if hit:
            status = "✅ 已覆盖"
            desc = "、".join(f"`{Path(p).name}`" for p in hit[:3])
            if len(hit) > 3:
                desc += f" 等 {len(hit)} 个文件"
        else:
            status = "⬜ 未获取"
            desc = note
        lines.append(f"| {section} | {item} | {status} | {desc} |")

    lines += [
        "",
        "## 尚未自动获取的项目与原因",
        "",
        "- **van Genuchten (1980)、Mualem (1976)、Brooks & Corey (1964)、Darcy (1856)、Richards (1931) 原始论文**：",
        "  多数受版权保护，目录中已放入覆盖这些模型的大学公开讲义与课件；原始论文请通过学校/机构订阅获取。",
        "- **ERA5-Land 完整 50 变量表**：已下载 ECMWF 官方 Overview PDF 与产品页；",
        "  逐变量清单在 Confluence（返回 403），可在浏览器打开",
        "  `https://confluence.ecmwf.int/display/CKB/ERA5-Land%3A+data+documentation` 后另存 PDF。",
        "- **OpenGeoSys 在线 User Guide / Benchmarks 正文**：官网为前端动态渲染页面，",
        "  已保存入口页与官方 Springer 教程 PDF；需要离线全文可在浏览器逐页另存。",
        "- **05_Personal_Research 中的个人文件**：属于你本地/私有资料，无法从网络下载；",
        "  已建好目录和命名规范，直接把文件放进去即可。",
        "",
        "## 许可提醒",
        "",
        "- HydroGeoSphere 三本手册为 Aquanty Inc. 版权所有，**仅限个人研究使用，不得再分发**；",
        "  正式上线时请改为链接跳转或取得书面授权。",
        "- 其余文件为开放许可（USGS 公共领域 / CC BY / GNU / arXiv 开放获取），按要求署名即可。",
        "",
    ]
    README.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", action="store_true", help="only regenerate manifest/README")
    parser.add_argument("--force", action="store_true", help="re-download all files")
    args = parser.parse_args()

    if args.report:
        records = []
        for entry in SOURCES:
            section, item, rel, url, _magic, version, note = entry
            p = ROOT / rel
            records.append({
                "status": "cached" if p.exists() else "missing",
                "relpath": rel, "url": url, "section": section, "item": item,
                "version": version, "note": note,
                **({"bytes": p.stat().st_size, "sha256": sha256(p)} if p.exists() else {}),
            })
        write_outputs(records)
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            records = list(pool.map(lambda e: fetch(e, args.force), SOURCES))
        write_outputs(records)

    for r in records:
        mark = "OK  " if r["status"] in ("downloaded", "cached") else "FAIL"
        extra = size_str(r["bytes"]) if r.get("bytes") else r.get("error", "")
        print(f"{mark} [{r['status']:10}] {r['relpath']}  {extra}")
    ok = sum(1 for r in records if r["status"] in ("downloaded", "cached"))
    print(f"\nTotal: {ok}/{len(records)} ok")
    sys.exit(0 if ok == len(records) else 1)


if __name__ == "__main__":
    main()
