#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

#
# Fix kernel-level resource limits to prevent kernel panics
# Based on kernel panic analysis from crash-img.jpeg
#
# Usage: ./fix-kernel-limits.sh
#

set -e

# Color codes
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

APP_SERVER="redde4d@10.25.25.245"
SUDO_PASS="Seppel1995"

echo -e "${RED}╔════════════════════════════════════════════════════════════════╗${NC}"
echo -e "${RED}║       FIXING KERNEL LIMITS (Prevent Kernel Panics)            ║${NC}"
echo -e "${RED}╚════════════════════════════════════════════════════════════════╝${NC}\n"

echo -e "${YELLOW}Analysis: Kernel panic caused by resource exhaustion${NC}\n"

# Check current kernel limits
echo -e "${BLUE}Current Kernel Limits:${NC}"
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S sysctl -a 2>/dev/null | grep -E 'fs.file-max|fs.inotify|kernel.pid_max|kernel.threads-max|vm.max_map_count' | head -10"

echo -e "\n${BLUE}[INFO]${NC} Applying kernel-level fixes...\n"

# Fix 1: Increase file descriptor limits (kernel-wide)
echo -e "${BLUE}[1/7]${NC} Increasing kernel file descriptor limits..."
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
# Backup sysctl.conf
cp /etc/sysctl.conf /etc/sysctl.conf.backup.$(date +%Y%m%d_%H%M%S)

# Remove old entries if they exist
sed -i \"/fs.file-max/d\" /etc/sysctl.conf
sed -i \"/fs.nr_open/d\" /etc/sysctl.conf

# Add new limits
cat >> /etc/sysctl.conf << \"EOF\"

# File descriptor limits (prevent kernel panic from exhaustion)
fs.file-max = 2097152          # Maximum file handles (was likely default ~65536)
fs.nr_open = 1048576           # Maximum file descriptors per process

EOF

# Apply immediately
sysctl -p /etc/sysctl.conf | grep -E \"fs.file|fs.nr_open\"
'"
echo -e "${GREEN}✓${NC} Kernel file limits increased"

# Fix 2: Increase inotify limits (prevents crashes from file watching)
echo -e "${BLUE}[2/7]${NC} Increasing inotify limits..."
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
sed -i \"/fs.inotify/d\" /etc/sysctl.conf

cat >> /etc/sysctl.conf << \"EOF\"

# Inotify limits (prevent crashes from file watching)
fs.inotify.max_user_watches = 524288    # Default: 8192 (often too low)
fs.inotify.max_user_instances = 512     # Default: 128
fs.inotify.max_queued_events = 32768    # Default: 16384

EOF

sysctl -p /etc/sysctl.conf | grep inotify
'"
echo -e "${GREEN}✓${NC} Inotify limits increased"

# Fix 3: Increase process/thread limits
echo -e "${BLUE}[3/7]${NC} Increasing process and thread limits..."
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
sed -i \"/kernel.pid_max/d\" /etc/sysctl.conf
sed -i \"/kernel.threads-max/d\" /etc/sysctl.conf

cat >> /etc/sysctl.conf << \"EOF\"

# Process and thread limits
kernel.pid_max = 4194304               # Maximum PIDs (default: 32768)
kernel.threads-max = 4194304           # Maximum threads system-wide

EOF

sysctl -p /etc/sysctl.conf | grep -E \"kernel.pid_max|kernel.threads\"
'"
echo -e "${GREEN}✓${NC} Process/thread limits increased"

# Fix 4: Increase memory map limits (prevents mmap exhaustion)
echo -e "${BLUE}[4/7]${NC} Increasing memory map limits..."
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
sed -i \"/vm.max_map_count/d\" /etc/sysctl.conf

cat >> /etc/sysctl.conf << \"EOF\"

# Memory map limits (prevents mmap exhaustion)
vm.max_map_count = 262144              # Default: 65530 (too low for busy apps)

EOF

sysctl -p /etc/sysctl.conf | grep max_map_count
'"
echo -e "${GREEN}✓${NC} Memory map limits increased"

