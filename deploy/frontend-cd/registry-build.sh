#!/usr/bin/env bash
set -euo pipefail

registry_prefix="registry.dxfa.srt/sumitomorubber_thailand/ai-frontend:"
read -r image
case "${image}" in
  "${registry_prefix}"[0-9a-f][0-9a-f]*) ;;
  *) echo "Rejected image reference" >&2; exit 2 ;;
esac

work_dir="$(mktemp -d)"
cleanup() { rm -rf -- "${work_dir}"; }
trap cleanup EXIT

archive="${work_dir}/source.tar.gz"
cat >"${archive}"
while IFS= read -r member; do
  case "${member}" in
    frontend|frontend/*) ;;
    *) echo "Rejected archive member" >&2; exit 2 ;;
  esac
done < <(tar -tzf "${archive}")
tar -xzf "${archive}" -C "${work_dir}" --no-same-owner --no-same-permissions
rm -f -- "${archive}"
test -f "${work_dir}/frontend/Dockerfile"
test -f "${work_dir}/frontend/package-lock.json"

docker build \
  --build-arg NEXT_PUBLIC_AI_API_BASE_URL=https://ai.dxfa.srt/api/ai \
  --label "org.opencontainers.image.revision=${image##*:}" \
  --tag "${image}" \
  "${work_dir}/frontend"
docker push "${image}"
echo "Published ${image}"
