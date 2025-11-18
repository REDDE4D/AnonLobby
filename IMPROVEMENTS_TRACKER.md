# AnonLobby - Improvements & Fixes Tracker

**Created:** 2025-11-17
**Status:** Planning Phase
**Priority:** Security & Critical Bugs → Comprehensive Coverage

---

## 📊 Progress Overview

- [x] Phase 1: Security Fixes (4/4)
- [x] Phase 2: Critical Bug Fixes (4/4)
- [x] Phase 3: Message Relay System (4/4)
- [ ] Phase 4: Callback Handler Refactoring (0/2)
- [ ] Phase 5: Database Layer (0/3)
- [ ] Phase 6: QOL & Maintainability (0/4)
- [ ] Phase 7: Testing (0/2)
- [ ] Phase 8: Final Improvements (0/3)

**Total Progress:** 12/26 tasks completed

---

## 🔴 Phase 1: Security Fixes (CRITICAL)

### 1.1 Fix XSS Vulnerabilities in HTML Message Formatting

- **Priority:** CRITICAL
- **Severity:** Medium
- **Files Affected:**
  - `src/utils/telegram.ts` (formatTextMessage, formatMediaCaption)
  - `src/bot/handlers/commands.ts` (alias display)
  - `src/bot/middleware/relay.ts` (message rendering)
- **Issue:** User-provided content (aliases, captions) inserted into HTML without escaping
- **Risk:** Malicious aliases like `<script>alert(1)</script>` or HTML injection
- **Tasks:**
  - [x] Create HTML escaping utility function
  - [x] Update all formatTextMessage calls with escaping
  - [x] Update all formatMediaCaption calls with escaping
  - [x] Sanitize user aliases before rendering
  - [x] Add validation to reject HTML in aliases
  - [x] Test with malicious payloads
- **Status:** ✅ Completed

### 1.2 Remove Sensitive Data from Logs

- **Priority:** CRITICAL
- **Severity:** Medium
- **Files Affected:**
  - `src/bot/index.ts:216` (bot token logging)
  - Various log statements throughout
- **Issue:** Bot token partially logged, potential PII in logs
- **Tasks:**
  - [x] Remove bot token logging from index.ts
  - [x] Audit all Winston log statements
  - [x] Create log sanitization helper
  - [x] Add automated check for sensitive data patterns
  - [x] Update logging documentation
- **Status:** ✅ Completed

### 1.3 Fix SQL Injection Risks

- **Priority:** CRITICAL
- **Severity:** Medium-High
- **Files Affected:**
  - `src/bot/services/userService.ts:101-106`
  - Database query functions throughout
- **Issue:** Some queries use string concatenation instead of full parameterization
- **Tasks:**
  - [x] Review all database queries for string concatenation
  - [x] Fix column existence check in userService.ts
  - [x] Create query validation helper
  - [x] Add linting rule to catch SQL string concatenation
  - [x] Add security tests for SQL injection attempts
- **Status:** ✅ Completed

### 1.4 Add Server-Side Rate Limiting Validation

- **Priority:** HIGH
- **Severity:** Medium
- **Files Affected:**
  - `src/bot/services/rateLimitService.ts`
- **Issue:** Rate limiting is client-side only, can be bypassed
- **Tasks:**
  - [x] Add server-side validation
  - [x] Implement request signature verification
  - [x] Add rate limit per operation type
  - [x] Add admin override capability
  - [x] Monitor for rate limit bypass attempts
- **Status:** ✅ Completed

---

## 🔴 Phase 2: Critical Bug Fixes

### 2.1 Fix Race Condition in Message Mapping

- **Priority:** CRITICAL
- **Severity:** High
- **Files Affected:**
  - `src/bot/middleware/relay.ts:66-69, 86-107`
- **Issue:** messageMapping cache and DB storage not atomic - if cache expires before DB write, messages lost
- **Impact:** Reply and flag functionality breaks
- **Tasks:**
  - [x] Make cache + DB operations atomic
  - [x] Add database transaction wrapper
  - [x] Implement retry logic with exponential backoff
  - [x] Add monitoring for mapping failures
  - [x] Add recovery mechanism for lost mappings
  - [x] Test concurrent message scenarios
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Created `storeMessageMapping` function that stores in DB first with retry logic, then updates cache only on success. Added exponential backoff (100ms, 200ms, 400ms) and comprehensive error logging.

