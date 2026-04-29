#!/bin/bash

# Interactive deployment script for AnonLobby bot
# Deploys to multiple production instances with SSH multiplexing,
# batched parallelism, retry logic, health checks, and rollback support.

set -e  # Exit on error

# ============================================================
# Color codes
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
# ============================================================
SERVER_USER="redde4d"
SERVER_HOST="10.25.25.21"

# Format: "directory|pm2_name|worker_name|label"
INSTANCES=(
    "/home/redde4d/lobbybot|NutHouse|NutHouse-worker|NutHouse"
    "/home/redde4d/bots/nuthouse_lobby_2|NutHouseLobby2|NutHouseLobby2-worker|NutHouseLobby2"
    "/home/redde4d/lob|SilentLobby|SilentLobby-worker|SilentLobby"
    "/home/redde4d/lobby3|NoRules|NoRules-worker|NoRules"
    "/home/redde4d/galaxus|Galaxus|Galaxus-worker|Galaxus"
    "/home/redde4d/bluelagoon|BlueLagoon|BlueLagoon-worker|BlueLagoon"
    "/home/redde4d/bots/bmg_2026|BMG2026|BMG2026-worker|BMG2026"
    "/home/redde4d/bots/bmg_topics|BMGTopics|BMGTopics-worker|BMGTopics"
    "/home/redde4d/bots/galactica|Galactica|Galactica-worker|Galactica"
    "/home/redde4d/bots/toddhub|ToddHub|ToddHub-worker|ToddHub"
    "/home/redde4d/bots/ipboyz|IPBoyz|IPBoyz-worker|IPBoyz"
    "/home/redde4d/bots/norulez|NoRulez|NoRulez-worker|NoRulez"
    "/home/redde4d/bots/kasper_s_ai_art|KasperS-AI-Art|KasperS-AI-Art-worker|KasperS-AI-Art"
)

# ============================================================
# Tuning constants
# ============================================================
BATCH_SIZE=4              # Max concurrent instances per batch
MAX_RETRIES=2             # Retry attempts per operation
RETRY_DELAY=3             # Seconds between retries
HEALTH_CHECK_TIMEOUT=30   # Seconds to wait for healthy processes
HEALTH_CHECK_INTERVAL=3   # Seconds between health polls

# ============================================================
# Command-line flags
# ============================================================
DRY_RUN=false
SKIP_BUILD=false
SKIP_MIGRATIONS=false
SKIP_DEPS=false
SKIP_RESTART=false
SKIP_VERIFY=false
STRICT_VERIFY=false
VERBOSE=false
DEPLOYMENT_WARNINGS=0

# CLI-driven mode (skip menu)
CLI_MODE=""          # "", "all", "instance", "rollback", "rollback-instance", "health"
CLI_INSTANCE=""      # instance number for --instance

# ============================================================
# Runtime state
# ============================================================
SSH_CONTROL_DIR=""
SSH_CONTROL_PATH=""
PARALLEL_TEMP_DIR=""
PARALLEL_PIDS=()

# ============================================================
# Argument parsing
# ============================================================

print_usage() {
    echo "Usage: $0 [OPTIONS]"
    echo ""
    echo "Deployment options:"
    echo "  --all             Deploy to all instances (skip menu)"
    echo "  --instance N      Deploy to instance N (skip menu)"
    echo "  --rollback        Rollback all instances (skip menu)"
    echo "  --health          Run health checks on all instances"
    echo ""
    echo "Phase options:"
    echo "  --dry-run         Show what would be deployed without actually deploying"
    echo "  --skip-build      Skip the build step (use existing dist/)"
    echo "  --skip-deps       Skip installing dependencies"
    echo "  --skip-migrations Skip running database migrations"
    echo "  --skip-restart    Skip restarting PM2 services (sync files only)"
    echo "  --skip-verify     Skip deployment verification checks"
    echo "  --strict          Abort deployment if verification fails"
    echo "  --verbose         Show detailed output"
    echo "  -h, --help        Show this help message"
    echo ""
}

while [[ $# -gt 0 ]]; do
    case $1 in
        --all)          CLI_MODE="all"; shift ;;
        --instance)
            CLI_MODE="instance"
            CLI_INSTANCE="$2"
            shift 2
            ;;
        --rollback)     CLI_MODE="rollback"; shift ;;
        --health)       CLI_MODE="health"; shift ;;
        --dry-run)      DRY_RUN=true; shift ;;
        --skip-build)   SKIP_BUILD=true; shift ;;
        --skip-deps)    SKIP_DEPS=true; shift ;;
        --skip-migrations) SKIP_MIGRATIONS=true; shift ;;
        --skip-restart) SKIP_RESTART=true; shift ;;
        --skip-verify)  SKIP_VERIFY=true; shift ;;
        --strict)       STRICT_VERIFY=true; shift ;;
        --verbose)      VERBOSE=true; shift ;;
        -h|--help)      print_usage; exit 0 ;;
        *)
            echo -e "${RED}Unknown option: $1${NC}"
            print_usage
            exit 1
            ;;
    esac
done

# ============================================================
# Helper: parse instance config
# ============================================================

get_instance_field() {
    local instance_config=$1
    local field_index=$2
    echo "$instance_config" | cut -d'|' -f$field_index
}

# ============================================================
# SSH Multiplexing
# ============================================================

ssh_multiplex_start() {
    SSH_CONTROL_DIR=$(mktemp -d "/tmp/dssh.XXXXXX")
    SSH_CONTROL_PATH="${SSH_CONTROL_DIR}/s"

    if $VERBOSE; then
        echo -e "${DIM}  Opening SSH multiplexed connection...${NC}"
    fi

    ssh -o ControlMaster=yes \
        -o ControlPath="$SSH_CONTROL_PATH" \
        -o ControlPersist=600 \
        -o ServerAliveInterval=30 \
        -o ServerAliveCountMax=10 \
        -o ConnectTimeout=10 \
        -Nf ${SERVER_USER}@${SERVER_HOST}

    if $VERBOSE; then
        echo -e "${DIM}  SSH ControlMaster established${NC}"
    fi
}

ssh_multiplex_stop() {
    if [ -n "$SSH_CONTROL_PATH" ] && [ -e "$SSH_CONTROL_PATH" ]; then
        ssh -o ControlPath="$SSH_CONTROL_PATH" -O exit ${SERVER_USER}@${SERVER_HOST} 2>/dev/null || true
    fi
    if [ -n "$SSH_CONTROL_DIR" ] && [ -d "$SSH_CONTROL_DIR" ]; then
        rm -rf "$SSH_CONTROL_DIR"
    fi
    SSH_CONTROL_PATH=""
    SSH_CONTROL_DIR=""
}

