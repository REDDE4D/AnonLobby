#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

#
# Server stability diagnostics script
# Investigates potential causes of crashes/freezes
#
# Usage: ./diagnose-server.sh
#

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

APP_SERVER="redde4d@10.25.25.245"
SUDO_PASS="Seppel1995"

echo -e "${BLUE}╔════════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║          Server Stability Diagnostic Report                   ║${NC}"
echo -e "${BLUE}║                    $(date '+%Y-%m-%d %H:%M:%S')                     ║${NC}"
echo -e "${BLUE}╚════════════════════════════════════════════════════════════════╝${NC}\n"

# Function to run sudo commands
run_sudo() {
    ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S $1" 2>/dev/null
}

# 1. System Information
echo -e "${CYAN}┌─ System Information ───────────────────────────────────────────┐${NC}"
ssh $APP_SERVER 'bash -s' << 'EOF'
echo "  OS: $(lsb_release -d 2>/dev/null | cut -f2 || cat /etc/os-release | grep PRETTY_NAME | cut -d'"' -f2)"
echo "  Kernel: $(uname -r)"
echo "  Uptime: $(uptime -p)"
echo "  Load Average: $(uptime | awk -F'load average:' '{print $2}')"
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 2. Hardware Resources
echo -e "${CYAN}┌─ Hardware Resources ───────────────────────────────────────────┐${NC}"
ssh $APP_SERVER 'bash -s' << 'EOF'
echo "  CPU:"
lscpu | grep -E "Model name|CPU\(s\):|Thread|Core"

echo -e "\n  Memory:"
free -h | grep -E "Mem:|Swap:"

echo -e "\n  Disk:"
df -h / | awk 'NR==1 || /\/$/'
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 3. System Logs - Kernel Errors and Crashes
echo -e "${CYAN}┌─ System Crashes & Kernel Errors ───────────────────────────────┐${NC}"
echo -e "  ${YELLOW}Checking for OOM (Out of Memory) kills...${NC}"
OOM_KILLS=$(run_sudo "grep -i 'out of memory\|oom-kill\|killed process' /var/log/syslog /var/log/kern.log 2>/dev/null | tail -10")
if [ -n "$OOM_KILLS" ]; then
    echo -e "  ${RED}FOUND OOM kills:${NC}"
    echo "$OOM_KILLS" | sed 's/^/    /'
else
    echo -e "  ${GREEN}No OOM kills found${NC}"
fi

echo -e "\n  ${YELLOW}Checking for kernel panics...${NC}"
KERNEL_PANICS=$(run_sudo "grep -i 'kernel panic\|fatal\|hardware error' /var/log/syslog /var/log/kern.log 2>/dev/null | tail -5")
if [ -n "$KERNEL_PANICS" ]; then
    echo -e "  ${RED}FOUND kernel panics/errors:${NC}"
    echo "$KERNEL_PANICS" | sed 's/^/    /'
else
    echo -e "  ${GREEN}No kernel panics found${NC}"
fi

echo -e "\n  ${YELLOW}Checking for hardware errors...${NC}"
HW_ERRORS=$(run_sudo "grep -i 'mce\|machine check\|hardware error' /var/log/syslog /var/log/kern.log 2>/dev/null | tail -5")
if [ -n "$HW_ERRORS" ]; then
    echo -e "  ${RED}FOUND hardware errors:${NC}"
    echo "$HW_ERRORS" | sed 's/^/    /'
else
    echo -e "  ${GREEN}No hardware errors found${NC}"
fi

echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 4. Memory Pressure and Swap Usage
echo -e "${CYAN}┌─ Memory Analysis ──────────────────────────────────────────────┐${NC}"
ssh $APP_SERVER 'bash -s' << 'EOF'
echo "  Current Memory Usage:"
free -h

echo -e "\n  Swap Activity (if swap is being used heavily, system may freeze):"
SWAP_USED=$(free | awk '/Swap:/ {print $3}')
if [ "$SWAP_USED" -gt 0 ]; then
    echo "    ⚠️  SWAP is being used: $(free -h | awk '/Swap:/ {print $3}')"
else
    echo "    ✅ No swap usage (good)"
fi

echo -e "\n  Top Memory Consumers:"
ps aux --sort=-%mem | head -6
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 5. CPU Usage and Load
echo -e "${CYAN}┌─ CPU Analysis ─────────────────────────────────────────────────┐${NC}"
ssh $APP_SERVER 'bash -s' << 'EOF'
echo "  Load Average (1min, 5min, 15min):"
uptime | awk -F'load average:' '{print "   " $2}'

CPU_COUNT=$(nproc)
LOAD_1MIN=$(uptime | awk -F'load average:' '{print $2}' | awk -F',' '{print $1}' | xargs)

echo -e "\n  CPU Count: $CPU_COUNT"
echo "  Load per CPU: $(echo "scale=2; $LOAD_1MIN / $CPU_COUNT" | bc)"

if (( $(echo "$LOAD_1MIN > $CPU_COUNT * 2" | bc -l) )); then
    echo "  ⚠️  WARNING: Load is high (> 2x CPU count)"
else
    echo "  ✅ Load is normal"
fi

echo -e "\n  Top CPU Consumers:"
ps aux --sort=-%cpu | head -6
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 6. Disk I/O and Performance
echo -e "${CYAN}┌─ Disk I/O Analysis ────────────────────────────────────────────┐${NC}"
ssh $APP_SERVER 'bash -s' << 'EOF'
echo "  Disk Usage:"
df -h / | awk 'NR==1 || /\/$/'

