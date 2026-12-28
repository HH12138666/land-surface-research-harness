#!/usr/bin/env bash
# Run a ParFlow case in the toolchain container.
# Invoked by model_run through PARFLOW_RUN_COMMAND:
#   pf-run.sh <parflow-executable> <input> [install-dir]   (all container paths)
#
# ParFlow 3.15 takes Python (.py) or TCL (.tcl) driver scripts, not the legacy
# `.pf` prefix files. pfpython/tclsh resolve the installed ParFlow tools through
# PARFLOW_DIR and PATH derived from the executable recorded by model_compile.
set -euo pipefail

exe="${1:?usage: pf-run.sh EXECUTABLE INPUT [INSTALL_DIR]}"
input="${2:?missing input}"
install_dir="${3:-}"

bindir=$(dirname "$exe")
# {install} comes from the successful build record, so it always points at the
# install tree containing bin/pfpython and py-env even if findExecutable found a
# different parflow binary inside the build tree.
export PARFLOW_DIR="${install_dir:-$(dirname "$bindir")}"
export PATH="${PARFLOW_DIR}/bin:${bindir}:${PATH}"
export PYTHONPATH="${PARFLOW_DIR}/python:${PYTHONPATH:-}"

workdir=$(dirname "$input")
script=$(basename "$input")
cd "$workdir"

case "${script##*.}" in
  py)  pfpython "$script" ;;
  tcl) tclsh "$script" ;;
  pf)  "$exe" "${script%.pf}" ;;
  *)   echo "Unsupported ParFlow input: $script (expected .py, .tcl or .pf)" >&2; exit 2 ;;
esac
