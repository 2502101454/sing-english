#!/usr/bin/env bash
# Run and migrate Sing English with the local Finch runtime.
set -euo pipefail
umask 077

PROJECT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
IMAGE="sing-english:finch-local"
WORK_DIR=""
PUBLISH_DIR=""
PUBLISH_OWNED=0
FINCH_COMMAND=""

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'HELP'
Usage:
  bash sing-english-finch.sh setup [--rebuild]
  bash sing-english-finch.sh start
  bash sing-english-finch.sh stop
  bash sing-english-finch.sh status
  bash sing-english-finch.sh export /path/to/new-directory [--include-env]

Run bash setup-finch.sh to install Finch or prepare its local VM first.
Export writes the Finch image and user data to local files. Nothing is uploaded.
HELP
}
cleanup() {
  local result=$?
  trap - EXIT INT TERM
  if [ "$PUBLISH_OWNED" = 1 ] && [ -n "$PUBLISH_DIR" ]; then rm -rf -- "$PUBLISH_DIR"; fi
  if [ -n "$WORK_DIR" ]; then rm -rf -- "$WORK_DIR"; fi
  return "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
finch_local() { "$FINCH_COMMAND" "$@"; }
compose() { finch_local compose --file "$PROJECT_DIR/finch-compose.yaml" --project-directory "$PROJECT_DIR" --project-name "$PROJECT_NAME" "$@"; }
normalize_arch() {
  case "$1" in
    amd64|x86_64) printf 'amd64' ;;
    arm64|aarch64) printf 'arm64' ;;
    *) fail "Unsupported Finch CPU architecture: $1. Use amd64 or arm64 Linux containers." ;;
  esac
}
sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else fail 'A SHA-256 tool is required. Install sha256sum or shasum and retry.'; fi
}
check_linux_finch_config() {
  # Native Finch explicitly selects this file, rather than the unrelated
  # ~/.config/nerdctl or /etc/nerdctl defaults. No file means nerdctl's local
  # Unix-socket default. Inspect a conservative TOML subset without printing it.
  local config="${1:-/etc/finch/nerdctl/nerdctl.toml}"
  if [ ! -e "$config" ] && [ ! -L "$config" ]; then return; fi
  [ -f "$config" ] && [ -r "$config" ] ||
    fail 'Cannot verify the Linux Finch runtime configuration. Use a readable Finch configuration with a local Unix-socket address.'
  if ! awk '
    /^[[:space:]]*(#|$)/ { next }
    {
      if ($0 !~ /^[[:space:]]*([[:alnum:]_-]+|"[[:alnum:]_-]+"|\047[[:alnum:]_-]+\047)[[:space:]]*=/) exit 1
      key = $0
      sub(/=.*/, "", key)
      gsub(/[[:space:]"\047]/, "", key)
      if (key != "address") next
      if (++seen > 1) exit 1
      value = substr($0, index($0, "=") + 1)
      sub(/^[[:space:]]*/, "", value)
      quote = substr(value, 1, 1)
      if (quote != "\"" && quote != "\047") exit 1
      rest = substr(value, 2)
      closing = index(rest, quote)
      if (!closing) exit 1
      address = substr(rest, 1, closing - 1)
      tail = substr(rest, closing + 1)
      if (tail !~ /^[[:space:]]*(#.*)?$/ || address ~ /\\/) exit 1
      if (address !~ /^\// && address !~ /^unix:\/\/\//) exit 1
      if (address == "/" || address == "unix:///") exit 1
    }
  ' "$config"; then
    fail 'Cannot verify a local Unix-socket address in the Linux Finch configuration. Remove remote runtime addresses or use a simple local Finch configuration; no files were transferred.'
  fi
}
connect_local_finch() {
  local candidate state engine version major minor project_hash
  if [ -n "${SING_ENGLISH_FINCH_COMMAND:-}" ]; then
    case "$SING_ENGLISH_FINCH_COMMAND" in /*) ;; *) fail 'SING_ENGLISH_FINCH_COMMAND must be an absolute executable path.' ;; esac
    [ -f "$SING_ENGLISH_FINCH_COMMAND" ] && [ -x "$SING_ENGLISH_FINCH_COMMAND" ] || fail 'The selected Finch executable is unavailable.'
    FINCH_COMMAND="$SING_ENGLISH_FINCH_COMMAND"
  elif command -v finch >/dev/null 2>&1; then FINCH_COMMAND="$(command -v finch)"
  else
    for candidate in "$HOME/.toolbox/bin/finch" /Applications/Finch/bin/finch /usr/local/bin/finch; do
      if [ -f "$candidate" ] && [ -x "$candidate" ]; then FINCH_COMMAND="$candidate"; break; fi
    done
  fi
  [ -n "$FINCH_COMMAND" ] || fail 'Finch is missing. Run bash setup-finch.sh first.'
  case "$(uname -s)" in
    Darwin)
      # Finch commands may implicitly initialize a VM. Check first, without
      # running compose/info when the user has not prepared the VM yet.
      state="$(finch_local vm status)" || fail 'Cannot read the local Finch VM status.'
      [ "$state" = Running ] || fail "The local Finch VM is $state. Run bash setup-finch.sh first."
      ;;
    Linux) ;;
    *) fail 'This Finch entry currently supports macOS and Linux. Use the platform-specific Finch documentation for Windows.' ;;
  esac
  for candidate in BUILDKIT_HOST CONTAINERD_ADDRESS NERDCTL_TOML NERDCTL_CONFIG; do
    [ -z "${!candidate:-}" ] || fail "Unset $candidate. This entry uses only Finch's local runtime."
  done
  if [ "$(uname -s)" = Linux ]; then check_linux_finch_config; fi
  # Native Finch commands use their own local VM; other runtime settings
  # are deliberately not consulted or changed.
  version="$(finch_local --version)"
  version="${version##* v}"
  major="${version%%.*}"; version="${version#*.}"; minor="${version%%.*}"
  [[ "$major" =~ ^[0-9]+$ ]] && [[ "$minor" =~ ^[0-9]+$ ]] || fail 'Cannot read the Finch version.'
  if [ "$major" -lt 1 ] || { [ "$major" -eq 1 ] && [ "$minor" -lt 19 ]; }; then
    fail 'Finch 1.19 or later is required for the verified container health-check flow. Upgrade through the official installation instructions.'
  fi
  finch_local compose --help >/dev/null || fail 'The Finch Compose command is unavailable.'
  engine="$(finch_local info --format '{{.OSType}}|{{.Architecture}}')" || fail 'The local Finch runtime is not ready. Run bash setup-finch.sh first.'
  ENGINE_OS="${engine%%|*}"
  ENGINE_ARCH="$(normalize_arch "${engine#*|}")"
  [ "$ENGINE_OS" = linux ] || fail 'Finch must use Linux containers.'
  if command -v sha256sum >/dev/null 2>&1; then project_hash="$(printf '%s' "$PROJECT_DIR" | sha256sum | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then project_hash="$(printf '%s' "$PROJECT_DIR" | shasum -a 256 | awk '{print $1}')"
  else fail 'A SHA-256 tool is required. Install sha256sum or shasum and retry.'; fi
  PROJECT_NAME="sing-english-finch-${project_hash:0:12}"
  if [ "$(uname -s)" = Linux ] && [ -z "${SING_ENGLISH_FINCH_USER:-}" ]; then export SING_ENGLISH_FINCH_USER="$(id -u):$(id -g)"; fi
  unset COMPOSE_FILE COMPOSE_PROFILES
  printf 'Using local Finch (%s/%s).\n' "$ENGINE_OS" "$ENGINE_ARCH"
}
prepare_files() {
  [ ! -L "$PROJECT_DIR/.env" ] && [ ! -L "$PROJECT_DIR/data" ] || fail 'Configuration and data must not be symbolic links.'
  [ ! -L "$PROJECT_DIR/.sing-english-finch-installed" ] && [ ! -L "$PROJECT_DIR/.sing-english-finch-image-id" ] || fail 'Finch installation markers must not be symbolic links.'
  if [ ! -e "$PROJECT_DIR/.env" ]; then cp -- "$PROJECT_DIR/.env.example" "$PROJECT_DIR/.env"; fi
  [ -f "$PROJECT_DIR/.env" ] || fail 'The local .env must be a regular file.'
  mkdir -p -- "$PROJECT_DIR/data"
  case "$PROJECT_DIR" in *,*) fail 'Finch bind-mount paths cannot contain commas.' ;; esac
}
inspect_image() {
  local detail
  # nerdctl's legacy .Id alias can retry a partially written template, repeating
  # earlier fields. Its native .ID field produces one unambiguous identity.
  detail="$(finch_local image inspect "$IMAGE" --format '{{.Os}}|{{.Architecture}}|{{.ID}}')" || fail 'The local Finch image is missing. Run bash setup-finch.sh first.'
  IMAGE_OS="${detail%%|*}"; detail="${detail#*|}"
  IMAGE_ARCH="$(normalize_arch "${detail%%|*}")"; IMAGE_ID="${detail#*|}"
  [[ "$IMAGE_ID" =~ ^sha256:[0-9a-f]{64}$ ]] || fail 'Finch returned an invalid image identifier.'
}
require_compatible_image() {
  inspect_image
  [ "$IMAGE_OS" = "$ENGINE_OS" ] && [ "$IMAGE_ARCH" = "$ENGINE_ARCH" ] ||
    fail "This image is for $IMAGE_OS/$IMAGE_ARCH; this runtime is $ENGINE_OS/$ENGINE_ARCH. Run bash setup-finch.sh --rebuild to explicitly rebuild locally."
}
require_project_image() {
  require_compatible_image
  [ -f "$PROJECT_DIR/.sing-english-finch-image-id" ] && [ ! -L "$PROJECT_DIR/.sing-english-finch-image-id" ] &&
    [ "$(cat "$PROJECT_DIR/.sing-english-finch-image-id")" = "$IMAGE_ID" ] ||
    fail 'This directory is not set up, or another project changed the local Finch image tag. Run bash setup-finch.sh again.'
}
build_image() {
  printf 'Building in the local Finch runtime. Base images and dependencies may be downloaded.\n'
  finch_local build --platform "$ENGINE_OS/$ENGINE_ARCH" --tag "$IMAGE" "$PROJECT_DIR"
  require_compatible_image
}
check_archive() {
  [ -f "$PROJECT_DIR/finch-image.tar" ] && [ ! -L "$PROJECT_DIR/finch-image.tar" ] || fail 'The Finch archive must be a regular file.'
  [ -f "$PROJECT_DIR/finch-image.sha256" ] && [ ! -L "$PROJECT_DIR/finch-image.sha256" ] || fail 'finch-image.sha256 is missing. Copy the complete exported directory.'
  ARCHIVE_HASH="$(tr -d '\r\n' < "$PROJECT_DIR/finch-image.sha256")"
  [ "${#ARCHIVE_HASH}" = 64 ] || fail 'The Finch archive checksum is invalid.'
  case "$ARCHIVE_HASH" in *[!0-9a-f]*) fail 'The Finch archive checksum is invalid.' ;; esac
  [ "$(sha256_file "$PROJECT_DIR/finch-image.tar")" = "$ARCHIVE_HASH" ] || fail 'The Finch archive checksum does not match. Copy the export again.'
}
tool_user_args() {
  TOOL_USER=()
  if [ "$(uname -s)" = Linux ]; then TOOL_USER=(--user "${SING_ENGLISH_FINCH_USER:-$(id -u):$(id -g)}"); fi
}
verify_bundle() {
  local identity="$1" args=()
  if [ "$identity" = yes ]; then args=(--image-id "$IMAGE_ID" --image-os "$IMAGE_OS" --image-arch "$IMAGE_ARCH"); fi
  if [ "${ARCHIVE_VERIFIED:-0}" = 1 ]; then args+=(--installed); fi
  finch_local run --rm --pull never --network none --mount "type=bind,source=$PROJECT_DIR,target=/portable,readonly" \
    --entrypoint node "$IMAGE" scripts/finch-environment.js verify-finch /portable ${args[@]+"${args[@]}"}
}
setup_environment() {
  local rebuild="$1" local_ready=0
  ARCHIVE_VERIFIED=0
  prepare_files
  if [ -e "$PROJECT_DIR/finch-image.tar" ] || [ -e "$PROJECT_DIR/finch-environment.json" ]; then
    check_archive
    if [ -f "$PROJECT_DIR/.sing-english-finch-installed" ] && [ -f "$PROJECT_DIR/.sing-english-finch-image-id" ] &&
      [ "$(cat "$PROJECT_DIR/.sing-english-finch-installed")" = "$ARCHIVE_HASH" ]; then
      ARCHIVE_VERIFIED=1
      if finch_local image inspect "$IMAGE" >/dev/null 2>&1; then
        inspect_image
        if [ "$(cat "$PROJECT_DIR/.sing-english-finch-image-id")" = "$IMAGE_ID" ] &&
          [ "$IMAGE_OS" = "$ENGINE_OS" ] && [ "$IMAGE_ARCH" = "$ENGINE_ARCH" ]; then local_ready=1; fi
      fi
    fi
    if [ "$rebuild" = 1 ]; then build_image; verify_bundle no
    elif [ "$local_ready" = 0 ]; then
      printf 'Loading the image from this local directory. Nothing is uploaded.\n'
      finch_local load --input "$PROJECT_DIR/finch-image.tar"
      require_compatible_image
      verify_bundle yes
    else
      printf 'Reusing the verified Finch installation and saved user data.\n'
      verify_bundle no
    fi
  else
    build_image
    if [ -f "$PROJECT_DIR/portable-manifest.json" ] && [ ! -f "$PROJECT_DIR/.sing-english-finch-image-id" ]; then
      finch_local run --rm --pull never --network none --mount "type=bind,source=$PROJECT_DIR,target=/portable,readonly" \
        --entrypoint node "$IMAGE" scripts/verify-portable.js /portable
    fi
  fi
  tool_user_args
  if ! finch_local run --rm --pull never --network none ${TOOL_USER[@]+"${TOOL_USER[@]}"} \
    --mount "type=bind,source=$PROJECT_DIR/data,target=/app/data" --entrypoint node "$IMAGE" scripts/finch-environment.js init; then
    fail 'Initialization failed. Stop any native service using data/. If Finch cannot access this directory, configure a writable shared directory and rerun setup; this script does not change VM mounts.'
  fi
  printf '%s\n' "$IMAGE_ID" > "$PROJECT_DIR/.sing-english-finch-image-id"
  if [ -n "${ARCHIVE_HASH:-}" ]; then printf '%s\n' "$ARCHIVE_HASH" > "$PROJECT_DIR/.sing-english-finch-installed"; fi
  printf '\nFinch setup complete. Start with: bash sing-english-finch.sh start\nOpen: http://127.0.0.1:3000\n'
}
wait_for_health() {
  local limit="${SING_ENGLISH_FINCH_HEALTH_SECONDS:-120}" elapsed=0 container status
  [[ "$limit" =~ ^[0-9]+$ ]] || fail 'SING_ENGLISH_FINCH_HEALTH_SECONDS must be between 1 and 600.'
  limit=$((10#$limit))
  [ "$limit" -ge 1 ] && [ "$limit" -le 600 ] || fail 'SING_ENGLISH_FINCH_HEALTH_SECONDS must be between 1 and 600.'
  container="$(compose ps --quiet trainer)" || fail 'Cannot find the Finch trainer container.'
  [ -n "$container" ] && [[ "$container" != *$'\n'* ]] || fail 'Expected one Finch trainer container.'
  while :; do
    status="$(finch_local inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container")" || fail 'Cannot read the trainer container health.'
    case "$status" in
      running\|healthy) printf 'Sing English is ready: http://127.0.0.1:3000\n'; return ;;
      exited\|*|dead\|*|*\|unhealthy) fail 'The Finch trainer did not become healthy. Run the Finch status/log commands and check data/ access or an occupied local port.' ;;
    esac
    [ "$elapsed" -lt "$limit" ] || fail 'The Finch trainer health check timed out. The container was kept for inspection.'
    sleep 2
    elapsed=$((elapsed + 2))
  done
}
export_environment() {
  local requested="$1" include_env="$2" parent name destination item
  parent="$(dirname -- "$requested")"; name="$(basename -- "$requested")"
  [ "$name" != . ] && [ "$name" != .. ] && [ "$name" != / ] || fail 'Choose a new named export directory.'
  [ -d "$parent" ] || fail 'The export parent directory does not exist. Create it first.'
  parent="$(cd -P -- "$parent" && pwd)"; destination="$parent/$name"
  case "$destination" in "$PROJECT_DIR"|"$PROJECT_DIR"/*) fail 'The export directory must be outside this project.' ;; esac
  [ ! -e "$destination" ] && [ ! -L "$destination" ] || fail 'The export directory already exists. Choose a new directory.'
  case "$parent$PROJECT_DIR" in *,*) fail 'Finch bind-mount paths cannot contain commas.' ;; esac
  require_project_image
  prepare_files
  if ! finch_local run --rm --pull never --network none --mount "type=bind,source=$PROJECT_DIR,target=/source,readonly" \
    --entrypoint node "$IMAGE" scripts/finch-environment.js check-source /source; then
    fail 'The source differs from the Finch image or is not shared with Finch. Run setup-finch.sh --rebuild after source changes; configure VM directory sharing if needed.'
  fi
  WORK_DIR="$(mktemp -d "$parent/.sing-english-finch-export.XXXXXXXX")"
  tool_user_args
  if ! finch_local run --rm --pull never --network none ${TOOL_USER[@]+"${TOOL_USER[@]}"} \
    --mount "type=bind,source=$WORK_DIR,target=/exports" --entrypoint node "$IMAGE" -e \
    'const fs=require("node:fs");const p="/exports/.finch-write-probe";fs.writeFileSync(p,"",{flag:"wx",mode:384});fs.unlinkSync(p);'; then
    fail 'Finch cannot write to the export parent directory. Choose a writable shared directory; this script does not change VM mounts.'
  fi
  compose stop trainer
  printf 'The Finch trainer is stopped for a consistent export. Stop any native npm start process as well.\n'
  local env_args=()
  if [ "$include_env" = 1 ]; then env_args=(--include-env); fi
  finch_local run --rm --pull never --network none ${TOOL_USER[@]+"${TOOL_USER[@]}"} \
    --mount "type=bind,source=$PROJECT_DIR,target=/source,readonly" \
    --mount "type=bind,source=$PROJECT_DIR/data,target=/source/data" \
    --mount "type=bind,source=$WORK_DIR,target=/exports" --entrypoint node "$IMAGE" \
    scripts/export-portable.js /exports/Bundle --source-root /source ${env_args[@]+"${env_args[@]}"}
  printf 'Saving the local Finch image to disk. Nothing is uploaded.\n'
  finch_local save --output "$WORK_DIR/Bundle/finch-image.tar" "$IMAGE"
  finch_local run --rm --pull never --network none ${TOOL_USER[@]+"${TOOL_USER[@]}"} \
    --mount "type=bind,source=$WORK_DIR,target=/exports" --entrypoint node "$IMAGE" \
    scripts/finch-environment.js finalize /exports/Bundle --image-id "$IMAGE_ID" --image-os "$IMAGE_OS" --image-arch "$IMAGE_ARCH"
  finch_local run --rm --pull never --network none --mount "type=bind,source=$WORK_DIR/Bundle,target=/portable,readonly" \
    --entrypoint node "$IMAGE" scripts/finch-environment.js verify-finch /portable --image-id "$IMAGE_ID" --image-os "$IMAGE_OS" --image-arch "$IMAGE_ARCH"
  mkdir -- "$destination" || fail 'The destination was created during export. Choose another directory.'
  PUBLISH_DIR="$destination"; PUBLISH_OWNED=1
  for item in "$WORK_DIR/Bundle"/* "$WORK_DIR/Bundle"/.[!.]* "$WORK_DIR/Bundle"/..?*; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    mv -- "$item" "$destination/"
  done
  PUBLISH_OWNED=0
  printf '\nLocal Finch environment exported: %s\n' "$destination"
  printf 'Copy the complete directory to the other computer and run bash setup-finch.sh.\nNo image, database, or recording was uploaded.\n'
  if [ "$include_env" = 1 ]; then printf 'The full .env was included. Keep this directory private.\n'
  else printf 'The API key was omitted. Add it to .env after setup on the new computer.\n'; fi
  printf 'Resume with: bash sing-english-finch.sh start\n'
}

command_name="${1:-help}"
if [ "$#" -gt 0 ]; then shift; fi
case "$command_name" in
  help|--help|-h) usage; exit 0 ;;
  setup|init)
    rebuild=0
    if [ "$#" = 1 ] && [ "$1" = --rebuild ]; then rebuild=1
    elif [ "$#" != 0 ]; then fail 'Usage: bash sing-english-finch.sh setup [--rebuild]'; fi
    connect_local_finch
    setup_environment "$rebuild"
    ;;
  start|stop|status)
    [ "$#" = 0 ] || fail 'This command takes no additional arguments.'
    connect_local_finch
    case "$command_name" in
      start) prepare_files; require_project_image; compose up --detach --no-build --pull never trainer; wait_for_health ;;
      stop) compose stop trainer; printf 'Sing English stopped. User data is kept in data/.\n' ;;
      status) compose ps trainer ;;
    esac
    ;;
  export)
    [ "$#" -ge 1 ] && [ "$#" -le 2 ] || fail 'Usage: bash sing-english-finch.sh export /path/to/new-directory [--include-env]'
    export_path="$1"; include_env=0
    if [ "$#" = 2 ]; then [ "$2" = --include-env ] || fail 'Unknown export option.'; include_env=1; fi
    connect_local_finch
    export_environment "$export_path" "$include_env"
    ;;
  *) usage >&2; fail "Unknown command: $command_name" ;;
esac
