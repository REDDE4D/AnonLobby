#!/bin/bash

# Interactive deployment script for AnonLobby bot
# Allows choosing which production instance to deploy to
# Supports parallel deployment to all instances for faster deploys

set -e  # Exit on error

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# Server configuration
SERVER_USER="redde4d"
SERVER_HOST="10.25.25.21"

# Instance configuration using arrays for cleaner management
# Format: "directory|pm2_name|worker_name|label"
INSTANCES=(
    "/home/redde4d/lobbybot|NutHouse|NutHouse-worker|NutHouse (Primary)"
    "/home/redde4d/lob|SilentLobby|SilentLobby-worker|SilentLobby"
    "/home/redde4d/todlob|ToddLobby|ToddLobby-worker|ToddLobby"
    "/home/redde4d/lobby3|NoRules|NoRules-worker|NoRules"
    "/home/redde4d/galaxus|Galaxus|Galaxus-worker|Galaxus"
    "/home/redde4d/bluelagoon|BlueLagoon|BlueLagoon-worker|BlueLagoon"
    "/home/redde4d/bots/bmg_2026|BMG2026|BMG2026-worker|BMG2026"
    "/home/redde4d/bots/testbot|Test|Test-worker|Test"
    "/home/redde4d/bots/bmg_topics|BMGTopics|BMGTopics-worker|BMGTopics"
)

# Parse command line arguments
DRY_RUN=false
SKIP_BUILD=false
SKIP_MIGRATIONS=false
SKIP_DEPS=false
SKIP_RESTART=false
SKIP_VERIFY=false
STRICT_VERIFY=false
VERBOSE=false
DEPLOYMENT_WARNINGS=0

# Parallel deployment state
PARALLEL_TEMP_DIR=""
PARALLEL_PIDS=()

print_usage() {
    echo "Usage: $0 [OPTIONS]"
    echo ""
    echo "Options:"
    echo "  --dry-run         Show what would be deployed without actually deploying"
    echo "  --skip-build      Skip the build step (use existing dist/)"
    echo "  --skip-deps       Skip installing dependencies (npm ci/install)"
    echo "  --skip-migrations Skip running database migrations"
    echo "  --skip-restart    Skip restarting PM2 services (sync files only)"
    echo "  --skip-verify     Skip deployment verification checks"
    echo "  --strict          Abort deployment if verification fails"
    echo "  --verbose         Show detailed rsync output"
    echo "  -h, --help        Show this help message"
    echo ""
}

while [[ $# -gt 0 ]]; do
    case $1 in
        --dry-run)
            DRY_RUN=true
            shift
            ;;
        --skip-build)
            SKIP_BUILD=true
            shift
            ;;
        --skip-deps)
            SKIP_DEPS=true
            shift
            ;;
        --skip-migrations)
            SKIP_MIGRATIONS=true
            shift
            ;;
        --skip-restart)
            SKIP_RESTART=true
            shift
            ;;
        --skip-verify)
            SKIP_VERIFY=true
            shift
            ;;
        --strict)
            STRICT_VERIFY=true
            shift
            ;;
        --verbose)
            VERBOSE=true
            shift
            ;;
        -h|--help)
            print_usage
            exit 0
            ;;
        *)
            echo -e "${RED}Unknown option: $1${NC}"
            print_usage
            exit 1
            ;;
    esac
done

# Helper function to parse instance configuration
get_instance_field() {
    local instance_config=$1
    local field_index=$2
    echo "$instance_config" | cut -d'|' -f$field_index
}

# ============================================================
# Parallel deployment infrastructure
# ============================================================

setup_parallel_temp() {
    PARALLEL_TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/deploy-parallel.XXXXXX")
    trap cleanup_parallel EXIT INT TERM
}

cleanup_parallel() {
    # Kill any lingering background processes
    for pid in "${PARALLEL_PIDS[@]}"; do
        kill "$pid" 2>/dev/null || true
    done
    PARALLEL_PIDS=()

    if [ -n "$PARALLEL_TEMP_DIR" ] && [ -d "$PARALLEL_TEMP_DIR" ]; then
        rm -rf "$PARALLEL_TEMP_DIR"
    fi
}

