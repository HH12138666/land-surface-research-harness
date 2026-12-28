# Reproducible Linux toolchain for ParFlow 3.15 / PF-CLM.
#
# Dependency versions and build flags are taken from the official
# parflow/parflow Dockerfile (v3.15.0, ubuntu:22.04). Unlike that image this
# one is a TOOLCHAIN only: it does not clone or compile ParFlow. The harness
# compiles the archived, checksummed source in the mounted workspace through
# model_compile, so the build is tied to the corpus version, not to upstream
# master at image-build time.
#
#   docker build -f docker/Dockerfile -t lsp-harness/parflow-toolchain:3.15 docker

FROM ubuntu:22.04
LABEL org.opencontainers.image.title="land-surface-research-harness parflow toolchain"
LABEL org.opencontainers.image.description="CMake/MPI/Fortran/Hypre/Silo/NetCDF/CLM toolchain for ParFlow 3.15"

ENV DEBIAN_FRONTEND=noninteractive

# Retry transient 502s from archive.ubuntu.com (a single failed .deb used to
# abort the whole layer). Do not switch to a CN mirror here: the build container
# has no access to the host's HTTP proxy, so those mirrors are far slower.
RUN apt-get -o Acquire::Retries=5 update && \
    apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
        build-essential \
        cmake \
        gfortran \
        git \
        wget \
        curl \
        ca-certificates \
        dpkg-dev \
        libopenblas-dev \
        liblapack-dev \
        openmpi-bin \
        libopenmpi-dev \
        libhdf5-openmpi-dev \
        libhdf5-openmpi-103 \
        libcurl4 \
        libxml2 \
        libxml2-dev \
        tcl-dev \
        tk-dev \
        python3 \
        python3-pip \
        python3-venv \
        tzdata && \
    ln -fs /usr/share/zoneinfo/Etc/UTC /etc/localtime && \
    rm -rf /var/lib/apt/lists/*

ENV PARFLOW_DEP_DIR=/opt/parflow-deps
# OpenMPI as root inside a container needs these flags for the test/runtime scripts.
ENV PARFLOW_MPIEXEC_EXTRA_FLAGS="--mca mpi_yield_when_idle 1 --oversubscribe --allow-run-as-root"
ENV HWLOC_HIDE_ERRORS=2

WORKDIR /opt/src

# --- NetCDF-C 4.9.0 (parallel HDF5 from Ubuntu) ---
RUN wget -q https://github.com/Unidata/netcdf-c/archive/v4.9.0.tar.gz && \
    tar -xf v4.9.0.tar.gz && \
    cd netcdf-c-4.9.0 && \
    arch=$(dpkg-architecture -qDEB_HOST_MULTIARCH) && \
    CC=mpicc CPPFLAGS=-I/usr/include/hdf5/openmpi LDFLAGS=-L/usr/lib/$arch/hdf5/openmpi \
      ./configure --prefix=${PARFLOW_DEP_DIR} && \
    make && make install && \
    cd .. && rm -fr netcdf-c-4.9.0 v4.9.0.tar.gz

# --- NetCDF-Fortran 4.5.4 ---
RUN wget -q https://github.com/Unidata/netcdf-fortran/archive/v4.5.4.tar.gz && \
    tar -xf v4.5.4.tar.gz && \
    cd netcdf-fortran-4.5.4 && \
    CC=mpicc FC=mpifort CPPFLAGS=-I${PARFLOW_DEP_DIR}/include LDFLAGS=-L${PARFLOW_DEP_DIR}/lib \
      ./configure --prefix=${PARFLOW_DEP_DIR} && \
    make && make install && \
    cd .. && rm -fr netcdf-fortran-4.5.4 v4.5.4.tar.gz

# --- Silo 4.12.0 ---
RUN wget -q https://github.com/LLNL/Silo/archive/refs/tags/4.12.0.tar.gz && \
    tar -xf 4.12.0.tar.gz && \
    cd Silo-4.12.0 && \
    ./configure --disable-silex --disable-hzip --disable-fpzip --enable-shared=yes \
      --prefix=${PARFLOW_DEP_DIR} && \
    make install && \
    cd .. && rm -fr Silo-4.12.0 4.12.0.tar.gz

# --- Hypre 2.33.0 ---
RUN wget -q https://github.com/hypre-space/hypre/archive/v2.33.0.tar.gz && \
    tar -xf v2.33.0.tar.gz && \
    cd hypre-2.33.0/src && \
    ./configure --prefix=${PARFLOW_DEP_DIR} --with-MPI && \
    make install && \
    cd ../.. && rm -fr hypre-2.33.0 v2.33.0.tar.gz

COPY pf-build.sh pf-run.sh /opt/bin/
RUN chmod +x /opt/bin/pf-build.sh /opt/bin/pf-run.sh

WORKDIR /workspace
CMD ["/bin/bash"]
