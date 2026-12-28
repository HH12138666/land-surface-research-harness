#!/usr/bin/env bash
# Build ParFlow/PF-CLM from the archived source in the mounted workspace.
# Invoked by model_compile through PARFLOW_BUILD_COMMAND; all paths are
# container paths produced by PARFLOW_DOCKER_WORKSPACE mapping.
set -euo pipefail

source_dir="${1:?usage: pf-build.sh SOURCE BUILD INSTALL [JOBS]}"
build_dir="${2:?missing build dir}"
install_dir="${3:?missing install dir}"
jobs="${4:-2}"

mkdir -p "$build_dir"
arch=$(dpkg-architecture -qDEB_HOST_MULTIARCH)

# `cmake --install` pip-installs the ParFlow Python package into py-env.
# Use the reachable mirror (also set as PIP_INDEX_URL in the image).
export PIP_INDEX_URL="${PIP_INDEX_URL:-https://mirrors.aliyun.com/pypi/simple/}"

cmake -S "$source_dir" -B "$build_dir" \
  -DCMAKE_BUILD_TYPE=Release \
  -DPARFLOW_HAVE_CLM=ON \
  -DPARFLOW_AMPS_LAYER=mpi1 \
  -DPARFLOW_AMPS_SEQUENTIAL_IO=TRUE \
  -DPARFLOW_ENABLE_HDF5=TRUE \
  -DPARFLOW_ENABLE_HYPRE=TRUE -DHYPRE_ROOT="${PARFLOW_DEP_DIR}" \
  -DPARFLOW_ENABLE_SILO=TRUE -DSILO_ROOT="${PARFLOW_DEP_DIR}" \
  -DPARFLOW_ENABLE_NETCDF=TRUE \
    -DNETCDF_DIR="${PARFLOW_DEP_DIR}" -DNETCDF_Fortran_ROOT="${PARFLOW_DEP_DIR}" \
  -DPARFLOW_ENABLE_PYTHON=TRUE \
  -DPARFLOW_ENABLE_TIMING=TRUE \
  -DCURL_LIBRARY="/usr/lib/${arch}/libcurl.so.4" \
  -DCMAKE_INSTALL_PREFIX="$install_dir"

cmake --build "$build_dir" -j"$jobs"
# Installs bin/parflow, bin/pfpython and the py-env virtualenv that pf-run.sh needs.
cmake --install "$build_dir"