# Mark a phase as failed for a given instance index (file-based for bash 3.2 compat)
mark_failed() {
    local phase=$1
    local index=$2
    touch "${PARALLEL_TEMP_DIR}/failed_${phase}_${index}"
}

# Check if a phase failed for a given instance index
is_failed() {
    local phase=$1
    local index=$2
    [ -f "${PARALLEL_TEMP_DIR}/failed_${phase}_${index}" ]
}

# Get comma-separated list of failed phases for an instance
get_failed_phases() {
    local idx=$1
    local failed=""
    for phase in sync verify deps migrate restart; do
        if is_failed "$phase" "$idx"; then
            [ -n "$failed" ] && failed="${failed}, "
            failed="${failed}${phase}"
        fi
    done
    echo "$failed"
}

# ============================================================
# Decomposed phase functions (for parallel execution)
# ============================================================

sync_files_to_instance() {
    local instance_dir=$1
    local instance_label=$2

    local rsync_flags="-az"
    $VERBOSE && rsync_flags="-avz"
    $DRY_RUN && rsync_flags="${rsync_flags}n"

    echo "Syncing dist/ to ${instance_label}..."
    rsync $rsync_flags --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        dist/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/dist/ || return 1

    echo "Syncing db/migrations/ to ${instance_label}..."
    rsync $rsync_flags --delete \
        db/migrations/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/db/migrations/ || return 1

    echo "Syncing scripts/ to ${instance_label}..."
    rsync $rsync_flags --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        --exclude ecosystem.config.cjs \
        scripts/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/scripts/ || return 1

    echo "Syncing package.json to ${instance_label}..."
    rsync $rsync_flags \
        package.json package-lock.json \
        ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/ || return 1

    return 0
}

verify_deployment_wrapper() {
    local instance_dir=$1
    local instance_label=$2

    verify_deployment "$instance_dir" "$instance_label"
    local errors=$?
    [ $errors -eq 0 ]
}

install_deps_on_instance() {
    local instance_dir=$1
    local instance_label=$2

    echo "Installing dependencies on ${instance_label}..."
    ssh ${SERVER_USER}@${SERVER_HOST} \
        "cd ${instance_dir} && npm ci --omit=dev 2>/dev/null || npm install --omit=dev" || return 1
    return 0
}

copy_node_modules_from() {
    local source_dir=$1
    local target_dir=$2
    local target_label=$3

    echo "Copying node_modules to ${target_label} (server-side)..."
    ssh ${SERVER_USER}@${SERVER_HOST} \
        "rsync -a --delete ${source_dir}/node_modules/ ${target_dir}/node_modules/" || return 1
    return 0
}

run_migration_on_instance() {
    local instance_dir=$1
    local instance_label=$2

    echo "Running migrations on ${instance_label}..."
    ssh ${SERVER_USER}@${SERVER_HOST} "cd ${instance_dir} && npm run migrate" || return 1
    return 0
}

restart_pm2_on_instance() {
    local instance_dir=$1
    local instance_label=$2

    echo "Restarting PM2 on ${instance_label}..."
    ssh ${SERVER_USER}@${SERVER_HOST} "cd ${instance_dir} && pm2 restart ecosystem.config.cjs" || return 1
    return 0
}

# ============================================================
# Generic parallel phase runner
# ============================================================

