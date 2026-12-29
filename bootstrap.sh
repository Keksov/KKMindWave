#!/bin/sh
# Prepares the workspace on Linux (Ubuntu 24.04) and macOS (arm64). Windows: win_x64-bootstrap.bat.
#
#   ./bootstrap.sh              HK_DRY_RUN=1 ./bootstrap.sh prints the plan and changes nothing
#
# The stages are in HostKitCore/scripts/bootstrap.ts. This file only brings that repository, when the root was cloned
# alone, and starts the script with the pinned Bun. Exit codes: see bootstrap.ts.
set -eu

cd -- "$(dirname -- "$0")"

if [ ! -d HostKitCore ]; then
    # On macOS without the Command Line Tools /usr/bin/git is a stub that opens an installer window.
    if [ "$(uname -s)" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then
        echo "[bootstrap] git is not installed. Run this, then ./bootstrap.sh again:"
        echo "[bootstrap]   xcode-select --install"
        exit 2
    fi
    if ! command -v git >/dev/null 2>&1; then
        echo "[bootstrap] git is not installed. On Ubuntu run this, then ./bootstrap.sh again:"
        echo "[bootstrap]   sudo apt update && sudo apt install git"
        exit 2
    fi
    entry=$(tr -d '\r' < workspace-repos.txt | awk '$1 == "HostKitCore" { print $2, $3 }')
    if [ -z "$entry" ]; then
        echo "[bootstrap] workspace-repos.txt does not name HostKitCore."
        exit 3
    fi
    if [ "${HK_DRY_RUN:-}" = 1 ]; then
        echo "[bootstrap] plan: git clone ${entry% *} (the rest of the plan is in it)"
        exit 0
    fi
    git clone --branch "${entry#* }" "${entry% *}" HostKitCore || exit 3
fi
exec HostKitCore/scripts/run-with-bun.sh HostKitCore/scripts/bootstrap.ts "$@"