# SSH command wrapper - uses multiplexed connection
ssh_cmd() {
    ssh -o ControlPath="$SSH_CONTROL_PATH" \
        -o ServerAliveInterval=15 \
        -o ServerAliveCountMax=40 \
        ${SERVER_USER}@${SERVER_HOST} "$@"
}

# rsync wrapper - uses multiplexed connection
rsync_cmd() {
    rsync -e "ssh -o ControlPath='$SSH_CONTROL_PATH'" "$@"
}

# ============================================================
# Retry infrastructure
# ============================================================

# with_retry <max_attempts> <delay_secs> <label> <command...>
with_retry() {
    local max_attempts=$1
    local delay=$2
    local label=$3
    shift 3

    local attempt=1
    while true; do
        if "$@"; then
            return 0
        fi

        if [ $attempt -ge $max_attempts ]; then
            return 1
        fi

        attempt=$((attempt + 1))
        echo -e "    ${YELLOW}↻ Retry ${attempt}/${max_attempts} for ${label} (waiting ${delay}s)...${NC}"
        sleep $delay
    done
}

# ============================================================
# Temp directory and cleanup
# ============================================================

setup_temp() {
    PARALLEL_TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/deploy-parallel.XXXXXX")
}

cleanup_all() {
    # Kill any lingering background processes
    for pid in "${PARALLEL_PIDS[@]}"; do
        kill "$pid" 2>/dev/null || true
    done
    PARALLEL_PIDS=()

    if [ -n "$PARALLEL_TEMP_DIR" ] && [ -d "$PARALLEL_TEMP_DIR" ]; then
        rm -rf "$PARALLEL_TEMP_DIR"
    fi

    ssh_multiplex_stop
}

# ============================================================
# Failure tracking (file-based for bash 3.2 compat)
# ============================================================

mark_failed() {
    local phase=$1
    local index=$2
    touch "${PARALLEL_TEMP_DIR}/failed_${phase}_${index}"
}

is_failed() {
    local phase=$1
    local index=$2
    [ -f "${PARALLEL_TEMP_DIR}/failed_${phase}_${index}" ]
}

get_failed_phases() {
    local idx=$1
    local failed=""
    for phase in backup sync verify deps migrate restart health; do
        if is_failed "$phase" "$idx"; then
            [ -n "$failed" ] && failed="${failed}, "
            failed="${failed}${phase}"
        fi
    done
    echo "$failed"
}

# ============================================================
# Phase functions
# ============================================================

create_backup() {
    local instance_dir=$1
    local instance_label=$2

    ssh_cmd "cd ${instance_dir} && if [ -d dist ]; then rm -rf dist.prev 2>/dev/null; cp -a dist dist.prev; fi" || return 1
    return 0
}

sync_files_to_instance() {
    local instance_dir=$1
    local instance_label=$2

    # Safety: refuse to sync if the local dist/ is missing or empty. With
    # rsync --delete that would wipe the remote dist/ and ship nothing —
    # exactly how every instance got bricked the last time.
    if [ ! -d dist ] || [ -z "$(find dist -type f -print -quit 2>/dev/null)" ]; then
        echo -e "    ${RED}✗ Refusing to sync: local dist/ is missing or empty.${NC}"
        echo -e "    ${RED}  Run 'npm run build' first (or remove --skip-build).${NC}"
        return 1
    fi

    local rsync_flags="-az"
    $VERBOSE && rsync_flags="-avz"
    $DRY_RUN && rsync_flags="${rsync_flags}n"

    rsync_cmd $rsync_flags --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        dist/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/dist/ || return 1

    rsync_cmd $rsync_flags --delete \
        db/migrations/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/db/migrations/ || return 1

    rsync_cmd $rsync_flags --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        --exclude ecosystem.config.cjs \
        scripts/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/scripts/ || return 1

    rsync_cmd $rsync_flags \
        package.json package-lock.json \
        ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/ || return 1

    return 0
}

backup_and_sync() {
    local instance_dir=$1
    local instance_label=$2

    if ! $DRY_RUN; then
        create_backup "$instance_dir" "$instance_label" || true
    fi
    sync_files_to_instance "$instance_dir" "$instance_label"
}