# run_phase_parallel <phase_name> <function_name> [extra_args...]
# Runs function_name for each instance in parallel, collects output
run_phase_parallel() {
    local phase_name=$1
    local func_name=$2
    shift 2

    PARALLEL_PIDS=()
    local indices=()

    for i in "${!INSTANCES[@]}"; do
        local instance="${INSTANCES[$i]}"
        local dir=$(get_instance_field "$instance" 1)
        local label=$(get_instance_field "$instance" 4)
        local log_file="${PARALLEL_TEMP_DIR}/${phase_name}_${i}.log"

        $func_name "$dir" "$label" "$@" > "$log_file" 2>&1 &
        PARALLEL_PIDS+=($!)
        indices+=($i)
    done

    # Wait for all and collect results
    local any_failed=0
    for j in "${!PARALLEL_PIDS[@]}"; do
        local pid=${PARALLEL_PIDS[$j]}
        local idx=${indices[$j]}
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
    for i in "${!INSTANCES[@]}"; do
        local log_file="${PARALLEL_TEMP_DIR}/${phase_name}_${i}.log"
        local instance="${INSTANCES[$i]}"
        local label=$(get_instance_field "$instance" 4)

        if [ -s "$log_file" ]; then
            if is_failed "$phase_name" "$i" || $VERBOSE; then
                echo -e "\n  ${CYAN}--- ${label} ---${NC}"
                sed 's/^/    /' "$log_file"
            fi
        fi
    done

    return $any_failed
}

# Check phase result and abort if --strict
check_phase_result() {
    local phase_name=$1
    local phase_result=$2

    if [ $phase_result -ne 0 ]; then
        DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))
        if $STRICT_VERIFY; then
            echo -e "\n${RED}Phase '${phase_name}' had failures. Aborting (--strict mode).${NC}"
            exit 1
        else
            echo -e "  ${YELLOW}Some instances failed. Continuing (use --strict to abort on failure).${NC}"
        fi
    fi
}

# ============================================================
# Parallel deployment orchestrator (for "All Instances")
# ============================================================

