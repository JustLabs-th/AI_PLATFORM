#!/usr/bin/env bash
set -euo pipefail

gitea_container="${GITEA_CONTAINER:-gitea}"
admin_user="${GITEA_ADMIN_USER:-015298}"
owner="${GITEA_REPO_OWNER:-Sumitomorubber_Thailand}"
repo="${GITEA_REPO_NAME:-AI_PLATFORM}"
api="${GITEA_API_URL:-https://git.dxfa.srt/api/v1}"
token_name="frontend-cd-secrets-$(date +%s)"
token=""
work_dir="$(mktemp -d)"

cleanup() {
  if [[ -n "${token}" ]]; then
    curl --silent --show-error --output /dev/null --request DELETE \
      --header "Authorization: token ${token}" \
      "${api}/users/${admin_user}/tokens/${token_name}" || true
  fi
  find "${work_dir}" -type f -exec shred -u {} + 2>/dev/null || rm -rf -- "${work_dir}"
  rm -rf -- "${work_dir}"
}
trap cleanup EXIT

install -m 0600 /tmp/frontend-registry-build-key "${work_dir}/registry-key"
install -m 0600 /tmp/frontend-deploy-key "${work_dir}/deploy-key"
ssh-keyscan -T 10 192.168.100.24 192.168.100.6 2>/dev/null >"${work_dir}/known-hosts"
test -s "${work_dir}/known-hosts"

token="$(docker exec --user git "${gitea_container}" gitea admin user generate-access-token \
  --username "${admin_user}" --token-name "${token_name}" \
  --scopes 'write:repository,write:user' --raw)"

put_secret() {
  local name="$1" source="$2" body code
  body="${work_dir}/${name}.json"
  python3 - "${source}" "${body}" <<'PY'
import json, pathlib, sys
source, target = map(pathlib.Path, sys.argv[1:])
target.write_text(json.dumps({"data": source.read_text(), "description": "Managed by frontend CD bootstrap"}))
PY
  code="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
    --request PUT --header "Authorization: token ${token}" \
    --header 'Content-Type: application/json' --data-binary "@${body}" \
    "${api}/repos/${owner}/${repo}/actions/secrets/${name}")"
  [[ "${code}" == "201" || "${code}" == "204" ]]
}

put_secret FRONTEND_REGISTRY_BUILD_SSH_KEY "${work_dir}/registry-key"
put_secret FRONTEND_DEPLOY_SSH_KEY "${work_dir}/deploy-key"
put_secret FRONTEND_CD_KNOWN_HOSTS "${work_dir}/known-hosts"

rm -f -- /tmp/frontend-registry-build-key /tmp/frontend-deploy-key
echo "Configured three repository Actions secrets for Frontend CD."
