#!/usr/bin/env bash
# Creates the `ai-platform` OIDC client in Keycloak realm `srt` (ADR 011, deploy/KEYCLOAK_SSO.md).
# Run it ON the Keycloak host (192.168.100.3) as a user who can use docker:
#
#   scp deploy/keycloak/ai-platform-client.json deploy/keycloak/create-client.sh jmagent@192.168.100.3:/tmp/
#   ssh -t jmagent@192.168.100.3 'bash /tmp/create-client.sh /tmp/ai-platform-client.json'
#
# The admin user and password are typed by the person running it (kcadm prompts for the password);
# nothing is read from the container environment. The generated client secret is printed once to this
# terminal and is not written anywhere. It does not change any other client or realm setting.
set -euo pipefail

JSON="${1:?usage: create-client.sh <client.json>}"
CONTAINER="${KEYCLOAK_CONTAINER:-llm-gateway-keycloak-1}"
SERVER="${KC_SERVER:-http://192.168.100.3:8081/auth}" # Keycloak binds to the host LAN IP, not loopback
ADMIN_REALM="${KC_ADMIN_REALM:-master}"
REALM="${KC_TARGET_REALM:-srt}"
ROLE="${KC_REQUIRED_ROLE:-tianyan}"
KCADM=(docker exec -i "$CONTAINER" /opt/keycloak/bin/kcadm.sh)
REMOTE_JSON="/tmp/ai-platform-client.json"

cleanup() {
  # Drop the cached admin token and the copied file from the container.
  docker exec "$CONTAINER" sh -c "rm -f $REMOTE_JSON /root/.keycloak/kcadm.config" >/dev/null 2>&1 || true
}
trap cleanup EXIT

[ -f "$JSON" ] || { echo "client file not found: $JSON" >&2; exit 1; }
docker inspect "$CONTAINER" >/dev/null 2>&1 || { echo "container $CONTAINER not found" >&2; exit 1; }

read -rp "Keycloak admin user (realm $ADMIN_REALM): " ADMIN_USER
docker exec -it "$CONTAINER" /opt/keycloak/bin/kcadm.sh config credentials \
  --server "$SERVER" --realm "$ADMIN_REALM" --user "$ADMIN_USER"

CLIENT_ID="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["clientId"])' "$JSON")"

echo "-- checking realm $REALM"
"${KCADM[@]}" get "realms/$REALM" --fields realm >/dev/null || { echo "realm $REALM not reachable" >&2; exit 1; }

echo "-- checking realm role $ROLE exists"
"${KCADM[@]}" get "roles/$ROLE" -r "$REALM" --fields name >/dev/null || { echo "realm role $ROLE not found in $REALM" >&2; exit 1; }

echo "-- checking client $CLIENT_ID does not exist yet"
EXISTING="$("${KCADM[@]}" get clients -r "$REALM" -q "clientId=$CLIENT_ID" --fields id --format csv --noquotes)"
if [ -n "$EXISTING" ]; then
  echo "client $CLIENT_ID already exists in realm $REALM (id $EXISTING); nothing changed." >&2
  exit 1
fi

docker cp "$JSON" "$CONTAINER:$REMOTE_JSON"
ID="$("${KCADM[@]}" create clients -r "$REALM" -f "$REMOTE_JSON" -i)"
echo "-- created client $CLIENT_ID (id $ID) in realm $REALM"

echo
echo "Client secret (copy it into ~/.env on 192.168.100.5; it is shown only here):"
"${KCADM[@]}" get "clients/$ID/client-secret" -r "$REALM" --fields value --format csv --noquotes
echo
echo "Next: assign realm role $ROLE to the people who may sign in, then tell Claude the client exists."