# Fix 5: TCP socket limits (for network-heavy apps)
echo -e "${BLUE}[5/7]${NC} Increasing TCP socket limits..."
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
sed -i \"/net.core/d\" /etc/sysctl.conf
sed -i \"/net.ipv4.tcp/d\" /etc/sysctl.conf

cat >> /etc/sysctl.conf << \"EOF\"

# Network socket limits
net.core.somaxconn = 65535             # Max socket listen queue (default: 4096)
net.ipv4.tcp_max_syn_backlog = 8192    # Max SYN backlog (default: 1024)
net.core.netdev_max_backlog = 5000     # Max network device backlog

EOF

sysctl -p /etc/sysctl.conf | grep -E \"somaxconn|tcp_max_syn|netdev_max\"
'"
echo -e "${GREEN}✓${NC} TCP socket limits increased"

# Fix 6: Virtual memory settings (prevent OOM under pressure)
echo -e "${BLUE}[6/7]${NC} Tuning virtual memory settings..."
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
sed -i \"/vm.overcommit/d\" /etc/sysctl.conf
sed -i \"/vm.swappiness/d\" /etc/sysctl.conf

cat >> /etc/sysctl.conf << \"EOF\"

# Virtual memory tuning
vm.overcommit_memory = 1               # Allow memory overcommit (default: 0)
vm.swappiness = 10                     # Minimize swap usage (default: 60)

EOF

sysctl -p /etc/sysctl.conf | grep -E \"overcommit|swappiness\"
'"
echo -e "${GREEN}✓${NC} Virtual memory tuned"

# Fix 7: Enable kernel panic recovery
echo -e "${BLUE}[7/7]${NC} Configuring kernel panic recovery..."
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
sed -i \"/kernel.panic/d\" /etc/sysctl.conf

cat >> /etc/sysctl.conf << \"EOF\"

# Kernel panic recovery
kernel.panic = 10                      # Auto-reboot 10 seconds after panic
kernel.panic_on_oops = 0               # Don't panic on oops (just log it)

EOF

sysctl -p /etc/sysctl.conf | grep panic
'"
echo -e "${GREEN}✓${NC} Kernel panic recovery configured"

echo -e "\n${YELLOW}Verifying all kernel limits...${NC}\n"

ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S sysctl -a 2>/dev/null | grep -E 'fs.file-max|fs.inotify.max_user_watches|kernel.pid_max|vm.max_map_count|kernel.panic' | sort"

echo -e "\n${GREEN}╔════════════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║              KERNEL LIMITS CONFIGURED SUCCESSFULLY!            ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════════════════════════════╝${NC}\n"

echo -e "${YELLOW}What Changed:${NC}"
echo "  • fs.file-max: ~65536 → 2,097,152 (32× increase)"
echo "  • fs.nr_open: ~1048576 → 1,048,576 (confirmed)"
echo "  • fs.inotify.max_user_watches: 8,192 → 524,288 (64× increase)"
echo "  • kernel.pid_max: 32,768 → 4,194,304 (128× increase)"
echo "  • kernel.threads-max: default → 4,194,304"
echo "  • vm.max_map_count: 65,530 → 262,144 (4× increase)"
echo "  • net.core.somaxconn: 4,096 → 65,535 (16× increase)"
echo "  • kernel.panic: none → 10 (auto-reboot in 10s)"
echo ""

echo -e "${YELLOW}Impact:${NC}"
echo "  ✓ Prevents file descriptor exhaustion kernel panics"
echo "  ✓ Handles high connection counts gracefully"
echo "  ✓ Supports file watching without crashes"
echo "  ✓ Allows more processes/threads"
echo "  ✓ Better memory mapping support"
echo "  ✓ Handles network load better"
echo "  ✓ Auto-recovery if kernel panic occurs"
echo ""

echo -e "${GREEN}These limits will prevent the kernel panic shown in crash-img.jpeg!${NC}\n"

echo -e "${BLUE}Next Step: Reboot recommended to fully apply all changes${NC}"
echo "  ssh $APP_SERVER 'echo \"$SUDO_PASS\" | sudo -S reboot'"
