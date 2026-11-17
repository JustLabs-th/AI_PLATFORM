#!/usr/bin/env bash
set -euo pipefail

gitea_container="${GITEA_CONTAINER:-gitea}"
admin_user="${GITEA_ADMIN_USER:-015298}"
owner="${GITEA_REPO_OWNER:-Sumitomorubber_Thailand}"
old_name="${GITEA_OLD_REPO:-AI_PLATFORM_FRONTEND}"
new_name="${GITEA_NEW_REPO:-AI_PLATFORM}"
api="${GITEA_API_URL:-https://git.digitaltransformation-fa.srt/api/v1}"
token_name="codex-monorepo-bootstrap-$(date +%s)"
response_file="$(mktemp)"
token=""

cleanup() {
  if [[ -n "${token}" ]]; then
    curl --silent --show-error --output /dev/null --request DELETE \
      --header "Authorization: token ${token}" \
      "${api}/users/${admin_user}/tokens/${token_name}" || true
  fi
  rm -f -- "${response_file}"
}
trap cleanup EXIT

token="$(docker exec --user git "${gitea_container}" gitea admin user generate-access-token \
  --username "${admin_user}" --token-name "${token_name}" \
  --scopes 'write:repository,write:user' --raw)"

http_code="$(curl --silent --show-error --output "${response_file}" --write-out '%{http_code}' \
  --request PATCH \
  --header "Authorization: token ${token}" \
  --header 'Content-Type: application/json' \
  --data "{\"name\":\"${new_name}\",\"private\":true}" \
  "${api}/repos/${owner}/${old_name}")"

if [[ "${http_code}" != "200" ]]; then
  echo "Gitea repository update failed with HTTP ${http_code}" >&2
  sed -E 's/"(token|password)"[[:space:]]*:[[:space:]]*"[^"]*"/"\1":"[REDACTED]"/g' "${response_file}" >&2
  exit 1
fi

if ! grep -q '"name":"'"${new_name}"'"' "${response_file}" || ! grep -q '"private":true' "${response_file}"; then
  echo 'Gitea returned an unexpected repository state.' >&2
  exit 1
fi

echo "Repository ready: ${owner}/${new_name} (private=true)"