deploy_all_parallel() {
    # Disable set -e for parallel error tracking (wait returns non-zero for failed bg jobs)
    set +e

    setup_parallel_temp

    local dry_run_prefix=""
    $DRY_RUN && dry_run_prefix="[DRY-RUN] "

    local total=${#INSTANCES[@]}
    local first_dir=$(get_instance_field "${INSTANCES[0]}" 1)
    local first_label=$(get_instance_field "${INSTANCES[0]}" 4)

    # Count total phases for display
    local phase_count=0
    phase_count=$((phase_count + 1))  # sync always runs
    ! $DRY_RUN && ! $SKIP_VERIFY && phase_count=$((phase_count + 1))
    ! $DRY_RUN && ! $SKIP_DEPS && phase_count=$((phase_count + 1))
    ! $DRY_RUN && ! $SKIP_MIGRATIONS && phase_count=$((phase_count + 1))
    ! $DRY_RUN && ! $SKIP_RESTART && phase_count=$((phase_count + 1))
    local current_phase=0

    # ===== Phase: Parallel File Sync =====
    current_phase=$((current_phase + 1))
    echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] ${dry_run_prefix}Syncing files to ${total} instances in parallel...${NC}"

    run_phase_parallel "sync" "sync_files_to_instance"
    check_phase_result "File Sync" $?

    # Stop here if dry-run
    if $DRY_RUN; then
        echo -e "\n${GREEN}[DRY-RUN] All sync phases complete. Skipping remote operations.${NC}"
        set -e
        return 0
    fi

    # ===== Phase: Parallel Verification =====
    if ! $SKIP_VERIFY; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Verifying deployments on ${total} instances...${NC}"

        run_phase_parallel "verify" "verify_deployment_wrapper"
        check_phase_result "Verification" $?
    fi

    # ===== Phase: Install Dependencies =====
    if ! $SKIP_DEPS; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Installing dependencies...${NC}"

        # Step A: npm ci on first instance
        echo -e "  ${CYAN}npm ci on ${first_label}...${NC}"
        local deps_log="${PARALLEL_TEMP_DIR}/deps_primary.log"
        if install_deps_on_instance "$first_dir" "$first_label" > "$deps_log" 2>&1; then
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

        # Step B: Parallel server-side rsync of node_modules to remaining instances
        if ! is_failed "deps" "0" && [ ${#INSTANCES[@]} -gt 1 ]; then
            echo -e "  ${CYAN}Distributing node_modules to ${total-1} remaining instances...${NC}"

            PARALLEL_PIDS=()
            local indices=()

            for i in "${!INSTANCES[@]}"; do
                [ $i -eq 0 ] && continue
                local instance="${INSTANCES[$i]}"
                local dir=$(get_instance_field "$instance" 1)
                local label=$(get_instance_field "$instance" 4)
                local log_file="${PARALLEL_TEMP_DIR}/deps_copy_${i}.log"

                copy_node_modules_from "$first_dir" "$dir" "$label" > "$log_file" 2>&1 &
                PARALLEL_PIDS+=($!)
                indices+=($i)
            done

            local deps_failed=0
            for j in "${!PARALLEL_PIDS[@]}"; do
                local pid=${PARALLEL_PIDS[$j]}
                local idx=${indices[$j]}
                local instance="${INSTANCES[$idx]}"
                local label=$(get_instance_field "$instance" 4)

                if wait $pid; then
                    echo -e "  ${GREEN}✓ ${label} (node_modules)${NC}"
                else
                    echo -e "  ${RED}✗ ${label} (node_modules)${NC}"
                    mark_failed "deps" "$idx"
                    deps_failed=1
                fi
            done
            PARALLEL_PIDS=()

            # Show logs for failed copies
            for i in "${!INSTANCES[@]}"; do
                [ $i -eq 0 ] && continue
                if is_failed "deps" "$i"; then
                    local log_file="${PARALLEL_TEMP_DIR}/deps_copy_${i}.log"
                    if [ -s "$log_file" ]; then
                        local instance="${INSTANCES[$i]}"
                        local label=$(get_instance_field "$instance" 4)
                        echo -e "\n  ${CYAN}--- ${label} ---${NC}"
                        sed 's/^/    /' "$log_file"
                    fi
                fi
            done

            check_phase_result "Dependencies" $deps_failed
        fi
    fi

    # ===== Phase: Parallel Migrations =====
    if ! $SKIP_MIGRATIONS; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Running migrations on ${total} instances in parallel...${NC}"

        run_phase_parallel "migrate" "run_migration_on_instance"
        check_phase_result "Migrations" $?
    fi

    # ===== Phase: Parallel PM2 Restarts =====
    if ! $SKIP_RESTART; then
        current_phase=$((current_phase + 1))
        echo -e "\n${BOLD}${YELLOW}[${current_phase}/${phase_count}] Restarting PM2 on ${total} instances in parallel...${NC}"

        run_phase_parallel "restart" "restart_pm2_on_instance"
        check_phase_result "PM2 Restart" $?
    fi

    # Per-instance results summary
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
# Original functions (unchanged for single-instance deploys)
# ============================================================

# Function to display deployment info
show_deployment_info() {
    echo -e "${BLUE}=== AnonLobby Bot - Interactive Deployment ===${NC}\n"

    # Show version from package.json
    local version=$(grep '"version"' package.json | head -1 | awk -F'"' '{print $4}')
    echo -e "${CYAN}Version:${NC} ${version}"

    # Show git info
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

    # Show flags if any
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

# Pre-flight checks
run_preflight_checks() {
    local errors=0

    echo -e "${YELLOW}Running pre-flight checks...${NC}"

    # Check if npm is available
    if ! command -v npm &> /dev/null; then
        echo -e "  ${RED}✗ npm not found${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ npm available${NC}"
    fi

    # Check if rsync is available
    if ! command -v rsync &> /dev/null; then
        echo -e "  ${RED}✗ rsync not found${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ rsync available${NC}"
    fi

    # Check SSH connectivity (with timeout)
    if ! ssh -o ConnectTimeout=5 -o BatchMode=yes ${SERVER_USER}@${SERVER_HOST} "echo 'ok'" &> /dev/null; then
        echo -e "  ${RED}✗ Cannot connect to ${SERVER_HOST}${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ SSH connection to ${SERVER_HOST}${NC}"
    fi

    # Check if package.json exists
    if [ ! -f "package.json" ]; then
        echo -e "  ${RED}✗ package.json not found (are you in the project root?)${NC}"
        errors=$((errors + 1))
    else
        echo -e "  ${GREEN}✓ package.json found${NC}"
    fi

    # Check if dist/ exists when skipping build
    if $SKIP_BUILD && [ ! -d "dist" ]; then
        echo -e "  ${RED}✗ dist/ not found (cannot use --skip-build)${NC}"
        errors=$((errors + 1))
    fi

    echo ""

    if [ $errors -gt 0 ]; then
        echo -e "${RED}Pre-flight checks failed with $errors error(s). Aborting.${NC}"
        exit 1
    fi
}

# Function to verify deployment was successful
verify_deployment() {
    local instance_dir=$1
    local instance_label=$2
    local errors=0

    echo "  → Verifying deployment..."

    # Count local files in dist/
    local local_dist_count=$(find dist -type f | wc -l | tr -d ' ')

    # Count remote files in dist/
    local remote_dist_count=$(ssh ${SERVER_USER}@${SERVER_HOST} "find ${instance_dir}/dist -type f 2>/dev/null | wc -l | tr -d ' '")

    if [ "$local_dist_count" != "$remote_dist_count" ]; then
        echo -e "    ${RED}✗ dist/ file count mismatch: local=$local_dist_count, remote=$remote_dist_count${NC}"
        errors=$((errors + 1))
    else
        echo -e "    ${GREEN}✓ dist/ file count matches ($local_dist_count files)${NC}"
    fi

    # Count local migration files
    local local_migration_count=$(find db/migrations -type f -name "*.sql" 2>/dev/null | wc -l | tr -d ' ')

    # Count remote migration files
    local remote_migration_count=$(ssh ${SERVER_USER}@${SERVER_HOST} "find ${instance_dir}/db/migrations -type f -name '*.sql' 2>/dev/null | wc -l | tr -d ' '")

    if [ "$local_migration_count" != "$remote_migration_count" ]; then
        echo -e "    ${RED}✗ migrations file count mismatch: local=$local_migration_count, remote=$remote_migration_count${NC}"
        errors=$((errors + 1))
    else
        echo -e "    ${GREEN}✓ migrations file count matches ($local_migration_count files)${NC}"
    fi

    # Verify critical entry point files exist and match checksums
    local critical_files=(
        "dist/bot/index.js"
        "dist/workers/relayWorker.js"
        "dist/db/index.js"
    )

    for file in "${critical_files[@]}"; do
        if [ -f "$file" ]; then
            local local_checksum=$(md5 -q "$file" 2>/dev/null || md5sum "$file" 2>/dev/null | cut -d' ' -f1)
            local remote_checksum=$(ssh ${SERVER_USER}@${SERVER_HOST} "md5sum ${instance_dir}/${file} 2>/dev/null | cut -d' ' -f1 || md5 -q ${instance_dir}/${file} 2>/dev/null")

            if [ -z "$remote_checksum" ]; then
                echo -e "    ${RED}✗ Critical file missing on remote: ${file}${NC}"
                errors=$((errors + 1))
            elif [ "$local_checksum" != "$remote_checksum" ]; then
                echo -e "    ${RED}✗ Checksum mismatch for ${file}${NC}"
                echo -e "      Local:  ${local_checksum}"
                echo -e "      Remote: ${remote_checksum}"
                errors=$((errors + 1))
            else
                echo -e "    ${GREEN}✓ ${file} verified${NC}"
            fi
        fi
    done

    # Verify package.json version matches
    local local_version=$(grep '"version"' package.json | head -1 | awk -F'"' '{print $4}')
    local remote_version=$(ssh ${SERVER_USER}@${SERVER_HOST} "grep '\"version\"' ${instance_dir}/package.json 2>/dev/null | head -1 | awk -F'\"' '{print \$4}'")

    if [ "$local_version" != "$remote_version" ]; then
        echo -e "    ${RED}✗ package.json version mismatch: local=${local_version}, remote=${remote_version}${NC}"
        errors=$((errors + 1))
    else
        echo -e "    ${GREEN}✓ package.json version matches (${local_version})${NC}"
    fi

    return $errors
}

# Function to deploy to a specific instance (used for single-instance deploys)
deploy_to_instance() {
    local instance_dir=$1
    local pm2_name=$2
    local pm2_worker_name=$3
    local instance_label=$4

    echo -e "${YELLOW}Deploying to ${instance_label}...${NC}"

    local rsync_flags="-az"
    $VERBOSE && rsync_flags="-avz"
    $DRY_RUN && rsync_flags="${rsync_flags}n"

    local dry_run_prefix=""
    $DRY_RUN && dry_run_prefix="[DRY-RUN] "

    # Sync dist directory
    echo "  → ${dry_run_prefix}Syncing dist/ directory..."
    rsync $rsync_flags --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        dist/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/dist/

    # Sync db/migrations directory
    echo "  → ${dry_run_prefix}Syncing db/migrations/ directory..."
    rsync $rsync_flags --delete \
        db/migrations/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/db/migrations/

    # Sync scripts directory
    echo "  → ${dry_run_prefix}Syncing scripts/ directory..."
    rsync $rsync_flags --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        --exclude ecosystem.config.cjs \
        scripts/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/scripts/

    # Sync package files
    echo "  → ${dry_run_prefix}Syncing package.json..."
    rsync $rsync_flags \
        package.json package-lock.json \
        ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/

    # Verify deployment (skip in dry-run mode or if --skip-verify)
    if ! $DRY_RUN && ! $SKIP_VERIFY; then
        if ! verify_deployment "$instance_dir" "$instance_label"; then
            echo -e "${RED}  ✗ Deployment verification failed for ${instance_label}!${NC}"
            echo -e "${RED}    Some files may be missing or corrupted.${NC}"
            DEPLOYMENT_WARNINGS=$((DEPLOYMENT_WARNINGS + 1))

            if $STRICT_VERIFY; then
                echo -e "${RED}    Aborting due to --strict mode.${NC}"
                exit 1
            else
                echo -e "${YELLOW}    Continuing with remaining steps, but please investigate.${NC}"
            fi
        fi
    elif $SKIP_VERIFY && ! $DRY_RUN; then
        echo "  → Skipping verification (--skip-verify)"
    fi

    if ! $DRY_RUN; then
        # Install dependencies
        if ! $SKIP_DEPS; then
            echo "  → Installing dependencies..."
            ssh ${SERVER_USER}@${SERVER_HOST} "cd ${instance_dir} && npm ci --omit=dev 2>/dev/null || npm install --omit=dev"
        else
            echo "  → Skipping dependencies (--skip-deps)"
        fi

        # Run migrations
        if ! $SKIP_MIGRATIONS; then
            echo "  → Running database migrations..."
            ssh ${SERVER_USER}@${SERVER_HOST} "cd ${instance_dir} && npm run migrate"
        else
            echo "  → Skipping migrations (--skip-migrations)"
        fi

        # Restart PM2 service
        if ! $SKIP_RESTART; then
            echo "  → Restarting PM2 services (${pm2_name}, ${pm2_worker_name})..."
            ssh ${SERVER_USER}@${SERVER_HOST} "cd ${instance_dir} && pm2 restart ecosystem.config.cjs"
        else
            echo "  → Skipping restart (--skip-restart)"
        fi
    fi

    echo -e "${GREEN}  ✓ ${dry_run_prefix}Successfully deployed to ${instance_label}${NC}\n"
}

# Display menu
# Note: Menu is printed to stderr so that only the choice number goes to stdout
display_menu() {
    echo "Select deployment target:" >&2

    local i=1
    for instance in "${INSTANCES[@]}"; do
        local dir=$(get_instance_field "$instance" 1)
        local label=$(get_instance_field "$instance" 4)
        echo "  ${i}) ${label} (${dir})" >&2
        i=$((i + 1))
    done

    echo "  ${i}) All Instances (parallel)" >&2
    local all_choice=$i
    i=$((i + 1))
    echo "  ${i}) Cancel" >&2
    local cancel_choice=$i

    echo "" >&2
    read -p "Enter your choice (1-${i}): " choice

    # Validate input is a number
    if ! [[ "$choice" =~ ^[0-9]+$ ]]; then
        echo -e "${RED}Invalid choice. Please enter a number.${NC}" >&2
        exit 1
    fi

    local num_instances=${#INSTANCES[@]}

    if [ "$choice" -eq "$cancel_choice" ]; then
        echo -e "${RED}Deployment cancelled.${NC}" >&2
        exit 0
    elif [ "$choice" -lt 1 ] || [ "$choice" -gt "$cancel_choice" ]; then
        echo -e "${RED}Invalid choice. Deployment cancelled.${NC}" >&2
        exit 1
    else
        echo "$choice"
    fi
}

# Main execution
main() {
    show_deployment_info
    run_preflight_checks

    choice=$(display_menu)

    local num_instances=${#INSTANCES[@]}
    local all_choice=$((num_instances + 1))

    # Confirmation for "All Instances"
    if [ "$choice" -eq "$all_choice" ]; then
        echo ""
        echo -e "${YELLOW}${BOLD}WARNING: You are about to deploy to ALL ${num_instances} instances in parallel!${NC}"
        read -p "Are you sure? (yes/no): " confirm
        if [ "$confirm" != "yes" ] && [ "$confirm" != "y" ]; then
            echo -e "${RED}Deployment cancelled.${NC}"
            exit 0
        fi
    fi

    # Clean and build (unless skipped)
    if ! $SKIP_BUILD; then
        echo -e "\n${YELLOW}Step 1: Cleaning dist/ directory...${NC}"
        if ! $DRY_RUN; then
            rm -rf dist
        fi
        echo -e "${GREEN}✓ Cleaned${NC}\n"

        echo -e "${YELLOW}Step 2: Building project...${NC}"
        if ! $DRY_RUN; then
            npm run build
        else
            echo "[DRY-RUN] Would run: npm run build"
        fi
        echo -e "${GREEN}✓ Build complete${NC}\n"
    else
        echo -e "\n${YELLOW}Skipping build (--skip-build)${NC}\n"
    fi

    echo -e "${YELLOW}Step 3: Deploying to production...${NC}"

    local start_time=$(date +%s)
    local deployed_instances=()

    # Deploy based on choice
    if [ "$choice" -eq "$all_choice" ]; then
        # Parallel deployment to all instances
        deploy_all_parallel
        deployed_instances=("${INSTANCES[@]}")
    else
        # Single instance (unchanged sequential behavior)
        local instance="${INSTANCES[$((choice - 1))]}"
        local dir=$(get_instance_field "$instance" 1)
        local pm2_name=$(get_instance_field "$instance" 2)
        local worker_name=$(get_instance_field "$instance" 3)
        local label=$(get_instance_field "$instance" 4)

        deploy_to_instance "$dir" "$pm2_name" "$worker_name" "$label"
        deployed_instances+=("$instance")
    fi

    local end_time=$(date +%s)
    local duration=$((end_time - start_time))

    # Summary
    echo ""
    if [ $DEPLOYMENT_WARNINGS -gt 0 ]; then
        echo -e "${YELLOW}=== Deployment Complete with Warnings ===${NC}"
        echo -e "${YELLOW}⚠ ${DEPLOYMENT_WARNINGS} phase(s) had failures${NC}"
        echo -e "${YELLOW}  Review the errors above and check if files are missing on the server.${NC}"
    else
        echo -e "${GREEN}=== Deployment Complete! ===${NC}"
        if ! $SKIP_VERIFY && ! $DRY_RUN; then
            echo -e "${GREEN}✓ All files verified successfully${NC}"
        fi
    fi
    echo -e "Duration: ${duration}s"
    echo ""

    if ! $DRY_RUN; then
        echo -e "View logs with:"
        for instance in "${deployed_instances[@]}"; do
            local pm2_name=$(get_instance_field "$instance" 2)
            echo -e "  ${BLUE}ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 logs ${pm2_name}\"${NC}"
        done

        echo ""
        echo -e "Quick commands:"
        echo -e "  ${CYAN}Status:${NC}  ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 list\""
        echo -e "  ${CYAN}Restart:${NC} ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 restart <name>\""
    fi
}

main
