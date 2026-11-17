#!/usr/bin/env bash
# Offline VNC for a Jetson Edge (JetPack 6 / Ubuntu 22.04 jammy, arm64), the
# same setup as edge-8gb-tl5: x11vnc shares the real desktop of the Edge user,
# who is logged in automatically by GDM, on port 5901.
#
#   sudo bash install-vnc.sh <deb-dir> [user]
#
# <deb-dir> holds x11vnc_0.9.16-8, tk_8.6.11+1build2 and tk8.6_8.6.12-1build1
# (arm64, from ports.ubuntu.com; JetPack images already carry the libraries).
# Re-running is safe: packages, auto-login and the service are left as they
# are, and an existing VNC password is kept.
set -Eeuo pipefail

DEB_DIR="${1:?usage: sudo bash install-vnc.sh <deb-dir> [user]}"
VNC_USER="${2:-edge}"
VNC_PORT=5901

[[ "${EUID}" -eq 0 ]] || { echo "run with sudo" >&2; exit 1; }
id "${VNC_USER}" >/dev/null 2>&1 || { echo "no such user: ${VNC_USER}" >&2; exit 1; }
user_home="$(getent passwd "${VNC_USER}" | cut -d: -f6)"
user_group="$(id -gn "${VNC_USER}")"

echo "==> VNC packages"
if dpkg -s x11vnc >/dev/null 2>&1; then
  echo "x11vnc already installed"
else
  shopt -s nullglob
  debs=("${DEB_DIR}"/tk8.6_*_arm64.deb "${DEB_DIR}"/tk_*_arm64.deb "${DEB_DIR}"/x11vnc_*_arm64.deb)
  [[ ${#debs[@]} -eq 3 ]] || { echo "expected 3 .deb files in ${DEB_DIR}" >&2; exit 1; }
  dpkg -i "${debs[@]}"
fi

echo "==> GDM auto-login for ${VNC_USER}"
conf=/etc/gdm3/custom.conf
[[ -f "${conf}" ]] || printf '[daemon]\n' >"${conf}"
if ! grep -q '^\[daemon\]' "${conf}"; then
  printf '[daemon]\n' | cat - "${conf}" >"${conf}.new" && mv "${conf}.new" "${conf}"
fi
[[ -f "${conf}.bak-vnc" ]] || cp -p "${conf}" "${conf}.bak-vnc"
awk -v u="${VNC_USER}" '
  /^#?[[:space:]]*AutomaticLogin(Enable)?[[:space:]]*=/ { next }
  { print }
  /^\[daemon\]/ { print "AutomaticLoginEnable=True"; print "AutomaticLogin=" u }
' "${conf}" >"${conf}.new"
install -m 0644 "${conf}.new" "${conf}" && rm -f "${conf}.new"

echo "==> VNC password"
pass_file="${user_home}/.vnc/x11vnc.pass"
install -d -m 0700 -o "${VNC_USER}" -g "${user_group}" "${user_home}/.vnc"
if [[ -s "${pass_file}" ]]; then
  echo "keeping the existing ${pass_file}"
else
  # VNC authentication uses at most 8 characters.
  password="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 8)"
  x11vnc -storepasswd "${password}" "${pass_file}" >/dev/null
  chown "${VNC_USER}:${user_group}" "${pass_file}"
  chmod 0600 "${pass_file}"
  install -d -m 0700 /var/lib/edge-agent
  printf '%s' "${password}" >/var/lib/edge-agent/initial-vnc-password
  chmod 0600 /var/lib/edge-agent/initial-vnc-password
  echo "VNC password (also in /var/lib/edge-agent/initial-vnc-password): ${password}"
fi

# An earlier version resized the screen with xrandr at login. GNOME keeps its
# 640x480 monitor, so the desktop stayed small inside a black 1920x1080 frame.
rm -f /usr/local/bin/edge-headless-resolution /etc/xdg/autostart/edge-headless-resolution.desktop

echo "==> x11vnc service"
# WAIT:cmd=FINDDISPLAY + -auth guess find the user's own X display and
# Xauthority, so the unit needs no display number or uid and simply waits
# until the auto-login session is up.
cat >/etc/systemd/system/x11vnc.service <<EOF
[Unit]
Description=x11vnc sharing the ${VNC_USER} desktop on port ${VNC_PORT}
After=display-manager.service

[Service]
Type=simple
User=${VNC_USER}
Environment=HOME=${user_home}
ExecStart=/usr/bin/x11vnc -display WAIT:cmd=FINDDISPLAY -auth guess -rfbauth ${pass_file} -rfbport ${VNC_PORT} -forever -shared -noxdamage -repeat
Restart=on-failure
RestartSec=3

[Install]
WantedBy=graphical.target
EOF
systemctl daemon-reload
systemctl enable x11vnc.service >/dev/null
systemctl restart x11vnc.service

echo "VNC ready on port ${VNC_PORT} once ${VNC_USER} is logged in to the desktop."
echo "Auto-login takes effect at the next boot (or: sudo systemctl restart gdm3, which ends the current desktop session)."
