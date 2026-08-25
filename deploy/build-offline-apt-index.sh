#!/usr/bin/env bash
set -euo pipefail

repo_dir="${1:-/repo}"
packages_file="${repo_dir}/Packages"
temporary_file="${packages_file}.tmp"

: >"${temporary_file}"
for deb in "${repo_dir}"/*.deb; do
  dpkg-deb --field "${deb}" >>"${temporary_file}"
  printf 'Filename: ./%s\n' "$(basename "${deb}")" >>"${temporary_file}"
  printf 'Size: %s\n' "$(stat -c %s "${deb}")" >>"${temporary_file}"
  printf 'SHA256: %s\n\n' "$(sha256sum "${deb}" | awk '{print $1}')" >>"${temporary_file}"
done

mv "${temporary_file}" "${packages_file}"
gzip -9 -c "${packages_file}" >"${packages_file}.gz"
echo "Indexed $(find "${repo_dir}" -maxdepth 1 -name '*.deb' | wc -l) packages."
