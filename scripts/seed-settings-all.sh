#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC


# Run `npm run seed-settings` on every production bot.
# Phase 1 (env→DB migration) one-shot: seeds bot_settings rows from each
# bot's local .env. Idempotent — safe to re-run.

set -e

# ============================================================
# Colors
# ============================================================
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m'

# ============================================================
# Server and instance configuration
# Mirror of deploy-interactive.sh INSTANCES.
# Format: "directory|label"
# ============================================================
SERVER_USER="redde4d"
SERVER_HOST="10.25.25.21"

INSTANCES=(
    "/home/redde4d/lobbybot|NutHouse"
    "/home/redde4d/bots/nuthouse_lobby_2|NutHouseLobby2"
    "/home/redde4d/lob|SilentLobby"
    "/home/redde4d/lobby3|NoRules"
    "/home/redde4d/galaxus|Galaxus"
    "/home/redde4d/bluelagoon|BlueLagoon"
    "/home/redde4d/bots/bmg_2026|BMG2026"
    "/home/redde4d/bots/bmg_topics|BMGTopics"
    "/home/redde4d/bots/galactica|Galactica"
    "/home/redde4d/bots/toddhub|ToddHub"
    "/home/redde4d/bots/ipboyz|IPBoyz"
    "/home/redde4d/bots/norulez|NoRulez"
    "/home/redde4d/bots/kasper_s_ai_art|KasperS-AI-Art"
)

# ============================================================
# Flags
# ============================================================
DRY_RUN=false
ONLY_INSTANCE=""

# ============================================================
# Argument parsing
# ============================================================
usage() {
    cat <<EOF
Usage: $0 [OPTIONS]

Runs 'npm run seed-settings' on every bot listed above.

Options:
  -h, --help            Show this message and exit.
  -n, --dry-run         Show what would happen, don't touch any bot.
  -i, --instance LABEL  Run for only one bot (match by label, e.g. NutHouse).
                        Repeat the flag for multiple specific instances.
  -l, --list            List configured instances and exit.

Examples:
  $0                          # seed all bots
  $0 --dry-run                # preview
  $0 --instance NutHouse      # only one
  $0 -i NutHouse -i SilentLobby
EOF
}

ONLY_LABELS=()

while [[ $# -gt 0 ]]; do
    case "$1" in
        -h|--help)
            usage; exit 0;;
        -n|--dry-run)
            DRY_RUN=true; shift;;
        -i|--instance)
            ONLY_LABELS+=("$2"); shift 2;;
        -l|--list)
            for entry in "${INSTANCES[@]}"; do
                IFS='|' read -r dir label <<< "$entry"
                printf "  %-20s  %s\n" "$label" "$dir"
            done
            exit 0;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            exit 1;;
    esac
done

# ============================================================
# Helpers
# ============================================================
say()    { printf '%b\n' "$*"; }
header() { say "${BOLD}${BLUE}=== $* ===${NC}"; }
ok()     { say "  ${GREEN}✓${NC} $*"; }
fail()   { say "  ${RED}✗${NC} $*"; }
warn()   { say "  ${YELLOW}!${NC} $*"; }
dim()    { say "  ${DIM}$*${NC}"; }

