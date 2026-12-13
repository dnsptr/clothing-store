#!/bin/bash
set -euo pipefail
umask 077
[[ ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([0-9a-f]{40})$ ]] || exit 64
tag=${BASH_REMATCH[1]}
cd /opt/mm-storefront
exec 9>/run/mm-storefront.lock
flock -n 9
old=$(docker inspect -f '{{.Config.Image}}' mm-storefront-storefront-1)
[[ $old == mm-storefront:* ]]
[[ $old != mm-storefront:$tag ]] || { cat >/dev/null; exit 0; }
# Import only the filesystem; the sender cannot choose Docker tags or runtime privileges.
timeout 600 docker import --change 'USER node' --change 'WORKDIR /app' \
  --change 'ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1 DATA_MODE=medusa MEDUSA_BACKEND_URL=https://api.mariomikke.ru' \
  --change 'CMD ["node","--env-file=/app/storefront.env","server.js"]' - "mm-storefront:$tag"
probe=$(docker run -d --memory 512m --cpus 0.6 --cap-drop ALL --security-opt no-new-privileges \
  -e NEXT_PUBLIC_SITE_URL=https://mariomikke.ru -p 127.0.0.1:19483:3000 "mm-storefront:$tag")
trap 'docker rm -f "$probe" >/dev/null' EXIT
for attempt in {1..15}; do
  if curl -fsS --max-time 4 http://127.0.0.1:19483/catalog -o /dev/null; then break; fi
  if [[ $attempt == 15 ]]; then
    echo "Storefront failed readiness check" >&2
    exit 1
  fi
  sleep 1
done
curl -fsS --max-time 20 http://127.0.0.1:19483/ -o /dev/null
docker exec "$probe" node --env-file=/app/storefront.env -e '
  const {MEDUSA_BACKEND_URL:base, MEDUSA_PUBLISHABLE_KEY:key, MEDUSA_REGION_ID:id} = process.env
  if (!key || !id) throw Error("Missing Medusa configuration")
  fetch(base + "/store/regions/" + encodeURIComponent(id), {
    headers: {"x-publishable-api-key":key}, signal:AbortSignal.timeout(15000)
  }).then(async res => {
    if (!res.ok || (await res.json()).region?.id !== id) throw Error("Medusa region check failed: " + res.status)
  })'
docker rm -f "$probe" >/dev/null
trap - EXIT
activate() {
  STOREFRONT_TAG="$1" docker compose -f storefront.compose.yml up -d --wait --wait-timeout 75 storefront &&
    curl -fsS --max-time 15 http://127.0.0.1:19482/api/account/session -o /dev/null
}
if ! activate "$tag"; then
  echo "Deployment failed, restoring $old" >&2
  activate "${old#*:}"
  exit 1
fi
printf '%s\n' "${old#*:}" > previous-tag
printf 'STOREFRONT_TAG=%s\n' "$tag" > .env