# Consolidated verification: single SSH call per instance
verify_deployment() {
    local instance_dir=$1
    local instance_label=$2
    local errors=0

    # Gather all local values first
    local local_dist_count=$(find dist -type f | wc -l | tr -d ' ')
    local local_mig_count=$(find db/migrations -type f -name "*.sql" 2>/dev/null | wc -l | tr -d ' ')

    local local_md5_bot=$(md5 -q dist/bot/index.js 2>/dev/null || md5sum dist/bot/index.js 2>/dev/null | cut -d' ' -f1)
    local local_md5_worker=$(md5 -q dist/workers/relayWorker.js 2>/dev/null || md5sum dist/workers/relayWorker.js 2>/dev/null | cut -d' ' -f1)
    local local_md5_db=$(md5 -q dist/db/index.js 2>/dev/null || md5sum dist/db/index.js 2>/dev/null | cut -d' ' -f1)
    local local_version=$(grep '"version"' package.json | head -1 | awk -F'"' '{print $4}')

    # Single SSH call to gather all remote values
    local remote_data
    remote_data=$(ssh_cmd "bash -s" <<VERIFY_EOF
dir="${instance_dir}"
dist_count=\$(find "\$dir/dist" -type f 2>/dev/null | wc -l | tr -d ' ')
mig_count=\$(find "\$dir/db/migrations" -name "*.sql" -type f 2>/dev/null | wc -l | tr -d ' ')
md5_bot=\$(md5sum "\$dir/dist/bot/index.js" 2>/dev/null | cut -d' ' -f1)
md5_worker=\$(md5sum "\$dir/dist/workers/relayWorker.js" 2>/dev/null | cut -d' ' -f1)
md5_db=\$(md5sum "\$dir/dist/db/index.js" 2>/dev/null | cut -d' ' -f1)
pkg_ver=\$(grep '"version"' "\$dir/package.json" 2>/dev/null | head -1 | awk -F'"' '{print \$4}')
echo "\${dist_count}|\${mig_count}|\${md5_bot}|\${md5_worker}|\${md5_db}|\${pkg_ver}"
VERIFY_EOF
    ) || { echo -e "    ${RED}✗ Could not connect for verification${NC}"; return 1; }

    # Parse pipe-separated remote values
    local remote_dist_count=$(echo "$remote_data" | cut -d'|' -f1)
    local remote_mig_count=$(echo "$remote_data" | cut -d'|' -f2)
    local remote_md5_bot=$(echo "$remote_data" | cut -d'|' -f3)
    local remote_md5_worker=$(echo "$remote_data" | cut -d'|' -f4)
    local remote_md5_db=$(echo "$remote_data" | cut -d'|' -f5)
    local remote_version=$(echo "$remote_data" | cut -d'|' -f6)

    # Compare
    if [ "$local_dist_count" != "$remote_dist_count" ]; then
        echo -e "    ${RED}✗ dist/ file count: local=$local_dist_count remote=$remote_dist_count${NC}"
        errors=$((errors + 1))
    else
        echo -e "    ${GREEN}✓ dist/ files ($local_dist_count)${NC}"
    fi

    if [ "$local_mig_count" != "$remote_mig_count" ]; then
        echo -e "    ${RED}✗ migrations: local=$local_mig_count remote=$remote_mig_count${NC}"
        errors=$((errors + 1))
    else
        echo -e "    ${GREEN}✓ migrations ($local_mig_count)${NC}"
    fi

    local check_pairs="bot/index.js:${local_md5_bot}:${remote_md5_bot} workers/relayWorker.js:${local_md5_worker}:${remote_md5_worker} db/index.js:${local_md5_db}:${remote_md5_db}"
    for pair in $check_pairs; do
        local file_name=$(echo "$pair" | cut -d':' -f1)
        local local_md5=$(echo "$pair" | cut -d':' -f2)
        local remote_md5=$(echo "$pair" | cut -d':' -f3)

        if [ -z "$remote_md5" ]; then
            echo -e "    ${RED}✗ Missing: dist/${file_name}${NC}"
            errors=$((errors + 1))
        elif [ "$local_md5" != "$remote_md5" ]; then
            echo -e "    ${RED}✗ Checksum mismatch: dist/${file_name}${NC}"
            errors=$((errors + 1))
        else
            echo -e "    ${GREEN}✓ dist/${file_name}${NC}"
        fi
    done

    if [ "$local_version" != "$remote_version" ]; then
        echo -e "    ${RED}✗ version: local=$local_version remote=$remote_version${NC}"
        errors=$((errors + 1))
    else
        echo -e "    ${GREEN}✓ version ($local_version)${NC}"
    fi

    [ $errors -eq 0 ]
}

install_deps_on_instance() {
    local instance_dir=$1
    local instance_label=$2

    ssh_cmd "cd ${instance_dir} && npm ci --omit=dev 2>/dev/null || npm install --omit=dev" || return 1
    return 0
}

copy_node_modules_from() {
    local source_dir=$1
    local target_dir=$2
    local target_label=$3

    ssh_cmd "rsync -a --delete ${source_dir}/node_modules/ ${target_dir}/node_modules/" || return 1
    return 0
}

stop_pm2_on_instance() {
    local instance_dir=$1
    local instance_label=$2

    ssh_cmd "cd ${instance_dir} && pm2 stop ecosystem.config.cjs 2>/dev/null" || return 1
    return 0
}

run_migration_on_instance() {
    local instance_dir=$1
    local instance_label=$2

    ssh_cmd "cd ${instance_dir} && timeout 600 npm run migrate" || return 1
    return 0
}

is_bot_deactivated() {
    local instance_dir=$1

    local result
    result=$(ssh_cmd "grep -q '^BOT_DEACTIVATED=true$' ${instance_dir}/.env 2>/dev/null && echo yes || echo no") || echo "no"
    [ "$result" = "yes" ]
}

restart_pm2_on_instance() {
    local instance_dir=$1
    local instance_label=$2

    # Skip deactivated bots
    if is_bot_deactivated "$instance_dir"; then
        echo -e "    ${YELLOW}⊘ ${instance_label} is deactivated, skipping restart${NC}"
        return 0
    fi

    ssh_cmd "cd ${instance_dir} && pm2 restart ecosystem.config.cjs" || return 1
    return 0
}

# ============================================================
# Health check
# ============================================================

health_check_instance() {
    local instance_dir=$1
    local pm2_name=$2
    local worker_name=$3
    local instance_label=$4

    local elapsed=0
    while [ $elapsed -lt $HEALTH_CHECK_TIMEOUT ]; do
        # Match processes by cwd (working directory) instead of name,
        # since each instance has its own ecosystem.config.cjs with custom names.
        local result
        result=$(ssh_cmd "pm2 jlist 2>/dev/null | node -e \"
            let d='';
            process.stdin.on('data',c=>d+=c);
            process.stdin.on('end',()=>{
                try {
                    const procs=JSON.parse(d);
                    const dir='${instance_dir}';
                    const mine=procs.filter(p=>p.pm2_env && p.pm2_env.pm_cwd===dir);
                    if(mine.length===0) { console.log('unhealthy|no_processes_in_'+dir); return; }
                    const now=Date.now();
                    const allOnline=mine.every(p=>p.pm2_env.status==='online');
                    const allStable=mine.every(p=>(now-p.pm2_env.pm_uptime)>5000);
                    if(allOnline && allStable) {
                        console.log('healthy|'+mine.length);
                    } else {
                        const bad=mine.filter(p=>p.pm2_env.status!=='online').map(p=>p.name+':'+p.pm2_env.status).join(',');
                        const unstable=mine.filter(p=>(now-p.pm2_env.pm_uptime)<=5000).map(p=>p.name).join(',');
                        console.log('unhealthy|bad='+bad+'|unstable='+unstable);
                    }
                } catch(e) { console.log('error|'+e.message); }
            });
        \"" 2>/dev/null) || result="error|ssh_failed"

        local status=$(echo "$result" | cut -d'|' -f1)

        if [ "$status" = "healthy" ]; then
            local proc_count=$(echo "$result" | cut -d'|' -f2)
            echo -e "    ${GREEN}✓ ${instance_label} healthy (${proc_count} processes)${NC}"
            return 0
        fi

        sleep $HEALTH_CHECK_INTERVAL
        elapsed=$((elapsed + HEALTH_CHECK_INTERVAL))
    done

    echo -e "    ${RED}✗ ${instance_label} failed health check after ${HEALTH_CHECK_TIMEOUT}s${NC}"
    if $VERBOSE; then
        echo -e "      ${DIM}Last status: ${result}${NC}"
    fi
    return 1
}

# ============================================================
# Rollback
# ============================================================