is_target() {
    local label="$1"
    if [[ ${#ONLY_LABELS[@]} -eq 0 ]]; then
        return 0
    fi
    for sel in "${ONLY_LABELS[@]}"; do
        if [[ "$sel" == "$label" ]]; then
            return 0
        fi
    done
    return 1
}

# ============================================================
# Main
# ============================================================
header "Seed bot_settings from .env on every bot"
say "Server: ${CYAN}${SERVER_USER}@${SERVER_HOST}${NC}"
if [[ "$DRY_RUN" == "true" ]]; then
    warn "DRY-RUN: no commands will execute"
fi
if [[ ${#ONLY_LABELS[@]} -gt 0 ]]; then
    say "Only: ${CYAN}${ONLY_LABELS[*]}${NC}"
fi
say ""

# Validate instance filter labels exist
if [[ ${#ONLY_LABELS[@]} -gt 0 ]]; then
    KNOWN_LABELS=()
    for entry in "${INSTANCES[@]}"; do
        IFS='|' read -r _ label <<< "$entry"
        KNOWN_LABELS+=("$label")
    done
    for sel in "${ONLY_LABELS[@]}"; do
        FOUND=false
        for known in "${KNOWN_LABELS[@]}"; do
            if [[ "$sel" == "$known" ]]; then
                FOUND=true
                break
            fi
        done
        if [[ "$FOUND" == "false" ]]; then
            fail "Unknown instance label: $sel"
            say ""
            say "Known labels: ${KNOWN_LABELS[*]}"
            exit 1
        fi
    done
fi

OK_COUNT=0
FAIL_COUNT=0
SKIP_COUNT=0
FAILED_LABELS=()

for entry in "${INSTANCES[@]}"; do
    IFS='|' read -r dir label <<< "$entry"

    if ! is_target "$label"; then
        SKIP_COUNT=$((SKIP_COUNT + 1))
        continue
    fi

    say "${BOLD}${label}${NC} ${DIM}($dir)${NC}"

    if [[ "$DRY_RUN" == "true" ]]; then
        dim "would run: ssh ${SERVER_USER}@${SERVER_HOST} \"cd $dir && npm run seed-settings\""
        OK_COUNT=$((OK_COUNT + 1))
        say ""
        continue
    fi

    # Run the seed command remotely. Capture combined output.
    # Pre-checks executed on the server: directory exists, package.json has seed-settings script.
    REMOTE_CMD=$(cat <<REMOTE
set -e
cd "$dir" 2>/dev/null || { echo "DIR_MISSING"; exit 2; }
if ! grep -q '"seed-settings"' package.json 2>/dev/null; then
    echo "SCRIPT_MISSING"
    exit 3
fi
npm run seed-settings 2>&1
REMOTE
)

    OUTPUT=""
    EXIT_CODE=0
    OUTPUT=$(ssh -o ConnectTimeout=15 "${SERVER_USER}@${SERVER_HOST}" "$REMOTE_CMD" 2>&1) || EXIT_CODE=$?

    case "$EXIT_CODE" in
        0)
            # Last line of seed script is "[seed] Done. updated=X unchanged=Y env-skipped=Z"
            SUMMARY=$(printf '%s\n' "$OUTPUT" | grep -E '^\[seed\] Done\.' | tail -1)
            if [[ -n "$SUMMARY" ]]; then
                ok "$SUMMARY"
            else
                ok "completed"
            fi
            # Show any per-key updates inline (under 5 lines), dimmed
            UPDATES=$(printf '%s\n' "$OUTPUT" | grep -E '^\[seed\] [a-z_]+ <-' || true)
            if [[ -n "$UPDATES" ]]; then
                while IFS= read -r line; do
                    dim "$line"
                done <<< "$UPDATES"
            fi
            OK_COUNT=$((OK_COUNT + 1))
            ;;
        2)
            warn "directory missing on server: $dir (skipping)"
            SKIP_COUNT=$((SKIP_COUNT + 1))
            ;;
        3)
            warn "no 'seed-settings' script in package.json (Phase 1 not deployed yet)"
            SKIP_COUNT=$((SKIP_COUNT + 1))
            ;;
        *)
            fail "exit $EXIT_CODE"
            # Show last 10 lines of remote output, indented
            printf '%s\n' "$OUTPUT" | tail -10 | sed 's/^/      /'
            FAIL_COUNT=$((FAIL_COUNT + 1))
            FAILED_LABELS+=("$label")
            ;;
    esac

    say ""
done

# ============================================================
# Summary
# ============================================================
header "Summary"
say "${GREEN}OK:${NC}   $OK_COUNT"
say "${YELLOW}SKIP:${NC} $SKIP_COUNT"
say "${RED}FAIL:${NC} $FAIL_COUNT"
if [[ $FAIL_COUNT -gt 0 ]]; then
    say ""
    fail "Failed instances: ${FAILED_LABELS[*]}"
    exit 1
fi