echo -e "\n  Inode Usage:"
df -i / | awk 'NR==1 || /\/$/'

DISK_USAGE=$(df / | awk 'NR==2 {print $5}' | sed 's/%//')
if [ "$DISK_USAGE" -gt 90 ]; then
    echo "  ⚠️  WARNING: Disk usage is high ($DISK_USAGE%)"
else
    echo "  ✅ Disk usage is acceptable ($DISK_USAGE%)"
fi

echo -e "\n  Recent I/O statistics (if iostat available):"
if command -v iostat &> /dev/null; then
    iostat -x 1 2 | tail -n +4 | head -6
else
    echo "  (iostat not installed)"
fi
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 7. Network Connectivity
echo -e "${CYAN}┌─ Network Analysis ─────────────────────────────────────────────┐${NC}"
echo "  Latency to Database Server:"
ping -c 5 31.97.125.131 | tail -2

echo -e "\n  Network Errors:"
ssh $APP_SERVER 'bash -s' << 'EOF'
RX_ERRORS=$(cat /sys/class/net/*/statistics/rx_errors 2>/dev/null | awk '{sum+=$1} END {print sum}')
TX_ERRORS=$(cat /sys/class/net/*/statistics/tx_errors 2>/dev/null | awk '{sum+=$1} END {print sum}')

echo "  RX Errors: $RX_ERRORS"
echo "  TX Errors: $TX_ERRORS"

if [ "$RX_ERRORS" -gt 1000 ] || [ "$TX_ERRORS" -gt 1000 ]; then
    echo "  ⚠️  WARNING: High network error count"
else
    echo "  ✅ Network errors are low"
fi
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 8. Check for Resource Limits
echo -e "${CYAN}┌─ System Resource Limits ───────────────────────────────────────┐${NC}"
ssh $APP_SERVER 'bash -s' << 'EOF'
echo "  File Descriptor Limits (ulimit -n):"
ulimit -n

echo -e "\n  Open Files (current):"
echo "  $(lsof 2>/dev/null | wc -l) / $(ulimit -n)"

OPEN_FILES=$(lsof 2>/dev/null | wc -l)
MAX_FILES=$(ulimit -n)

if [ "$OPEN_FILES" -gt $((MAX_FILES * 80 / 100)) ]; then
    echo "  ⚠️  WARNING: High file descriptor usage"
else
    echo "  ✅ File descriptor usage is normal"
fi

echo -e "\n  Max User Processes:"
ulimit -u
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 9. Check Systemd Journal for Critical Events
echo -e "${CYAN}┌─ System Journal Analysis ──────────────────────────────────────┐${NC}"
echo "  Recent critical/error events:"
run_sudo "journalctl -p err -n 20 --no-pager" | tail -10
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# 10. Bot-Specific Analysis
echo -e "${CYAN}┌─ Bot Process Analysis ─────────────────────────────────────────┐${NC}"
ssh $APP_SERVER 'bash -s' << 'EOF'
echo "  PM2 Process Info:"
pm2 jlist 2>/dev/null | jq -r '.[0] | "  Status: \(.pm2_env.status)\n  Uptime: \(.pm2_env.pm_uptime / 1000 | floor)s\n  Restarts: \(.pm2_env.restart_time)\n  CPU: \(.monit.cpu)%\n  Memory: \(.monit.memory / 1024 / 1024 | floor)MB"'

echo -e "\n  PM2 Logs - Recent Errors:"
pm2 logs lobbybot --err --lines 10 --nostream 2>/dev/null | tail -10
EOF
echo -e "${CYAN}└────────────────────────────────────────────────────────────────┘${NC}\n"

# Summary and Recommendations
echo -e "${BLUE}╔════════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║                    Diagnostic Summary                          ║${NC}"
echo -e "${BLUE}╚════════════════════════════════════════════════════════════════╝${NC}\n"

echo -e "${YELLOW}Common Causes of Server Freezes/Crashes:${NC}\n"

echo -e "1. ${CYAN}OOM (Out of Memory) Kills${NC}"
echo "   - Check if OOM killer has been terminating processes"
echo "   - Solution: Increase RAM or reduce memory usage"
echo ""

echo -e "2. ${CYAN}High Swap Usage${NC}"
echo "   - If swap is heavily used, system becomes unresponsive"
echo "   - Solution: Add more RAM or optimize memory usage"
echo ""

echo -e "3. ${CYAN}CPU Overload${NC}"
echo "   - Load average > 2x CPU count indicates overload"
echo "   - Solution: Optimize code or upgrade CPU"
echo ""

echo -e "4. ${CYAN}Disk I/O Bottleneck${NC}"
echo "   - Slow disk or high I/O wait can freeze system"
echo "   - Solution: Upgrade to SSD or reduce disk operations"
echo ""

echo -e "5. ${CYAN}Network Issues${NC}"
echo "   - Remote database adds latency and potential failures"
echo "   - Solution: Use local database or optimize queries"
echo ""

echo -e "${YELLOW}Recommendations based on diagnostics:${NC}\n"
echo "  Run: ssh $APP_SERVER 'dmesg | tail -50' - for recent kernel messages"
echo "  Run: ssh $APP_SERVER 'sudo iotop -b -n 1' - to check disk I/O"
echo "  Run: ssh $APP_SERVER 'htop' - for live system monitoring"
echo ""
echo "  Save this report: ./diagnose-server.sh > server-diagnostics.txt"