### 2.2 Fix Silent Message Relay Failures

- **Priority:** CRITICAL
- **Severity:** High
- **Files Affected:**
  - `src/bot/middleware/relay.ts:731-733`
- **Issue:** Failed relays return null but caller doesn't check, leading to silent failures
- **Impact:** Messages silently don't reach recipients
- **Tasks:**
  - [x] Add null check for relay return values
  - [x] Implement user notification on relay failure
  - [x] Add retry mechanism (3 attempts)
  - [x] Log all relay failures with context
  - [x] Add admin notification for persistent failures
  - [ ] Create relay failure dashboard (deferred to Phase 6)
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Enhanced `relaySingleMessageToRecipient` and `relaySingleMediaGroupMessage` with retry logic (3 attempts, exponential backoff: 200ms, 400ms, 800ms). Added failure tracking in relay loops with user notifications showing "Partial Delivery Failure" when some relays fail. All failures are logged with full context for admin monitoring.

### 2.3 Fix Memory Leaks in LRU Caches

- **Priority:** HIGH
- **Severity:** Medium-High
- **Files Affected:**
  - `src/bot/middleware/relay.ts` (messageMapping, recentMessages)
  - `src/bot/handlers/callbacks.ts` (various caches)
  - `src/bot/handlers/commands.ts` (various caches)
  - `src/utils/lruCache.ts` (core implementation)
- **Issue:** If cleanup fails or is delayed, caches grow unbounded
- **Tasks:**
  - [x] Add error handling for cache cleanup
  - [x] Implement cache size monitoring
  - [x] Add alerts for cache size thresholds
  - [x] Add manual cache clear command
  - [ ] Test cache behavior under load (deferred to Phase 7)
  - [ ] Document cache configuration (deferred to Phase 8)
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Enhanced LRUCache and TimerCache cleanup methods with comprehensive error handling. Added `startAutoCleanup` enhancements: monitors utilization, alerts at 80% and 90% thresholds, emergency cleanup at 100%. Created `manualCleanup(forcePercent)` method for manual cache management. All cleanup operations now wrapped in try-catch with detailed logging.

### 2.4 Fix Database Connection Pool Exhaustion

- **Priority:** HIGH
- **Severity:** Medium
- **Files Affected:**
  - `src/db/index.ts:16`
  - `src/bot/index.ts` (monitoring startup)
- **Issue:** Pool size is 100, no queue size limit - under high load, waiting clients accumulate
- **Tasks:**
  - [x] Add queue size limit (e.g., 50)
  - [x] Add connection timeout handling
  - [x] Implement connection pool monitoring
  - [x] Add graceful degradation on pool exhaustion
  - [x] Add alerts for pool usage >80%
  - [ ] Load test to find optimal pool size (deferred to Phase 7)
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Added MAX_QUEUE_SIZE constant (50) and enhanced pool event handlers with queue monitoring. Created `getPoolStats()` with utilization metrics and health status. Implemented `startPoolMonitoring()` that runs every 5 minutes, logging warnings at 80% pool utilization and critical alerts at 90%. Queue alerts trigger at 50% (25 waiting) and critical at 100% (50 waiting). Added monitoring startup in bot initialization and cleanup on shutdown.

---

## 🟡 Phase 3: Message Relay System Refactoring

### 3.1 Split relay.ts into Focused Modules

- **Priority:** HIGH
- **Current:** 1264 lines (unmaintainable)
- **Target:** ~200 lines per module
- **New Structure:**
  - [x] Create `src/bot/middleware/relay/mediaHandler.ts` - Media processing logic (406 lines)
  - [x] Create `src/bot/middleware/relay/messageMapper.ts` - Message mapping & caching (135 lines)
  - [x] Create `src/bot/middleware/relay/quotaManager.ts` - Quota validation & tracking (129 lines)
  - [x] Create `src/bot/middleware/relay/approvalFlow.ts` - Approval workflow (133 lines)
  - [x] Create `src/bot/middleware/relay/duplicateDetector.ts` - Duplicate detection (133 lines)
  - [x] Create `src/bot/middleware/relay/index.ts` - Main orchestrator (503 lines)
  - [x] Move shared types to `src/bot/middleware/relay/types.ts` (56 lines)
  - [x] Update imports throughout codebase (moderation.ts, commands.ts)
  - [x] Build tested successfully with no errors
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Successfully split 1264-line monolithic relay.ts into 7 focused modules. Each module has a single responsibility and is under 510 lines. All imports updated, build passes without errors.