rollback_instance() {
    local instance_dir=$1
    local instance_label=$2

    echo -e "  ${CYAN}Rolling back ${instance_label}...${NC}"

    # Check if backup exists
    local has_backup
    has_backup=$(ssh_cmd "[ -d ${instance_dir}/dist.prev ] && echo yes || echo no") || {
        echo -e "    ${RED}✗ Cannot connect to check backup${NC}"
        return 1
    }

    if [ "$has_backup" != "yes" ]; then
        echo -e "    ${RED}✗ No dist.prev backup found${NC}"
        return 1
    fi

    # Swap dist and dist.prev
    ssh_cmd "cd ${instance_dir} && rm -rf dist && mv dist.prev dist" || {
        echo -e "    ${RED}✗ Failed to restore backup${NC}"
        return 1
    }

    # Restart PM2 (skip deactivated bots)
    if is_bot_deactivated "$instance_dir"; then
        echo -e "    ${YELLOW}⊘ ${instance_label} is deactivated, skipping restart${NC}"
    else
        ssh_cmd "cd ${instance_dir} && pm2 restart ecosystem.config.cjs" || {
            echo -e "    ${RED}✗ Failed to restart PM2 after rollback${NC}"
            return 1
        }
    fi

    echo -e "    ${GREEN}✓ ${instance_label} rolled back${NC}"
    return 0
}

deploy_rollback() {
    local indices=("$@")

    echo -e "\n${BOLD}${YELLOW}Rolling back ${#indices[@]} instance(s)...${NC}"

    local any_failed=0
    for idx in "${indices[@]}"; do
        local instance="${INSTANCES[$idx]}"
        local dir=$(get_instance_field "$instance" 1)
        local label=$(get_instance_field "$instance" 4)

        if ! rollback_instance "$dir" "$label"; then
            any_failed=1
        fi
    done

    if [ $any_failed -eq 0 ]; then
        echo -e "\n${GREEN}✓ Rollback complete${NC}"
    else
        echo -e "\n${RED}⚠ Some instances failed to rollback${NC}"
    fi

    return $any_failed
}

# ============================================================
# Batched parallel execution
# ============================================================

