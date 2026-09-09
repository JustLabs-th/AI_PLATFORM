#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "run this installer with sudo" >&2
  exit 1
fi

BUNDLE_DIR="${1:-/tmp/jetson-edge-install-bundle}"

fail() { echo "ERROR: $*" >&2; exit 1; }
warn() { echo "WARNING: $*" >&2; }
step() { echo; echo "==> $*"; }

prepare_offline_apt() {
  systemctl mask --runtime packagekit.service >/dev/null 2>&1 || true
  systemctl stop packagekit.service apt-daily.service apt-daily-upgrade.service 2>/dev/null || true
  pkill -TERM -x packagekitd 2>/dev/null || true
  for attempt in {1..30}; do
    if ! pgrep -x packagekitd >/dev/null 2>&1 && \
       { ! command -v fuser >/dev/null 2>&1 || \
         ! fuser /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/lib/apt/lists/lock /var/cache/apt/archives/lock >/dev/null 2>&1; }; then
      return
    fi
    sleep 1
  done
  fail "APT lock is still held after 30 seconds"
}

[[ "$(uname -m)" == "aarch64" ]] || fail "expected aarch64, got $(uname -m)"
L4T_RELEASE="$(head -n1 /etc/nv_tegra_release)"
L4T_RELEASE="${L4T_RELEASE#\# }"
case "${L4T_RELEASE}" in
  'R36 (release), REVISION: 4.3'*) RUNTIME_FINGERPRINT='jetpack-6.1_l4t-36.4_deepstream-7.1.0_tensorrt-10.3_cuda-12.6' ;;
  'R36 (release), REVISION: 4.4'*) RUNTIME_FINGERPRINT='jetpack-6.2_l4t-36.4_deepstream-7.1.0_tensorrt-10.3_cuda-12.6' ;;
  *) fail "JetPack 6.1 or 6.2 / L4T 36.4.x is required; found ${L4T_RELEASE}" ;;
esac
python3 -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 10) else 1)' || fail "Python 3.10 is required"

for file in deepstream-7.1_arm64.deb edge-agent edge-engine-builder-jp62.tar.gz edge-agent.service SHA256SUMS; do
  [[ -e "${BUNDLE_DIR}/${file}" ]] || fail "missing bundle artifact: ${file}"
done

step "Verifying bundle checksums"
sed -i 's/\r$//' "${BUNDLE_DIR}/SHA256SUMS"
(cd "${BUNDLE_DIR}" && sha256sum -c SHA256SUMS)

step "Installing the internal Root CA when bundled"
if [[ -f "${BUNDLE_DIR}/srt-platform-root-ca.crt" ]]; then
  install -m 0644 "${BUNDLE_DIR}/srt-platform-root-ca.crt" /usr/local/share/ca-certificates/srt-platform-root-ca.crt
  update-ca-certificates
fi

step "Bootstrapping pip and offline DeepStream dependencies"
prepare_offline_apt
PIP_WHEEL="$(find "${BUNDLE_DIR}/jetson-stats" -maxdepth 1 -name 'pip-*.whl' -print -quit)"
[[ -n "${PIP_WHEEL}" ]] || fail "offline pip wheel is missing"
PYTHONPATH="${PIP_WHEEL}" python3 -m pip install \
  --root-user-action=ignore \
  --no-index \
  --find-links="${BUNDLE_DIR}/jetson-stats" \
  pip==25.3
DEEPSTREAM_WHEELS="${BUNDLE_DIR}/deepstream-python-wheels"
if [[ ! -d "${DEEPSTREAM_WHEELS}" ]]; then
  DEEPSTREAM_WHEELS=/tmp/deepstream-python-wheels
fi
[[ -d "${DEEPSTREAM_WHEELS}" ]] || fail "DeepStream Python wheelhouse is missing"
python3 -m pip install \
  --root-user-action=ignore \
  --no-index \
  --find-links="${DEEPSTREAM_WHEELS}" \
  'pyyaml>=6.0'

# Make the bundled Ubuntu packages available before installing DeepStream or
# its helper packages. The target has no network access.
RUNTIME_DEBS="${BUNDLE_DIR}/runtime-debs"
if [[ ! -d "${RUNTIME_DEBS}" ]]; then
  RUNTIME_DEBS=/tmp/jetson-edge-runtime-debs
