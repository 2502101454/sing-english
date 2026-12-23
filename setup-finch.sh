#!/usr/bin/env bash
# Prepare Finch without replacing an existing installation.
set -euo pipefail

finch_setup_log() { printf '%s\n' "$*"; }
finch_setup_fail() { printf 'Finch setup failed: %s\n' "$*" >&2; return 1; }

finch_setup_platform() {
  local system machine
  system="$(uname -s)"
  machine="$(uname -m)"
  case "$system" in
    Darwin)
      if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" == "1" ]]; then machine=arm64; fi
      system=mac
      ;;
    Linux) system=linux ;;
    *) finch_setup_fail 'This bootstrap supports macOS and Linux. Use the official Finch Windows installation instructions on Windows.'; return 1 ;;
  esac
  case "$machine" in
    arm64|aarch64) machine=arm64 ;;
    x86_64|amd64) machine=amd64 ;;
    *) finch_setup_fail "Unsupported CPU architecture: $machine"; return 1 ;;
  esac
  printf '%s %s\n' "$system" "$machine"
}

finch_setup_find_command() {
  local candidate
  if [[ -n "${SING_ENGLISH_FINCH_COMMAND:-}" ]]; then
    candidate="$SING_ENGLISH_FINCH_COMMAND"
    [[ "$candidate" == /* && -f "$candidate" && -x "$candidate" ]] ||
      { finch_setup_fail 'SING_ENGLISH_FINCH_COMMAND must be an absolute path to an executable Finch client.'; return 1; }
    printf '%s\n' "$candidate"
    return
  fi
  if command -v finch >/dev/null 2>&1; then command -v finch; return; fi
  for candidate in "$HOME/.toolbox/bin/finch" /Applications/Finch/bin/finch /usr/local/bin/finch /opt/homebrew/bin/finch; do
    if [[ -f "$candidate" && -x "$candidate" ]]; then printf '%s\n' "$candidate"; return; fi
  done
  return 1
}

finch_setup_install() {
  local platform="$1"
  if [[ "$platform" == mac ]] && command -v brew >/dev/null 2>&1; then
    finch_setup_log 'Finch is missing. Installing the official Finch Homebrew cask.'
    finch_setup_log 'Complete any package installer license or administrator prompts.'
    brew install --cask finch
    return
  fi
  finch_setup_log 'Install Finch using its official installation instructions, then rerun this script.'
  if [[ "$platform" == mac ]]; then
    finch_setup_log 'Official signed packages for Apple Silicon and Intel: https://runfinch.com/docs/managing-finch/macos/installation/'
    finch_setup_fail 'Finch is not installed. Homebrew will not be installed automatically.'
  else
    finch_setup_log 'Official Amazon Linux, Ubuntu, and generic Linux instructions: https://runfinch.com/docs/managing-finch/linux/installation/'
    finch_setup_fail 'Finch is not installed. Prepare the official Linux runtime and its containerd/BuildKit dependencies first.'
  fi
}

finch_setup_vm_status() {
  local command="$1" status
  status="$("$command" vm status)" || { finch_setup_fail 'Cannot read the local Finch VM status. Check Finch before continuing.'; return 1; }
  printf '%s' "$status" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'
}

finch_setup_wait_ready() {
  local command="$1" platform="$2" seconds="${SING_ENGLISH_FINCH_WAIT_SECONDS:-120}" elapsed=0 status
  [[ "$seconds" =~ ^[0-9]+$ ]] || { finch_setup_fail 'SING_ENGLISH_FINCH_WAIT_SECONDS must be between 1 and 600.'; return 1; }
  seconds=$((10#$seconds))
  (( seconds >= 1 && seconds <= 600 )) ||
    { finch_setup_fail 'SING_ENGLISH_FINCH_WAIT_SECONDS must be between 1 and 600.'; return 1; }
  while true; do
    if [[ "$platform" == mac ]]; then
      status="$(finch_setup_vm_status "$command")" || return 1
      # Some Finch commands auto-initialize a missing VM. Do not issue a
      # container command until the explicit VM lifecycle step has completed.
      if [[ "$status" != Running ]]; then
        if (( elapsed >= seconds )); then finch_setup_fail "Finch VM is not running (status: $status). Finish its setup and rerun."; return 1; fi
        sleep 2
        elapsed=$((elapsed + 2))
        continue
      fi
    fi
    if "$command" info >/dev/null 2>&1; then break; fi
    if (( elapsed >= seconds )); then
      finch_setup_fail 'The local Finch runtime is not ready. Check its installation, permissions, and local VM before rerunning.'
      return 1
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done
  "$command" compose version >/dev/null ||
    { finch_setup_fail 'Finch Compose is unavailable. Repair your Finch installation and rerun.'; return 1; }
}

finch_setup_main() {
  local check_only=false rebuild=false description platform architecture command root status
  case "${1:-}" in
    --help|-h)
      finch_setup_log 'Usage: bash setup-finch.sh [--check | --rebuild]'
      finch_setup_log 'Reuse Finch, prepare its local runtime, and initialize Sing English.'
      finch_setup_log '--check inspects an existing runtime without installing, initializing, or starting a VM.'
      finch_setup_log '--rebuild explicitly rebuilds the application image for this computer.'
      return
      ;;
    --check) check_only=true ;;
    --rebuild) rebuild=true ;;
    '') ;;
    *) finch_setup_fail "Unknown argument: $1"; return 1 ;;
  esac
  (( $# <= 1 )) || { finch_setup_fail 'Use only one of --check, --rebuild, or --help.'; return 1; }
  description="$(finch_setup_platform)" || return 1
  read -r platform architecture <<< "$description"
  root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
  finch_setup_log "Detected $platform / $architecture."
  command="$(finch_setup_find_command || true)"
  if [[ -z "$command" ]]; then
    # An explicit but invalid path must not trigger an unrelated installation.
    [[ -z "${SING_ENGLISH_FINCH_COMMAND:-}" ]] || { finch_setup_fail 'The configured Finch executable is unavailable.'; return 1; }
    if "$check_only"; then finch_setup_fail 'Finch is not installed. Use the official Finch installation instructions.'; return 1; fi
    finch_setup_install "$platform" || return 1
    command="$(finch_setup_find_command || true)"
    [[ -n "$command" ]] || { finch_setup_fail 'Finch was installed but its command is unavailable. Open a new terminal and rerun.'; return 1; }
  fi
  "$command" --version
  if [[ "$platform" == mac ]]; then
    status="$(finch_setup_vm_status "$command")" || return 1
    if "$check_only"; then
      [[ "$status" == Running ]] ||
        { finch_setup_fail "Finch VM is $status. Run bash setup-finch.sh to prepare it; no VM was initialized by this check."; return 1; }
    else
      case "$status" in
        Running) finch_setup_log 'Reusing the existing Finch VM and its configuration.' ;;
        Stopped) finch_setup_log 'Starting the existing local Finch VM.'; "$command" vm start ;;
        Nonexistent) finch_setup_log 'Initializing the local Finch VM. Existing Finch configuration is preserved.'; "$command" vm init ;;
        *) finch_setup_fail "Unexpected Finch VM status: $status. Finish any active VM operation and rerun."; return 1 ;;
      esac
    fi
  fi
  if "$check_only"; then
    # On macOS this branch is reached only after confirming Running above.
    "$command" info >/dev/null ||
      { finch_setup_fail 'The local Finch runtime is not ready. No runtime changes were requested.'; return 1; }
    "$command" compose version >/dev/null ||
      { finch_setup_fail 'Finch Compose is unavailable.'; return 1; }
    finch_setup_log 'Local Finch and Compose are ready. No installation or VM initialization was performed.'
    return
  fi
  finch_setup_wait_ready "$command" "$platform"
  [[ -f "$root/sing-english-finch.sh" ]] ||
    { finch_setup_fail 'sing-english-finch.sh is missing. Keep the complete project or exported directory together.'; return 1; }
  # Pass the chosen client to the independent runtime entry point.
  export SING_ENGLISH_FINCH_COMMAND="$command"
  if "$rebuild"; then bash "$root/sing-english-finch.sh" setup --rebuild
  else bash "$root/sing-english-finch.sh" setup; fi
  finch_setup_log 'Finch setup complete. Start with: bash sing-english-finch.sh start'
  finch_setup_log 'Then open http://127.0.0.1:3000'
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then finch_setup_main "$@"; fi
