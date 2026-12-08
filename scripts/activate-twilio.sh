#!/usr/bin/env bash
set -euo pipefail

project_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
twilio_auth_token=""
twilio_allowed_from=""
lastmile_pin=""
pin_hash=""

cleanup() {
  unset twilio_auth_token twilio_allowed_from lastmile_pin pin_hash
}
trap cleanup EXIT HUP INT TERM

read -r -s -p "Twilio Auth Token: " twilio_auth_token
printf '\n'
read -r -p "Verified Nigerian sender (+234XXXXXXXXXX): " twilio_allowed_from
read -r -s -p "Six-digit LastMile PIN: " lastmile_pin
printf '\n'

if [[ -z "$twilio_auth_token" || "$twilio_auth_token" == *[[:space:]]* ]]; then
  printf 'Error: Twilio Auth Token is empty or contains whitespace.\n' >&2
  exit 1
fi
if [[ ! "$twilio_allowed_from" =~ ^\+234[0-9]{10}$ ]]; then
  printf 'Error: sender must match +234XXXXXXXXXX.\n' >&2
  exit 1
fi
if [[ ! "$lastmile_pin" =~ ^[0-9]{6}$ ]]; then
  printf 'Error: PIN must be exactly six digits.\n' >&2
  exit 1
fi

pin_hash=$(printf '%s' "$lastmile_pin" | node "$project_dir/scripts/hash-pin.mjs")
if [[ ! "$pin_hash" =~ ^scrypt\$ ]]; then
  printf 'Error: PIN hash generation failed.\n' >&2
  exit 1
fi

printf 'Installing private Twilio configuration on ovh…\n'
{
  printf 'TWILIO_AUTH_TOKEN=%s\n' "$twilio_auth_token"
  printf 'TWILIO_ALLOWED_FROM=%s\n' "$twilio_allowed_from"
  printf 'TWILIO_PIN_HASH=%s\n' "$pin_hash"
  printf 'TWILIO_PRICE_LIMIT=200\n'
  printf 'TWILIO_COMMAND_TTL_SECONDS=300\n'
  printf 'TWILIO_SEND_REPLY=0\n'
  printf 'TWILIO_WEBHOOK_URL=https://lastmile.penipex.com/api/sms/twilio/webhook\n'
} | ssh ovh 'set -eu
  umask 077
  config_dir="$HOME/.lastmile"
  config_file="$config_dir/twilio.env"
  install -d -m 700 "$config_dir"
  tmp_file=$(mktemp "$config_dir/twilio.env.XXXXXX")
  trap '\''rm -f "$tmp_file"'\'' EXIT HUP INT TERM
  cat > "$tmp_file"
  chmod 600 "$tmp_file"
  mv -f "$tmp_file" "$config_file"
  chmod 600 "$config_file"
'

ssh ovh 'set -euo pipefail
  config_file="$HOME/.lastmile/twilio.env"
  test -f "$config_file"
  chmod 600 "$config_file"
  test "$(stat -c %a "$config_file")" = 600
  docker info >/dev/null
  image=$(docker inspect lastmile-public-v1 --format "{{.Config.Image}}")
  canary=lastmile-public-canary-twilio
  cleanup_canary() { docker stop "$canary" >/dev/null 2>&1 || true; }
  trap cleanup_canary EXIT HUP INT TERM
  docker run -d --rm --name "$canary" --restart=no --user node --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /app/.lastmile-state:rw,noexec,nosuid,size=64m,uid=1000,gid=1000,mode=700 \
    --tmpfs /tmp:rw,noexec,nosuid,size=32m,uid=1000,gid=1000,mode=1777 \
    --memory 1g --memory-swap 2g --cpus 2 --pids-limit 128 \
    --env-file "$config_file" -e NODE_ENV=production -e ENABLE_MAINNET_SUBMIT=0 -e PORT=5127 -e HOST=0.0.0.0 \
    -p 127.0.0.1:5128:5127 "$image" node server.mjs >/dev/null
  healthy=0
  for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS http://127.0.0.1:5128/api/health >/dev/null; then healthy=1; break; fi
    sleep 1
  done
  if [ "$healthy" != 1 ]; then
    echo "Canary health failed; existing LastMile was not replaced." >&2
    exit 1
  fi
  probe_status=$(curl -sS -o /dev/null -w "%{http_code}" -X POST http://127.0.0.1:5128/api/sms/twilio/webhook)
  if [ "$probe_status" != 403 ]; then
    echo "Canary signature probe expected HTTP 403, got $probe_status." >&2
    exit 1
  fi
  docker stop "$canary" >/dev/null
  trap - EXIT HUP INT TERM
  docker stop lastmile-public-v1 >/dev/null
  docker rm lastmile-public-v1 >/dev/null
  docker run -d --name lastmile-public-v1 --restart unless-stopped --user node --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /app/.lastmile-state:rw,noexec,nosuid,size=64m,uid=1000,gid=1000,mode=700 \
    --tmpfs /tmp:rw,noexec,nosuid,size=32m,uid=1000,gid=1000,mode=1777 \
    --memory 1g --memory-swap 2g --cpus 2 --pids-limit 128 \
    --env-file "$config_file" -e NODE_ENV=production -e ENABLE_MAINNET_SUBMIT=0 -e PORT=5127 -e HOST=0.0.0.0 \
    -p 127.0.0.1:5127:5127 "$image" node server.mjs >/dev/null
  healthy=0
  for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS http://127.0.0.1:5127/api/health >/dev/null; then healthy=1; break; fi
    sleep 1
  done
  if [ "$healthy" != 1 ]; then
    echo "LastMile container did not become healthy." >&2
    exit 1
  fi
  public_status=$(curl -sS -o /dev/null -w "%{http_code}" -X POST https://lastmile.penipex.com/api/sms/twilio/webhook)
  if [ "$public_status" != 403 ]; then
    echo "Public signature probe expected HTTP 403, got $public_status." >&2
    exit 1
  fi
  echo "Twilio webhook ready (HTTP 403 means the signed endpoint is active)."
  echo "Mainnet disabled; outbound SMS replies disabled."
'