fi
[[ -d "${RUNTIME_DEBS}" ]] || fail "offline native runtime .deb bundle is missing"
compgen -G "${RUNTIME_DEBS}/*.deb" >/dev/null || fail "offline native runtime .deb bundle is empty"
[[ -s "${RUNTIME_DEBS}/Packages.gz" ]] || fail "offline native runtime APT index is missing"
OFFLINE_SOURCE=/tmp/ai-edge-offline-runtime.list
printf 'deb [trusted=yes] file:%s ./\n' "${RUNTIME_DEBS}" >"${OFFLINE_SOURCE}"
apt-get -o Dir::Etc::sourcelist="${OFFLINE_SOURCE}" -o Dir::Etc::sourceparts='-' -o APT::Get::List-Cleanup='0' update

step "Installing bundled DeepStream prerequisites"
apt-get \
  -o Dir::Etc::sourcelist="${OFFLINE_SOURCE}" \
  -o Dir::Etc::sourceparts='-' \
  install -y "${BUNDLE_DIR}"/os-debs/*.deb

step "Installing DeepStream 7.1"
if ! dpkg-query -W deepstream-7.1 >/dev/null 2>&1; then
  apt-get \
    -o Dir::Etc::sourcelist="${OFFLINE_SOURCE}" \
    -o Dir::Etc::sourceparts='-' \
    install -y "${BUNDLE_DIR}/deepstream-7.1_arm64.deb"
fi
if [[ -x /opt/nvidia/deepstream/deepstream-7.1/install.sh ]]; then
  PIP_NO_INDEX=1 PIP_FIND_LINKS="${DEEPSTREAM_WHEELS}" \
    /opt/nvidia/deepstream/deepstream-7.1/install.sh
fi
ldconfig
command -v deepstream-app >/dev/null || fail "deepstream-app was not installed"
deepstream-app --version-all

step "Installing native runtime build dependencies"
apt-get \
  -o Dir::Etc::sourcelist="${OFFLINE_SOURCE}" \
  -o Dir::Etc::sourceparts='-' \
  install -y \
  "${BUNDLE_DIR}"/os-debs/*.deb \
  build-essential cmake pkg-config libjson-glib-dev \
  libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev \
  libgstreamer-plugins-bad1.0-dev gstreamer1.0-nice \
  python3-venv python3-pip
for package in \
  build-essential cmake pkg-config libjson-glib-dev \
  libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev \
  libgstreamer-plugins-bad1.0-dev gstreamer1.0-nice \
  python3-venv python3-pip; do
  dpkg-query -W -f='${Status}' "${package}" 2>/dev/null | grep -Fq 'install ok installed' || \
    fail "offline dependency was not installed: ${package}"
done
gst-inspect-1.0 nicesrc >/dev/null || fail "gstreamer1.0-nice is unavailable"

step "Installing jtop from the offline wheel bundle"
PYTHONPATH="${PIP_WHEEL}" python3 -m pip install \
  --root-user-action=ignore \
  --no-index \
  --find-links="${BUNDLE_DIR}/jetson-stats" \
  jetson-stats==7.2.0
jtop --install-service
systemctl enable --now jtop.service

step "Building and installing the DeepStream Single-ingest runtime"
RUNTIME_BUILD=/tmp/ai-edge-runtime-build
[[ "${RUNTIME_BUILD}" == /tmp/ai-edge-runtime-build ]] || fail "unsafe runtime build path"
rm -rf -- "${RUNTIME_BUILD}"
cmake -S "${BUNDLE_DIR}/deepstream-runtime" -B "${RUNTIME_BUILD}" -DCMAKE_BUILD_TYPE=Release
cmake --build "${RUNTIME_BUILD}" -j2
cmake --install "${RUNTIME_BUILD}"
ldconfig
command -v ai-edge-ingest-manager >/dev/null || fail "native ingest manager was not installed"

step "Installing Edge Agent"
install -d -m 0700 /var/lib/edge-agent /var/lib/edge-agent/models /var/lib/edge-agent/runtimes
install -d -m 0755 /etc/edge-agent
if [[ -x /usr/local/bin/edge-agent ]]; then
  cp -a /usr/local/bin/edge-agent "/usr/local/bin/edge-agent.previous.$(date +%Y%m%d%H%M%S)"
fi
install -m 0755 "${BUNDLE_DIR}/edge-agent" /usr/local/bin/edge-agent
install -m 0644 "${BUNDLE_DIR}/edge-agent.service" /etc/systemd/system/edge-agent.service

ENV_FILE=/etc/edge-agent/edge-agent.env
if [[ ! -f "${ENV_FILE}" ]]; then
  WEB_PASSWORD="$(openssl rand -hex 16)"
  {
    printf 'WEB_USERNAME=edge\n'
    printf 'WEB_PASSWORD=%s\n' "${WEB_PASSWORD}"
    printf 'WEB_PORT=9090\n'
    printf 'SINGLE_INGEST_V2=true\n'
    printf 'INGEST_MANAGER_BINARY=/usr/local/bin/ai-edge-ingest-manager\n'
    printf 'DEEPSTREAM_RUNTIME_FINGERPRINT=%s\n' "${RUNTIME_FINGERPRINT}"
    printf 'ENGINE_BUILDER_PYTHON=/opt/ai-edge-engine-builder/bin/python3\n'
    printf 'LD_LIBRARY_PATH=/opt/ai-edge-engine-builder/lib/python3.10/site-packages/nvidia/cusparselt/lib:/usr/local/cuda/lib64:/opt/nvidia/deepstream/deepstream/lib\n'
  } >"${ENV_FILE}"
  chmod 0600 "${ENV_FILE}"
  printf '%s' "${WEB_PASSWORD}" >/var/lib/edge-agent/initial-web-password
  chmod 0600 /var/lib/edge-agent/initial-web-password
fi

systemctl daemon-reload
systemctl enable --now edge-agent.service

step "Installing the offline TensorRT engine builder"
ENGINE_BUNDLE=/tmp/edge-engine-builder-jp62
[[ "${ENGINE_BUNDLE}" == /tmp/edge-engine-builder-jp62 ]] || fail "unsafe engine bundle path"
rm -rf -- "${ENGINE_BUNDLE}"
mkdir -p "${ENGINE_BUNDLE}"
tar -xzf "${BUNDLE_DIR}/edge-engine-builder-jp62.tar.gz" -C "${ENGINE_BUNDLE}"
chmod 0755 "${ENGINE_BUNDLE}/install-edge-engine-builder-jp62.sh"
"${ENGINE_BUNDLE}/install-edge-engine-builder-jp62.sh" "${ENGINE_BUNDLE}"

step "Final health checks"
systemctl is-active --quiet edge-agent.service || fail "edge-agent is not active"
systemctl is-active --quiet jtop.service || fail "jtop is not active"
set -a
. "${ENV_FILE}"
set +a
: "${WEB_PORT:=9090}"
if [[ -n "${WEB_USERNAME:-}" && -n "${WEB_PASSWORD:-}" ]]; then
  curl --fail --silent --show-error --max-time 5 \
    --user "${WEB_USERNAME}:${WEB_PASSWORD}" \
    "http://127.0.0.1:${WEB_PORT}/api/status" >/dev/null || \
    fail "Edge local health endpoint failed"
else
  # An env file written by an older installer may predate WEB_USERNAME /
  # WEB_PASSWORD. Do not abort a working upgrade over missing check
  # credentials: a 401 still proves the server is up and serving.
  warn "WEB_USERNAME/WEB_PASSWORD not set in ${ENV_FILE}; running an unauthenticated liveness check"
  code="$(curl --silent --show-error --max-time 5 -o /dev/null -w '%{http_code}' \
    "http://127.0.0.1:${WEB_PORT}/api/status" || true)"
  case "${code}" in
    200|401) : ;;
    *) fail "Edge local health endpoint failed (HTTP ${code:-no response})" ;;
  esac
fi
systemctl unmask --runtime packagekit.service >/dev/null 2>&1 || true

echo
echo "INSTALLATION COMPLETE"
echo "Edge Agent: $(systemctl is-active edge-agent.service)"
echo "jtop:       $(systemctl is-active jtop.service)"
echo "DeepStream: $(deepstream-app --version 2>&1 | tail -n1)"
echo "Local UI credentials: edge / $(cat /var/lib/edge-agent/initial-web-password 2>/dev/null || echo '<existing password preserved>')"
echo "Log out and reconnect SSH before running jtop."
