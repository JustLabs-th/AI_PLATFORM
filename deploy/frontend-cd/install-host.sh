#!/usr/bin/env bash
set -euo pipefail

role="${1:?role must be registry or frontend}"
home_dir="${HOME}"
ssh_dir="${home_dir}/.ssh"
authorized_keys="${ssh_dir}/authorized_keys"

case "${role}" in
  registry)
    install_dir="${home_dir}/ai-frontend-build"
    script_source="/tmp/registry-build.sh"
    script_target="${install_dir}/registry-build.sh"
    public_key_file="/tmp/frontend-registry-build-key.pub"
    ;;
  frontend)
    install_dir="${home_dir}/ai-frontend-cd"
    script_source="/tmp/frontend-deploy.sh"
    script_target="${install_dir}/frontend-deploy.sh"
    public_key_file="/tmp/frontend-deploy-key.pub"
    ;;
  *) echo "Unknown role" >&2; exit 2 ;;
esac

install -d -m 0700 "${install_dir}" "${ssh_dir}"
sed -i 's/\r$//' "${script_source}"
install -m 0700 "${script_source}" "${script_target}"
bash -n "${script_target}"

if [[ "${role}" == "frontend" ]]; then
  install -m 0600 /tmp/docker-compose.yml "${install_dir}/docker-compose.yml"
fi

touch "${authorized_keys}"
chmod 0600 "${authorized_keys}"
public_key="$(tr -d '\r\n' <"${public_key_file}")"
key_material="$(awk '{print $2}' <<<"${public_key}")"
if ! grep -Fq "${key_material}" "${authorized_keys}"; then
  printf 'restrict,command="%s" %s\n' "${script_target}" "${public_key}" >>"${authorized_keys}"
fi

rm -f -- "${script_source}" "${public_key_file}"
if [[ "${role}" == "frontend" ]]; then rm -f -- /tmp/docker-compose.yml; fi
echo "Installed ${role} forced-command endpoint."