# run_phase_batched <phase_name> <func_name> <indices_var> [extra_args...]
# Runs func_name for instances in batches of BATCH_SIZE
run_phase_batched() {
    local phase_name=$1
    local func_name=$2
    shift 2

    # Collect instance indices (all by default)
    local indices=()
    for i in "${!INSTANCES[@]}"; do
        indices+=($i)
    done

    local total=${#indices[@]}
    local batch_num=0
    local total_batches=$(( (total + BATCH_SIZE - 1) / BATCH_SIZE ))
    local any_failed=0

    local offset=0
    while [ $offset -lt $total ]; do
        batch_num=$((batch_num + 1))
        local batch_end=$((offset + BATCH_SIZE))
        [ $batch_end -gt $total ] && batch_end=$total

        if [ $total_batches -gt 1 ]; then
            echo -e "  ${DIM}batch ${batch_num}/${total_batches}${NC}"
        fi

        # Launch batch
        PARALLEL_PIDS=()
        local batch_indices=()

        local j=$offset
        while [ $j -lt $batch_end ]; do
            local idx=${indices[$j]}
            local instance="${INSTANCES[$idx]}"
            local dir=$(get_instance_field "$instance" 1)
            local label=$(get_instance_field "$instance" 4)
            local log_file="${PARALLEL_TEMP_DIR}/${phase_name}_${idx}.log"

            (with_retry $MAX_RETRIES $RETRY_DELAY "$label" $func_name "$dir" "$label" "$@") > "$log_file" 2>&1 &
            PARALLEL_PIDS+=($!)
            batch_indices+=($idx)

            j=$((j + 1))
        done

        # Wait for batch
        for k in "${!PARALLEL_PIDS[@]}"; do
            local pid=${PARALLEL_PIDS[$k]}
            local idx=${batch_indices[$k]}
            local instance="${INSTANCES[$idx]}"
            local label=$(get_instance_field "$instance" 4)

            if wait $pid; then
                echo -e "  ${GREEN}✓ ${label}${NC}"
            else
                echo -e "  ${RED}✗ ${label}${NC}"
                mark_failed "$phase_name" "$idx"
                any_failed=1
            fi
        done
        PARALLEL_PIDS=()

        # Show logs for failed instances (always) and all instances (if verbose)
        local m=$offset
        while [ $m -lt $batch_end ]; do
            local idx=${indices[$m]}
            local log_file="${PARALLEL_TEMP_DIR}/${phase_name}_${idx}.log"
            local instance="${INSTANCES[$idx]}"
            local label=$(get_instance_field "$instance" 4)

            if [ -s "$log_file" ]; then
                if is_failed "$phase_name" "$idx" || $VERBOSE; then
                    echo -e "\n  ${CYAN}--- ${label} ---${NC}"
                    sed 's/^/    /' "$log_file"
                fi
            fi
            m=$((m + 1))
        done

        offset=$batch_end
    done

    return $any_failed
}

check_phase_result() {
    local phase_name=$1
    local phase_result=$2

    if [ $phase_result -ne 0 ]; then
        DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
        if $STRICT_VERIFY; then
            echo -e "\n${RED}Phase '${phase_name}' failed. Aborting (--strict mode).${NC}"
            exit 1
        else
            echo -e "  ${YELLOW}Some instances failed. Continuing...${NC}"
        fi
    fi
}

# ============================================================
# Deploy All orchestrator
# ============================================================

deploy_all() {
    set +e

    setup_temp
    trap cleanup_all EXIT INT TERM

    ssh_multiplex_start

    local dry_run_prefix=""
    $DRY_RUN && dry_run_prefix="[DRY-RUN] "

    local total=${#INSTANCES[@]}
    local first_dir=$(get_instance_field "${INSTANCES[0]}" 1)
    local first_label=$(get_instance_field "${INSTANCES[0]}" 4)

    # Count phases for progress display
    local phase_count=1  # sync always runs
    ! $DRY_RUN && ! $SKIP_VERIFY && phase_count=$((phase_count + 1))
    ! $DRY_RUN && ! $SKIP_DEPS && phase_count=$((phase_count + 1))
    ! $DRY_RUN && ! $SKIP_MIGRATIONS && phase_count=$((phase_count + 1))
    ! $DRY_RUN && ! $SKIP_RESTART && phase_count=$((phase_count + 1))
    local current_phase=0

    # ===== Phase: Backup + Sync =====
    current_phase=$((current_phase + 1))
    echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] ${dry_run_prefix}Syncing files to ${total} instances...${NC}"

    run_phase_batched "sync" "backup_and_sync"
    check_phase_result "Sync" $?

    if $DRY_RUN; then
        echo -e "\n${GREEN}[DRY-RUN] Sync complete. Skipping remote operations.${NC}"
        set -e
        return 0
    fi

    # ===== Phase: Verify =====
    if ! $SKIP_VERIFY; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Verifying ${total} instances...${NC}"

        run_phase_batched "verify" "verify_deployment"
        check_phase_result "Verification" $?
    fi

    # ===== Phase: Dependencies =====
    if ! $SKIP_DEPS; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Installing dependencies...${NC}"

        # Step A: npm ci on first instance
        echo -e "  ${CYAN}npm ci on ${first_label}...${NC}"
        local deps_log="${PARALLEL_TEMP_DIR}/deps_primary.log"
        if with_retry $MAX_RETRIES $RETRY_DELAY "$first_label" \
            install_deps_on_instance "$first_dir" "$first_label" > "$deps_log" 2>&1; then
            echo -e "  ${GREEN}✓ ${first_label} (npm ci)${NC}"
            if $VERBOSE; then
                echo -e "\n  ${CYAN}--- ${first_label} (npm ci) ---${NC}"
                sed 's/^/    /' "$deps_log"
            fi
        else
            echo -e "  ${RED}✗ ${first_label} (npm ci)${NC}"
            sed 's/^/    /' "$deps_log"
            mark_failed "deps" "0"
            check_phase_result "Dependencies" 1
        fi

        # Step B: Copy node_modules to remaining instances (batched)
        if ! is_failed "deps" "0" && [ ${#INSTANCES[@]} -gt 1 ]; then
            echo -e "  ${CYAN}Distributing node_modules to remaining instances...${NC}"

            PARALLEL_PIDS=()
            local batch_indices=()
            local remaining=()

            for i in "${!INSTANCES[@]}"; do
                [ $i -eq 0 ] && continue
                remaining+=($i)
            done

            local offset=0
            local rem_total=${#remaining[@]}
            while [ $offset -lt $rem_total ]; do
                local batch_end=$((offset + BATCH_SIZE))
                [ $batch_end -gt $rem_total ] && batch_end=$rem_total

                PARALLEL_PIDS=()
                batch_indices=()

                local j=$offset
                while [ $j -lt $batch_end ]; do
                    local idx=${remaining[$j]}
                    local instance="${INSTANCES[$idx]}"
                    local dir=$(get_instance_field "$instance" 1)
                    local label=$(get_instance_field "$instance" 4)
                    local log_file="${PARALLEL_TEMP_DIR}/deps_copy_${idx}.log"

                    (with_retry $MAX_RETRIES $RETRY_DELAY "$label" \
                        copy_node_modules_from "$first_dir" "$dir" "$label") > "$log_file" 2>&1 &
                    PARALLEL_PIDS+=($!)
                    batch_indices+=($idx)

                    j=$((j + 1))
                done

                for k in "${!PARALLEL_PIDS[@]}"; do
                    local pid=${PARALLEL_PIDS[$k]}
                    local idx=${batch_indices[$k]}
                    local instance="${INSTANCES[$idx]}"
                    local label=$(get_instance_field "$instance" 4)

                    if wait $pid; then
                        echo -e "  ${GREEN}✓ ${label} (node_modules)${NC}"
                    else
                        echo -e "  ${RED}✗ ${label} (node_modules)${NC}"
                        mark_failed "deps" "$idx"
                    fi
                done
                PARALLEL_PIDS=()

                # Show logs for failures
                local m=$offset
                while [ $m -lt $batch_end ]; do
                    local idx=${remaining[$m]}
                    if is_failed "deps" "$idx"; then
                        local log_file="${PARALLEL_TEMP_DIR}/deps_copy_${idx}.log"
                        if [ -s "$log_file" ]; then
                            local instance="${INSTANCES[$idx]}"
                            local label=$(get_instance_field "$instance" 4)
                            echo -e "\n  ${CYAN}--- ${label} ---${NC}"
                            sed 's/^/    /' "$log_file"
                        fi
                    fi
                    m=$((m + 1))
                done

                offset=$batch_end
            done
        fi
    fi

    # ===== Phase: Serialized Migrations =====
    if ! $SKIP_MIGRATIONS; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Running migrations (serialized)...${NC}"

        for i in "${!INSTANCES[@]}"; do
            local instance="${INSTANCES[$i]}"
            local dir=$(get_instance_field "$instance" 1)
            local label=$(get_instance_field "$instance" 4)

            # Stop PM2 before migration to release DB locks
            ssh_cmd "cd ${dir} && pm2 stop ecosystem.config.cjs 2>/dev/null" || true

            local mig_log="${PARALLEL_TEMP_DIR}/migrate_${i}.log"
            if with_retry $MAX_RETRIES $RETRY_DELAY "$label" \
                run_migration_on_instance "$dir" "$label" > "$mig_log" 2>&1; then
                echo -e "  ${GREEN}✓ ${label}${NC}"
            else
                echo -e "  ${RED}✗ ${label}${NC}"
                mark_failed "migrate" "$i"
                DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
                if $VERBOSE || true; then
                    sed 's/^/    /' "$mig_log"
                fi
                if $STRICT_VERIFY; then
                    echo -e "\n${RED}Migration failed. Aborting (--strict mode).${NC}"
                    exit 1
                fi
            fi
        done
    fi

    # ===== Phase: Rolling Restart + Health Checks =====
    if ! $SKIP_RESTART; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Rolling restart with health checks...${NC}"

        local total_batches=$(( (total + BATCH_SIZE - 1) / BATCH_SIZE ))
        local batch_num=0
        local offset=0

        while [ $offset -lt $total ]; do
            batch_num=$((batch_num + 1))
            local batch_end=$((offset + BATCH_SIZE))
            [ $batch_end -gt $total ] && batch_end=$total

            if [ $total_batches -gt 1 ]; then
                echo -e "  ${DIM}batch ${batch_num}/${total_batches}${NC}"
            fi

            # Stop instances in this batch (if not already stopped by migration phase)
            local j=$offset
            while [ $j -lt $batch_end ]; do
                local instance="${INSTANCES[$j]}"
                local dir=$(get_instance_field "$instance" 1)
                local label=$(get_instance_field "$instance" 4)

                if $SKIP_MIGRATIONS; then
                    # Only need to stop if we didn't already stop for migrations
                    ssh_cmd "cd ${dir} && pm2 stop ecosystem.config.cjs 2>/dev/null" || true
                fi
                j=$((j + 1))
            done

            # Restart instances in this batch (parallel within batch)
            PARALLEL_PIDS=()
            local batch_indices=()

            j=$offset
            while [ $j -lt $batch_end ]; do
                local instance="${INSTANCES[$j]}"
                local dir=$(get_instance_field "$instance" 1)
                local label=$(get_instance_field "$instance" 4)
                local log_file="${PARALLEL_TEMP_DIR}/restart_${j}.log"

                (with_retry $MAX_RETRIES $RETRY_DELAY "$label" \
                    restart_pm2_on_instance "$dir" "$label") > "$log_file" 2>&1 &
                PARALLEL_PIDS+=($!)
                batch_indices+=($j)

                j=$((j + 1))
            done

            # Wait for restarts
            for k in "${!PARALLEL_PIDS[@]}"; do
                local pid=${PARALLEL_PIDS[$k]}
                local idx=${batch_indices[$k]}
                local instance="${INSTANCES[$idx]}"
                local label=$(get_instance_field "$instance" 4)

                if wait $pid; then
                    echo -e "  ${GREEN}✓ ${label} restarted${NC}"
                else
                    echo -e "  ${RED}✗ ${label} restart failed${NC}"
                    mark_failed "restart" "$idx"
                fi
            done
            PARALLEL_PIDS=()

            # Health check this batch (parallel within batch)
            echo -e "  ${DIM}checking health...${NC}"
            PARALLEL_PIDS=()
            batch_indices=()

            j=$offset
            while [ $j -lt $batch_end ]; do
                local instance="${INSTANCES[$j]}"
                local dir=$(get_instance_field "$instance" 1)
                local pm2_name=$(get_instance_field "$instance" 2)
                local worker_name=$(get_instance_field "$instance" 3)
                local label=$(get_instance_field "$instance" 4)

                if ! is_failed "restart" "$j" && ! is_bot_deactivated "$dir"; then
                    health_check_instance "$dir" "$pm2_name" "$worker_name" "$label" &
                    PARALLEL_PIDS+=($!)
                    batch_indices+=($j)
                fi
                j=$((j + 1))
            done

            for k in "${!PARALLEL_PIDS[@]}"; do
                local pid=${PARALLEL_PIDS[$k]}
                local idx=${batch_indices[$k]}

                if ! wait $pid; then
                    mark_failed "health" "$idx"
                    DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
                fi
            done
            PARALLEL_PIDS=()

            # If strict and any health failures in this batch, abort
            if $STRICT_VERIFY; then
                j=$offset
                while [ $j -lt $batch_end ]; do
                    if is_failed "health" "$j"; then
                        echo -e "\n${RED}Health check failed. Aborting (--strict mode).${NC}"
                        echo -e "${YELLOW}Remaining instances were not restarted.${NC}"
                        exit 1
                    fi
                    j=$((j + 1))
                done
            fi

            offset=$batch_end
        done
    fi

    # ===== Summary =====
    echo -e "\n${BOLD}Per-Instance Results:${NC}"
    for i in "${!INSTANCES[@]}"; do
        local instance="${INSTANCES[$i]}"
        local label=$(get_instance_field "$instance" 4)
        local failed_phases=$(get_failed_phases "$i")

        if [ -z "$failed_phases" ]; then
            echo -e "  ${GREEN}✓ ${label}${NC}"
        else
            echo -e "  ${RED}✗ ${label} (failed: ${failed_phases})${NC}"
        fi
    done

    set -e
}

# ============================================================
# Single-instance deploy
# ============================================================

deploy_to_instance() {
    local instance_dir=$1
    local pm2_name=$2
    local pm2_worker_name=$3
    local instance_label=$4

    echo -e "${YELLOW}Deploying to ${instance_label}...${NC}"

    local dry_run_prefix=""
    $DRY_RUN && dry_run_prefix="[DRY-RUN] "

    # Backup + Sync
    echo "  → ${dry_run_prefix}Syncing files..."
    if ! with_retry $MAX_RETRIES $RETRY_DELAY "$instance_label" \
        backup_and_sync "$instance_dir" "$instance_label"; then
        echo -e "${RED}  ✗ Sync failed${NC}"
        return 1
    fi

    # Verify
    if ! $DRY_RUN && ! $SKIP_VERIFY; then
        echo "  → Verifying..."
        if ! verify_deployment "$instance_dir" "$instance_label"; then
            echo -e "${RED}  ✗ Verification failed${NC}"
            DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
            if $STRICT_VERIFY; then
                echo -e "${RED}    Aborting (--strict mode).${NC}"
                return 1
            fi
        fi
    fi

    if $DRY_RUN; then
        echo -e "${GREEN}  ✓ ${dry_run_prefix}Sync complete for ${instance_label}${NC}\n"
        return 0
    fi

    # Dependencies
    if ! $SKIP_DEPS; then
        echo "  → Installing dependencies..."
        if ! with_retry $MAX_RETRIES $RETRY_DELAY "$instance_label" \
            install_deps_on_instance "$instance_dir" "$instance_label"; then
            echo -e "${RED}  ✗ Dependencies failed${NC}"
            DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
        fi
    fi

    # Stop PM2
    if ! $SKIP_MIGRATIONS || ! $SKIP_RESTART; then
        echo "  → Stopping PM2..."
        ssh_cmd "cd ${instance_dir} && pm2 stop ecosystem.config.cjs 2>/dev/null" || true
    fi

    # Migrations
    if ! $SKIP_MIGRATIONS; then
        echo "  → Running migrations..."
        if ! with_retry $MAX_RETRIES $RETRY_DELAY "$instance_label" \
            run_migration_on_instance "$instance_dir" "$instance_label"; then
            echo -e "${RED}  ✗ Migration failed${NC}"
            DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
            if $STRICT_VERIFY; then
                return 1
            fi
        fi
    fi

    # Restart + Health check
    if ! $SKIP_RESTART; then
        if is_bot_deactivated "$instance_dir"; then
            echo -e "  ${YELLOW}⊘ ${instance_label} is deactivated, skipping restart${NC}"
        else
            echo "  → Restarting PM2..."
            if with_retry $MAX_RETRIES $RETRY_DELAY "$instance_label" \
                restart_pm2_on_instance "$instance_dir" "$instance_label"; then
                echo "  → Checking health..."
                if ! health_check_instance "$instance_dir" "$pm2_name" "$pm2_worker_name" "$instance_label"; then
                    DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
                fi
            else
                echo -e "${RED}  ✗ Restart failed${NC}"
                DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
            fi
        fi
    fi

    echo -e "${GREEN}  ✓ ${instance_label} deployed${NC}\n"
}

# ============================================================
# Health check all instances
# ============================================================

health_check_all() {
    echo -e "\n${BOLD}${YELLOW}Health checking ${#INSTANCES[@]} instances...${NC}\n"

    local any_failed=0
    for i in "${!INSTANCES[@]}"; do
        local instance="${INSTANCES[$i]}"
        local dir=$(get_instance_field "$instance" 1)
        local pm2_name=$(get_instance_field "$instance" 2)
        local worker_name=$(get_instance_field "$instance" 3)
        local label=$(get_instance_field "$instance" 4)

        if ! health_check_instance "$dir" "$pm2_name" "$worker_name" "$label"; then
            any_failed=1
        fi
    done

    if [ $any_failed -eq 0 ]; then
        echo -e "\n${GREEN}✓ All instances healthy${NC}"
    else
        echo -e "\n${RED}⚠ Some instances unhealthy${NC}"
    fi
}

# ============================================================
# Pre-flight checks
# ============================================================

run_preflight_checks() {
    local errors=0

    echo -e "${YELLOW}Pre-flight checks...${NC}"

    if ! command -v npm &> /dev/null; then
        echo -e "  ${RED}✗ npm not found${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ npm${NC}"
    fi

    if ! command -v rsync &> /dev/null; then
        echo -e "  ${RED}✗ rsync not found${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ rsync${NC}"
    fi

    # Test SSH connectivity
    if ! ssh -o ConnectTimeout=5 -o BatchMode=yes ${SERVER_USER}@${SERVER_HOST} "echo ok" &> /dev/null; then
        echo -e "  ${RED}✗ Cannot connect to ${SERVER_HOST}${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ SSH to ${SERVER_HOST}${NC}"
    fi

    if [ ! -f "package.json" ]; then
        echo -e "  ${RED}✗ package.json not found${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ package.json${NC}"
    fi

    # Note: missing/incomplete dist/ is no longer a preflight error —
    # run_build() self-corrects (and also runs for rollback flows that
    # don't need a local dist at all).

    echo ""

    if [ $errors -gt 0 ]; then
        echo -e "${RED}Pre-flight failed. Aborting.${NC}"
        exit 1
    fi
}

# ============================================================
# Display deployment info
# ============================================================

show_deployment_info() {
    echo -e "${BLUE}=== AnonLobby Bot - Deployment ===${NC}\n"

    local version=$(grep '"version"' package.json | head -1 | awk -F'"' '{print $4}')
    echo -e "${CYAN}Version:${NC} ${version}"

    if git rev-parse --git-dir > /dev/null 2>&1; then
        local branch=$(git branch --show-current)
        local commit=$(git rev-parse --short HEAD)
        local uncommitted=$(git status --porcelain | wc -l | tr -d ' ')

        echo -e "${CYAN}Branch:${NC}  ${branch}"
        echo -e "${CYAN}Commit:${NC}  ${commit}"

        if [ "$uncommitted" -gt 0 ]; then
            echo -e "${YELLOW}Warning:${NC} ${uncommitted} uncommitted changes"
        fi
    fi

    local flags=""
    $DRY_RUN && flags="${flags} --dry-run"
    $SKIP_BUILD && flags="${flags} --skip-build"
    $SKIP_DEPS && flags="${flags} --skip-deps"
    $SKIP_MIGRATIONS && flags="${flags} --skip-migrations"
    $SKIP_RESTART && flags="${flags} --skip-restart"
    $SKIP_VERIFY && flags="${flags} --skip-verify"
    $STRICT_VERIFY && flags="${flags} --strict"
    $VERBOSE && flags="${flags} --verbose"

    if [ -n "$flags" ]; then
        echo -e "${CYAN}Flags:${NC}  ${flags}"
    fi

    echo ""
}

# ============================================================
# Menu
# ============================================================

display_menu() {
    echo "Select deployment target:" >&2

    echo "  1) Deploy All (${#INSTANCES[@]} instances) — recommended" >&2

    local i=2
    for instance in "${INSTANCES[@]}"; do
        local dir=$(get_instance_field "$instance" 1)
        local label=$(get_instance_field "$instance" 4)
        echo "  ${i}) ${label} (${dir})" >&2
        i=$((i + 1))
    done

    local rollback_all_choice=$i
    echo "  ${i}) Rollback All" >&2
    i=$((i + 1))

    local health_choice=$i
    echo "  ${i}) Health Check All" >&2
    i=$((i + 1))

    local cancel_choice=$i
    echo "  ${i}) Cancel" >&2

    echo "" >&2
    read -p "Enter your choice (1-${i}): " choice

    if ! [[ "$choice" =~ ^[0-9]+$ ]]; then
        echo -e "${RED}Invalid choice.${NC}" >&2
        exit 1
    fi

    if [ "$choice" -eq "$cancel_choice" ]; then
        echo -e "${RED}Cancelled.${NC}" >&2
        exit 0
    elif [ "$choice" -lt 1 ] || [ "$choice" -gt "$cancel_choice" ]; then
        echo -e "${RED}Invalid choice.${NC}" >&2
        exit 1
    fi

    echo "$choice"
}

# ============================================================
# Build step
# ============================================================

# Files that *must* exist after a successful build. If any are missing the
# deploy is unsafe — `rsync --delete` would wipe the remote tree without
# replacing it.
REQUIRED_DIST_FILES=(
    "dist/bot/index.js"
    "dist/utils/config.js"
    "dist/db/index.js"
    "dist/workers/relayWorker.js"
)

# Returns 0 if every REQUIRED_DIST_FILES path exists locally.
# Prints details on failure when $1 is "verbose".
local_build_is_complete() {
    local missing=()
    local f
    for f in "${REQUIRED_DIST_FILES[@]}"; do
        [ -f "$f" ] || missing+=("$f")
    done
    if [ ${#missing[@]} -gt 0 ]; then
        if [ "${1:-}" = "verbose" ]; then
            echo -e "    ${RED}✗ Missing built files:${NC}"
            for f in "${missing[@]}"; do
                echo -e "      ${RED}- $f${NC}"
            done
        fi
        return 1
    fi
    return 0
}

run_build() {
    # If the operator passed --skip-build but the dist/ tree is broken or
    # missing, override and build anyway. A silent skip here is what bricks
    # every instance via rsync --delete.
    if $SKIP_BUILD && ! $DRY_RUN; then
        if ! local_build_is_complete; then
            echo -e "${YELLOW}⚠ --skip-build set, but local dist/ is missing or incomplete.${NC}"
            echo -e "${YELLOW}  Forcing a build to avoid wiping remote instances.${NC}\n"
            SKIP_BUILD=false
        else
            echo -e "\n${YELLOW}Skipping build (--skip-build, dist/ verified)${NC}\n"
            return 0
        fi
    fi

    if $SKIP_BUILD; then
        # Dry-run path with --skip-build: just announce and move on.
        echo -e "\n${YELLOW}Skipping build (--skip-build, dry-run)${NC}\n"
        return 0
    fi

    echo -e "${YELLOW}Step 1: Cleaning dist/...${NC}"
    if ! $DRY_RUN; then
        if ! rm -rf dist 2>/dev/null; then
            echo -e "${YELLOW}  ⚠ rm failed, retrying...${NC}"
            sleep 2
            rm -rf dist || {
                find dist -type f -delete 2>/dev/null || true
                find dist -type d -empty -delete 2>/dev/null || true
            }
        fi
        # Wipe tsc's incremental cache too — stale .tsbuildinfo can result
        # in tsc emitting nothing into the cleaned dist/.
        rm -f tsconfig.tsbuildinfo 2>/dev/null || true
    fi
    echo -e "${GREEN}✓ Cleaned${NC}\n"

    echo -e "${YELLOW}Step 2: Building...${NC}"
    if ! $DRY_RUN; then
        if ! npm run build; then
            echo -e "\n${RED}✗ npm run build failed. Aborting deploy.${NC}"
            exit 1
        fi
    else
        echo "[DRY-RUN] Would run: npm run build"
    fi
    echo -e "${GREEN}✓ Build complete${NC}\n"

    # Verify the build actually produced the files we'll ship.
    if ! $DRY_RUN; then
        echo -e "${YELLOW}Step 2a: Verifying local build output...${NC}"
        if ! local_build_is_complete verbose; then
            echo -e "\n${RED}✗ Build did not produce the expected files. Aborting deploy.${NC}"
            echo -e "${RED}  Without these, rsync --delete would wipe the remote instances.${NC}"
            exit 1
        fi
        local file_count=$(find dist -type f | wc -l | tr -d ' ')
        echo -e "${GREEN}✓ Build verified ($file_count files in dist/)${NC}\n"
    fi
}

# ============================================================
# Main
# ============================================================

main() {
    show_deployment_info
    run_preflight_checks

    local choice=""
    local num_instances=${#INSTANCES[@]}
    local all_choice=1
    local rollback_all_choice=$((num_instances + 2))
    local health_choice=$((num_instances + 3))

    # Handle CLI mode (skip menu)
    if [ "$CLI_MODE" = "all" ]; then
        choice=1
    elif [ "$CLI_MODE" = "instance" ]; then
        if [ -z "$CLI_INSTANCE" ] || ! [[ "$CLI_INSTANCE" =~ ^[0-9]+$ ]] \
            || [ "$CLI_INSTANCE" -lt 1 ] || [ "$CLI_INSTANCE" -gt "$num_instances" ]; then
            echo -e "${RED}Invalid instance number: ${CLI_INSTANCE} (must be 1-${num_instances})${NC}"
            exit 1
        fi
        choice=$((CLI_INSTANCE + 1))
    elif [ "$CLI_MODE" = "rollback" ]; then
        choice=$rollback_all_choice
    elif [ "$CLI_MODE" = "health" ]; then
        choice=$health_choice
    else
        choice=$(display_menu)
    fi

    local start_time=$(date +%s)

    # === Deploy All ===
    if [ "$choice" -eq "$all_choice" ]; then
        if [ "$CLI_MODE" != "all" ]; then
            echo ""
            echo -e "${YELLOW}${BOLD}Deploy to ALL ${num_instances} instances?${NC}"
            read -p "Confirm (yes/no): " confirm
            if [ "$confirm" != "yes" ] && [ "$confirm" != "y" ]; then
                echo -e "${RED}Cancelled.${NC}"
                exit 0
            fi
        fi

        run_build

        echo -e "${YELLOW}Step 3: Deploying to production...${NC}"
        deploy_all

    # === Rollback All ===
    elif [ "$choice" -eq "$rollback_all_choice" ]; then
        echo ""
        echo -e "${YELLOW}${BOLD}Rollback ALL ${num_instances} instances to previous version?${NC}"
        read -p "Confirm (yes/no): " confirm
        if [ "$confirm" != "yes" ] && [ "$confirm" != "y" ]; then
            echo -e "${RED}Cancelled.${NC}"
            exit 0
        fi

        setup_temp
        trap cleanup_all EXIT INT TERM
        ssh_multiplex_start

        local all_indices=()
        for i in "${!INSTANCES[@]}"; do
            all_indices+=($i)
        done
        deploy_rollback "${all_indices[@]}"

    # === Health Check ===
    elif [ "$choice" -eq "$health_choice" ]; then
        setup_temp
        trap cleanup_all EXIT INT TERM
        ssh_multiplex_start
        health_check_all

    # === Single Instance ===
    else
        local instance_idx=$((choice - 2))
        local instance="${INSTANCES[$instance_idx]}"
        local dir=$(get_instance_field "$instance" 1)
        local pm2_name=$(get_instance_field "$instance" 2)
        local worker_name=$(get_instance_field "$instance" 3)
        local label=$(get_instance_field "$instance" 4)

        run_build

        echo -e "${YELLOW}Step 3: Deploying to production...${NC}"

        setup_temp
        trap cleanup_all EXIT INT TERM
        ssh_multiplex_start

        deploy_to_instance "$dir" "$pm2_name" "$worker_name" "$label"
    fi

    local end_time=$(date +%s)
    local duration=$((end_time - start_time))

    # Final summary
    echo ""
    if [ $DEPLOYMENT_WARNINGS -gt 0 ]; then
        echo -e "${YELLOW}=== Complete with ${DEPLOYMENT_WARNINGS} warning(s) ===${NC}"
    else
        echo -e "${GREEN}=== Deployment Complete ===${NC}"
    fi
    echo -e "Duration: ${duration}s"
    echo ""

    if ! $DRY_RUN && [ "$choice" -ne "$health_choice" ]; then
        echo -e "Quick commands:"
        echo -e "  ${CYAN}Status:${NC}   ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 list\""
        echo -e "  ${CYAN}Health:${NC}   $0 --health"
        echo -e "  ${CYAN}Rollback:${NC} $0 --rollback"
    fi
}

main