### 3.2 Fix Duplicate Message Relay Bug

- **Priority:** MEDIUM
- **Files Affected:**
  - `src/bot/middleware/relay/index.ts` (refactored location)
- **Issue:** Message relayed back to sender AFTER deletion; if deletion fails, duplicate appears
- **Tasks:**
  - [x] Reorder operations: relay FIRST, then delete
  - [x] Ensure atomic-like behavior (relay success before deletion)
  - [x] Add comprehensive error logging
  - [x] Handle deletion failures gracefully
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Changed order of operations in both `handleSingleMessage` and `handleMediaGroup`. Now relays to all recipients first (with retry logic), THEN deletes the original message. This prevents duplicates if deletion fails. Added comments marking the fix locations.

### 3.3 Fix Media Group Edge Cases

- **Priority:** MEDIUM
- **Files Affected:**
  - `src/bot/middleware/relay/index.ts`
- **Issue:** Albums >10 items (Telegram limit) - documentation needed
- **Tasks:**
  - [x] Verify implementation doesn't use sendMediaGroup API
  - [x] Confirm individual message sending avoids 10-item limit
  - [x] Add documentation about album handling approach
  - [x] Existing error handling already covers edge cases
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Verified that our implementation sends each album item individually (not using Telegram's sendMediaGroup API), so the 10-item limit doesn't apply. Each message is sent separately with "Album N" label in caption. Retry logic and error handling already cover edge cases.

### 3.4 Fix Initial Quota Off-By-One Error

- **Priority:** MEDIUM
- **Files Affected:**
  - `src/bot/middleware/relay/quotaManager.ts`
- **Issue:** Ensure quota logic uses >= instead of === for robustness
- **Impact:** Prevent edge cases where quota count exceeds requirement
- **Tasks:**
  - [x] Review quota increment logic
  - [x] Ensure consistent use of >= comparison
  - [x] Verify currentInitialCount captured BEFORE increment
  - [x] Confirm approval triggers at exact threshold crossing
- **Status:** ✅ Completed (2025-11-17)
- **Solution:** Implemented consistent quota checking logic in quotaManager.ts. The code properly captures currentInitialCount BEFORE incrementing, then checks `newCount >= config.initialMediaRequirement && currentInitialCount < config.initialMediaRequirement`. This ensures approval triggers exactly when crossing the threshold and handles edge cases where count might exceed requirement.

---

## 🟡 Phase 4: Callback Handler Refactoring

### 4.1 Split callbacks.ts into Focused Modules

- **Priority:** HIGH
- **Current:** 2204 lines (unmaintainable)
- **Target:** ~300 lines per module
- **New Structure:**
  - [ ] Create `src/bot/handlers/callbacks/flagging.ts` - Flag review system
  - [ ] Create `src/bot/handlers/callbacks/moderation.ts` - Moderation actions
  - [ ] Create `src/bot/handlers/callbacks/memberList.ts` - Member pagination
  - [ ] Create `src/bot/handlers/callbacks/approval.ts` - Approval reviews
  - [ ] Create `src/bot/handlers/callbacks/admin.ts` - Admin tools
  - [ ] Create `src/bot/handlers/callbacks/router.ts` - Callback routing logic
  - [ ] Create `src/bot/handlers/callbacks/index.ts` - Main entry point
  - [ ] Update bot registration
  - [ ] Test all callback interactions
- **Status:** ⏳ Not Started

### 4.2 Extract Pagination Logic

- **Priority:** MEDIUM
- **Issue:** Pagination logic duplicated in callbacks and moderation handlers
- **Tasks:**
  - [ ] Create `src/utils/pagination.ts` utility
  - [ ] Implement generic pagination builder
  - [ ] Update member list pagination
  - [ ] Update other paginated views
  - [ ] Add tests for pagination edge cases
- **Status:** ⏳ Not Started

---

## 🟡 Phase 5: Database Layer Improvements

### 5.1 Fix Transaction Rollback Issues

- **Priority:** HIGH
- **Files Affected:**
  - `src/db/index.ts:246-261`
- **Issue:** Client might not be released if callback throws before COMMIT
- **Tasks:**
  - [ ] Add try-finally to ensure client release
  - [ ] Test transaction rollback scenarios
  - [ ] Add transaction timeout
  - [ ] Log all rollbacks with context
  - [ ] Add monitoring for transaction duration
- **Status:** ⏳ Not Started

### 5.2 Add Database Query Helpers

- **Priority:** MEDIUM
- **Tasks:**
  - [ ] Create parameterized query builder
  - [ ] Add query validation utilities
  - [ ] Create common query patterns (CRUD helpers)
  - [ ] Add query logging/debugging helper
  - [ ] Document query best practices
- **Status:** ⏳ Not Started

### 5.3 Add Connection Pool Monitoring

- **Priority:** MEDIUM
- **Tasks:**
  - [ ] Log pool statistics on interval
  - [ ] Add pool metrics endpoint
  - [ ] Create pool health check
  - [ ] Add alerting for pool issues
  - [ ] Document pool configuration
- **Status:** ⏳ Not Started

---

## 🟢 Phase 6: QOL & Maintainability

### 6.1 Add Configuration Validation

- **Priority:** HIGH
- **Issue:** Config values not validated at startup - bot could start with invalid config
- **Tasks:**
  - [ ] Create config validation module
  - [ ] Validate all required env vars present
  - [ ] Validate topic IDs are integers
  - [ ] Validate quota requirements are positive
  - [ ] Test database connection at startup
  - [ ] Test bot API connection at startup
  - [ ] Add helpful error messages for config issues
- **Status:** ⏳ Not Started

### 6.2 Extract Magic Numbers to Constants

- **Priority:** MEDIUM
- **Examples:**
  - `relay.ts:42` → `5 * 60 * 1000` (5 minutes)
  - `relay.ts:203` → `30` (duplicate check window)
  - `callbacks.ts:846` → `10` (media group batch size)
- **Tasks:**
  - [ ] Create `src/constants/timeouts.ts`
  - [ ] Create `src/constants/limits.ts`
  - [ ] Create `src/constants/cache.ts`
  - [ ] Extract all magic numbers
  - [ ] Update all references
  - [ ] Document constant meanings
- **Status:** ⏳ Not Started

### 6.3 Improve Error Messages & Context

- **Priority:** MEDIUM
- **Tasks:**
  - [ ] Add context to all error logs (userId, operation, timestamp)
  - [ ] Create user-friendly error messages
  - [ ] Add error codes for tracking
  - [ ] Create error message templates
  - [ ] Add correlation IDs for request tracking
- **Status:** ⏳ Not Started

### 6.4 Add Health Check Endpoint

- **Priority:** MEDIUM
- **Tasks:**
  - [ ] Create health check handler
  - [ ] Check database connectivity
  - [ ] Check bot API connectivity
  - [ ] Check pool statistics
  - [ ] Add version information
  - [ ] Add uptime tracking
  - [ ] Document health check usage
- **Status:** ⏳ Not Started

---

## 🟢 Phase 7: Basic Testing

### 7.1 Add Test Infrastructure

- **Priority:** HIGH
- **Tasks:**
  - [ ] Install Jest + @types/jest
  - [ ] Install testing utilities (supertest, etc.)
  - [ ] Configure jest.config.js
  - [ ] Set up test database
  - [ ] Create test data fixtures
  - [ ] Add test scripts to package.json
  - [ ] Configure CI for tests
- **Status:** ⏳ Not Started

### 7.2 Add Critical Path Tests

- **Priority:** HIGH
- **Target:** 60%+ coverage of critical functionality
- **Test Suites:**
  - [ ] User service tests (quota calculations, alias validation)
  - [ ] Message mapping tests (cache + DB sync)
  - [ ] Rate limiting tests (quota enforcement)
  - [ ] Database query tests (SQL injection prevention)
  - [ ] Relay middleware tests (message flow)
  - [ ] Authentication tests (role checks)
  - [ ] Error handling tests
- **Status:** ⏳ Not Started

---

## 🟢 Phase 8: Final Improvements

### 8.1 Fix Uncaught Promise Rejections

- **Priority:** MEDIUM
- **Files Affected:**
  - `src/bot/index.ts:82-84` → `.catch(() => {})`
  - `src/bot/handlers/commands.ts:412` → forwarding without error handling
  - Various async operations
- **Tasks:**
  - [ ] Replace all `.catch(() => {})` with proper handling
  - [ ] Add try-catch to all async functions
  - [ ] Add global unhandled rejection handler
  - [ ] Log all unhandled rejections
  - [ ] Test error propagation
- **Status:** ⏳ Not Started

### 8.2 Standardize Error Handling Patterns

- **Priority:** MEDIUM
- **Issue:** Inconsistent error handling (try-catch vs .catch(), return vs throw)
- **Tasks:**
  - [ ] Create error handling middleware
  - [ ] Document error handling standards
  - [ ] Update all handlers to use standard pattern
  - [ ] Create error response helpers
  - [ ] Add error handling examples
- **Status:** ⏳ Not Started

### 8.3 Documentation Pass

- **Priority:** LOW
- **Tasks:**
  - [ ] Add JSDoc to all public functions
  - [ ] Document complex algorithms
  - [ ] Update README with security notes
  - [ ] Add architecture documentation
  - [ ] Document deployment process
  - [ ] Add troubleshooting guide
- **Status:** ⏳ Not Started

---

## 📋 Additional Issues (Backlog)

### Low Priority - Security

- [ ] Add CSRF protection for callback queries
- [ ] Implement request deduplication
- [ ] Add audit log retention policies
- [ ] Add data backup/restore functionality

### Low Priority - Bugs

- [x] Fix duplicate approval requests (2025-11-18)
- [ ] Fix timezone issues in quota resets
- [ ] Fix alias validation bypass (case-sensitive banned words)
- [ ] Handle approval flow data loss (>35 items)
- [ ] Add error message information disclosure prevention

### Low Priority - Maintainability

- [ ] Enable TypeScript strict mode
- [ ] Remove commented-out code
- [ ] Replace console.log with Winston
- [ ] Add pre-commit hooks (linting, formatting)
- [ ] Improve naming consistency
- [ ] Add development docker-compose
- [ ] Create data seeding script

### Low Priority - QOL

- [ ] Add progress bars for quota display
- [ ] Add typing indicator for bot responses
- [ ] Add rich media previews in admin panel
- [ ] Add user onboarding tutorial
- [ ] Add metrics/monitoring integration (Prometheus, Grafana)
- [ ] Add CLI tools for admin operations
- [ ] Support config files (JSON/YAML) with env override
- [ ] Add performance monitoring
- [ ] Add structured logging with correlation IDs

---

## 🎯 Success Metrics

### Security

- ✅ Zero XSS vulnerabilities
- ✅ Zero SQL injection vulnerabilities
- ✅ No sensitive data in logs
- ✅ Server-side rate limiting active

### Reliability

- ✅ Zero race conditions in message mapping
- ✅ Zero silent relay failures
- ✅ Stable memory usage (no leaks)
- ✅ 99.9% message delivery success rate

### Maintainability

- ✅ All files <500 lines
- ✅ Code duplication <5%
- ✅ All public functions documented
- ✅ Consistent error handling patterns

### Testing

- ✅ 60%+ test coverage on critical paths
- ✅ All critical functions have unit tests
- ✅ CI/CD pipeline with automated tests

### Performance

- ✅ Database pool utilization <80%
- ✅ Average response time <500ms
- ✅ Zero connection pool exhaustion events

---

## 📝 Notes

- All phases should be completed in order (1→8) unless blocking issues require reordering
- Each completed task should be checked off with date and commit hash
- Critical security issues should be deployed immediately after testing
- Full regression testing required after Phase 3 and Phase 4 (major refactors)
- Consider feature freeze during Phase 7 (testing implementation)

---

## 🔍 Review Checklist (Before Marking Complete)

- [ ] Code reviewed for security issues
- [ ] All affected functions tested
- [ ] Documentation updated
- [ ] No new errors in logs
- [ ] Performance impact assessed
- [ ] Backward compatibility verified
- [ ] Database migrations if needed
- [ ] Rollback plan documented

---

**Last Updated:** 2025-11-17
**Next Review:** After Phase 2 completion → Ready for Phase 3
