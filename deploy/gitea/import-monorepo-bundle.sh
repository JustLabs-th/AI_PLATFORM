#!/usr/bin/env bash
set -euo pipefail

gitea_container="${GITEA_CONTAINER:-gitea}"
admin_user="${GITEA_ADMIN_USER:-015298}"
owner="${GITEA_REPO_OWNER:-Sumitomorubber_Thailand}"
repo="${GITEA_REPO_NAME:-AI_PLATFORM}"
api="${GITEA_API_URL:-https://git.digitaltransformation-fa.srt/api/v1}"
bundle="${1:-/tmp/AI_PLATFORM.bundle}"
token_name="codex-monorepo-import-$(date +%s)"
work_dir="$(mktemp -d)"
askpass="${work_dir}/askpass.sh"
token=""

cleanup() {
  if [[ -n "${token}" ]]; then
    curl --silent --show-error --output /dev/null --request DELETE \
      --header "Authorization: token ${token}" \
      "${api}/users/${admin_user}/tokens/${token_name}" || true
  fi
  rm -rf -- "${work_dir}"
}
trap cleanup EXIT

test -f "${bundle}"
token="$(docker exec --user git "${gitea_container}" gitea admin user generate-access-token \
  --username "${admin_user}" --token-name "${token_name}" \
  --scopes 'write:repository,write:user' --raw)"

git clone --quiet --bare "${bundle}" "${work_dir}/repo.git"
cat >"${askpass}" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  *Username*) printf '%s\n' 'token' ;;
  *) printf '%s\n' "${GITEA_IMPORT_TOKEN}" ;;
esac
EOF
chmod 0700 "${askpass}"

git -C "${work_dir}/repo.git" remote set-url origin "https://git.digitaltransformation-fa.srt/${owner}/${repo}.git"
GIT_ASKPASS="${askpass}" GIT_TERMINAL_PROMPT=0 GITEA_IMPORT_TOKEN="${token}" \
  git -C "${work_dir}/repo.git" push origin 'refs/heads/*:refs/heads/*'

if git -C "${work_dir}/repo.git" show-ref --tags --quiet; then
  GIT_ASKPASS="${askpass}" GIT_TERMINAL_PROMPT=0 GITEA_IMPORT_TOKEN="${token}" \
    git -C "${work_dir}/repo.git" push origin --tags
fi

http_code="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
  --request PATCH \
  --header "Authorization: token ${token}" \
  --header 'Content-Type: application/json' \
  --data '{"default_branch":"master","private":true}' \
  "${api}/repos/${owner}/${repo}")"
test "${http_code}" = "200"

echo "Imported committed branches into ${owner}/${repo}; default branch is master."
