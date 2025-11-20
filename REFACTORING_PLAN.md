# Codebase Refactoring Plan - AnonLobby Bot

**Generated**: 2025-11-20
**Status**: Planning Phase
**Scope**: High + Medium Priority (8 files, ~10,800 lines)

---

## Executive Summary

This plan refactors **8 oversized files** into **46 smaller, focused modules** using subdirectory organization. The refactoring will improve maintainability without changing any functionality.

### Files to Refactor

| File | Current Lines | New Modules | Priority |
|------|---------------|-------------|----------|
| `src/bot/handlers/callbacks.ts` | 3,282 | 8 | 🔴 Critical |
| `src/bot/handlers/moderation.ts` | 2,687 | 7 | 🔴 Critical |
| `src/bot/middleware/relay/index.ts` | 1,478 | 5 | 🔴 Critical |
| `src/bot/handlers/commands.ts` | 790 | 5 | 🟡 High |
| `src/bot/middleware/relay/mediaHandler.ts` | 741 | 5 | 🟡 High |
| `src/bot/services/userService.ts` | 570 | 6 | 🟡 High |
| `src/db/index.ts` | 696 | 4 | 🟡 High |
| `src/bot/services/rateLimitService.ts` | 531 | 3 | 🟡 High |

**Total**: ~10,800 lines → 46 modules averaging 200-400 lines each

---

## Phased Approach (Bottom-Up Strategy)

Refactor from foundation to application layer to minimize breaking changes.

### Phase 1: Database Layer 🔧

**File**: `src/db/index.ts` (696 lines → 4 modules)

**New Structure**:
```
src/db/
├── pool.ts              # Pool config, stats, monitoring
├── queries.ts           # Query helpers (query, queryOne, queryMany)
├── transactions.ts      # Transaction support
├── topicMessages.ts     # Topic message tracking/cleanup
└── index.ts             # Re-exports all functions
```

**Breakdown**:
- **pool.ts** (~200 lines): Pool configuration, connection stats, monitoring, closePool
- **queries.ts** (~150 lines): Core query helpers (query, queryOne, queryMany)
- **transactions.ts** (~100 lines): Transaction support functions
- **topicMessages.ts** (~200 lines): Topic message tracking and cleanup
- **index.ts** (~50 lines): Re-exports everything for backward compatibility

**Dependencies**: None (foundation layer)

---

### Phase 2: Services Layer 🛠️

#### 2.1 User Service
**File**: `src/bot/services/userService.ts` (570 lines → 6 modules)

**New Structure**:
```
src/bot/services/user/
├── userCrud.ts          # User CRUD operations
├── aliasManagement.ts   # Alias validation, setting, checking
├── roleManagement.ts    # Role and whitelist operations
├── banManagement.ts     # Ban/unban logic
├── recipientFilter.ts   # getRecipientsForRelay logic
├── memberListing.ts     # Active/inactive/banned member lists
└── index.ts             # Re-exports all functions
```

**Breakdown**:
- **userCrud.ts** (~150 lines): getUser, createUser, updateUser, deleteUser
- **aliasManagement.ts** (~120 lines): validateAlias, setAlias, checkAliasExists, findSimilarAliases
- **roleManagement.ts** (~80 lines): updateRole, setWhitelist, unsetWhitelist
- **banManagement.ts** (~80 lines): banUser, unbanUser
- **recipientFilter.ts** (~100 lines): getRecipientsForRelay (complex filtering logic)
- **memberListing.ts** (~100 lines): getActiveMembers, getInactiveMembers, getBannedMembers
- **index.ts** (~40 lines): Re-exports

**Dependencies**: Database layer (Phase 1)

#### 2.2 Rate Limit Service
**File**: `src/bot/services/rateLimitService.ts` (531 lines → 3 modules)

**New Structure**:
```
src/bot/services/rateLimit/
├── userRateLimit.ts     # User-level anti-spam
├── telegramRateLimit.ts # Telegram API rate limiting & queue
├── rateLimitedSenders.ts # All sendXRateLimited functions
└── index.ts             # Re-exports all functions
```

**Breakdown**:
- **userRateLimit.ts** (~100 lines): User-level spam detection and throttling
- **telegramRateLimit.ts** (~150 lines): Global API rate limiting, queue management
- **rateLimitedSenders.ts** (~250 lines): All sendPhotoRateLimited, sendVideoRateLimited, etc.
- **index.ts** (~30 lines): Re-exports

**Dependencies**: Database layer (Phase 1)

---

### Phase 3: Handlers Layer 🎯

#### 3.1 Commands Handler
**File**: `src/bot/handlers/commands.ts` (790 lines → 5 modules)

**New Structure**:
```
src/bot/handlers/commands/
├── userCommands.ts           # /start, /help, /stats, /alias
├── socialCommands.ts         # /block, /flag
├── informationCommands.ts    # /rules, /welcome, /version, /test
├── accountCommands.ts        # /leave
├── aliasHandler.ts           # Alias input mode handling
└── index.ts                  # Exports combined handler
```

**Breakdown**:
- **userCommands.ts** (~250 lines): /start (with deep links), /help, /stats, /alias
- **socialCommands.ts** (~200 lines): /block, /flag (with flag notifications)
- **informationCommands.ts** (~150 lines): /rules, /welcome, /version, /test
- **accountCommands.ts** (~100 lines): /leave command
- **aliasHandler.ts** (~80 lines): Text input handler for alias setting
- **index.ts** (~10 lines): Combines all handlers with `composer.use(...)`

**Dependencies**: Services layer (Phase 2)

#### 3.2 Callbacks Handler
**File**: `src/bot/handlers/callbacks.ts` (3,282 lines → 8 modules)

**New Structure**:
```
src/bot/handlers/callbacks/
├── moderationCallbacks.ts    # warn, kick, ban, mute, unmute actions
├── approvalCallbacks.ts      # approve, reject user workflow
├── memberListCallbacks.ts    # members, navigation, search, userinfo
├── flagCallbacks.ts          # view_flag, dismiss_flag, warn/ban from flag
├── rulesCallbacks.ts         # edit_rule, add_rule, icon/text/toggle/delete
├── welcomeCallbacks.ts       # edit_welcome, add_welcome
├── topicCleanupCallbacks.ts  # clear botlog/approvals/audit/flag topics
├── userCallbacks.ts          # confirm_leave, cancel_leave, admin_help
└── index.ts                  # Exports combined handler
```

**Breakdown**:
- **moderationCallbacks.ts** (~500 lines): warn_user, kick_user, ban_user, mute_user, unmute_user, block_user, delwarn, delkick, delban
- **approvalCallbacks.ts** (~400 lines): approve_user, reject_user, cleanup pending media
- **memberListCallbacks.ts** (~600 lines): show_members, jump_to_letter, back_to_members, search_members, userinfo, viewmedia
- **flagCallbacks.ts** (~400 lines): view_flag, dismiss_flag, warn_from_flag, ban_from_flag
- **rulesCallbacks.ts** (~500 lines): edit_rule, add_rule, rule_icon, rule_text, rule_toggle, rule_delete
- **welcomeCallbacks.ts** (~300 lines): edit_welcome, add_welcome
- **topicCleanupCallbacks.ts** (~400 lines): confirm_clear_botlog, confirm_clear_approvals, etc.
- **userCallbacks.ts** (~150 lines): confirm_leave, cancel_leave, admin_help
- **index.ts** (~30 lines): Combines all action handlers

**Dependencies**: Services layer (Phase 2)

#### 3.3 Moderation Handler
**File**: `src/bot/handlers/moderation.ts` (2,687 lines → 7 modules)

**New Structure**:
```
src/bot/handlers/moderation/
├── userModeration.ts         # /warn, /kick, /ban, /mute, /unmute
├── moderationHistory.ts      # /delwarn, /delkick, /delban
├── memberManagement.ts       # /user, /members, /checkblocked
├── adminCommands.ts          # /promote, /whitelist, /unwhitelist
├── contentManagement.ts      # /delete, /msglink, /flags
├── lobbyConfiguration.ts     # /editrules, /editwelcome, /announce
├── topicCleanup.ts           # /clear* commands
└── index.ts                  # Exports combined handler
```

**Breakdown**:
- **userModeration.ts** (~600 lines): /warn, /kick, /ban, /unban, /mute, /unmute
- **moderationHistory.ts** (~400 lines): /delwarn, /delkick, /delban
- **memberManagement.ts** (~500 lines): /user, /members, /checkblocked
- **adminCommands.ts** (~400 lines): /promote, /whitelist, /unwhitelist
- **contentManagement.ts** (~300 lines): /delete, /msglink, /flags
- **lobbyConfiguration.ts** (~350 lines): /editrules, /editwelcome, /announce, sendLobbyNotification
- **topicCleanup.ts** (~100 lines): All /clear* commands
- **index.ts** (~30 lines): Combines all handlers

**Dependencies**: Services layer (Phase 2)

---

### Phase 4: Relay System 🔄

#### 4.1 Relay Orchestrator
**File**: `src/bot/middleware/relay/index.ts` (1,478 lines → 5 modules)

**New Structure**:
```
src/bot/middleware/relay/
├── relayOrchestrator.ts      # Core relay logic and orchestration
├── mediaGroupProcessor.ts    # Media group buffering & processing
├── singleMessageProcessor.ts # Single message handling
├── linkFilter.ts             # Link detection & filtering
├── deactivatedUserHandler.ts # User cleanup on 403 errors
├── mediaHandler/             # (See 4.2 below)
├── duplicateDetector.ts      # (existing - keep as is)
├── messageMapper.ts          # (existing - keep as is)
├── quotaManager.ts           # (existing - keep as is)
├── approvalFlow.ts           # (existing - keep as is)
├── types.ts                  # (existing - keep as is)
└── index.ts                  # Main relay middleware export
```

**Breakdown**:
- **relayOrchestrator.ts** (~400 lines): Core relay coordination, recipient fetching, batching orchestration
- **mediaGroupProcessor.ts** (~300 lines): Media group buffering, timeout handling, group assembly
- **singleMessageProcessor.ts** (~300 lines): Single message relay logic, reply chain handling
- **linkFilter.ts** (~150 lines): Link detection and filtering logic
- **deactivatedUserHandler.ts** (~150 lines): Handle 403 errors, deactivate users, cleanup
- **index.ts** (~200 lines): Main relayMiddleware entry point

**Dependencies**: Services layer (Phase 2), existing relay utilities

#### 4.2 Media Handler
**File**: `src/bot/middleware/relay/mediaHandler.ts` (741 lines → 5 modules)

**New Structure**:
```
src/bot/middleware/relay/mediaHandler/
├── singleMessageRelay.ts     # relaySingleMessageToRecipient
├── mediaGroupRelay.ts        # relayMediaGroupToRecipient
├── senderRelay.ts            # relaySenderSingleMessage
├── mediaTypeHandlers.ts      # Type-specific send functions
├── confirmationTracker.ts    # Batched confirmation tracking
└── index.ts                  # Re-exports all relay functions
```

**Breakdown**:
- **singleMessageRelay.ts** (~200 lines): Main single message relay with retry logic
- **mediaGroupRelay.ts** (~150 lines): Media group relay logic
- **senderRelay.ts** (~100 lines): Relay message back to sender
- **mediaTypeHandlers.ts** (~200 lines): sendPhoto, sendVideo, sendDocument, etc.
- **confirmationTracker.ts** (~80 lines): Track batched confirmations
- **index.ts** (~10 lines): Re-exports

**Dependencies**: Rate limit service (Phase 2), relay utilities

---

## Implementation Strategy

### For Each File Refactor:

1. **Create subdirectory** for the new modules
2. **Extract code** to new files (copy exact logic, no modifications)
3. **Create index.ts** that re-exports everything
4. **Update imports** in dependent files to use new paths
5. **Delete old file** once all imports updated
6. **Verify build**: `npm run build && npm run lint`
7. **Test manually** using checklist below

### Git Strategy:

- One commit per file refactor (8 commits total)
- Commit message format: `refactor: split <filename> into <N> modules`
- Easy rollback if issues arise

---

## Build Verification

After each file refactor, run:

```bash
npm run build
npm run lint
```

Both must pass before proceeding to next file.

---

## Manual Testing Checklist

### ✅ After Phase 1 (Database Layer)
- [ ] Bot starts without errors
- [ ] Database connection established
- [ ] Any command executes (proves queries work)

### ✅ After Phase 2 (Services Layer)
- [ ] User registration works (`/start`)
- [ ] Alias setting works (`/alias`)
- [ ] Message sending doesn't hit rate limit errors
- [ ] User stats display (`/stats`)
- [ ] Role changes work (test `/promote` as admin)

### ✅ After Phase 3 (Handlers Layer)

**User Commands**:
- [ ] `/start` - Onboarding flow works
- [ ] `/help` - Help message displays
- [ ] `/stats` - Statistics display correctly
- [ ] `/alias` - Alias setting works
- [ ] `/block` - Block flow works
- [ ] `/flag` - Flagging works
- [ ] `/rules` - Rules display
- [ ] `/welcome` - Welcome message displays
- [ ] `/leave` - Leave confirmation appears

**Mod Commands**:
- [ ] `/warn` - Warning issued successfully
- [ ] `/kick` - Kick executes
- [ ] `/ban` - Ban executes
- [ ] `/mute` - Mute executes
- [ ] `/unmute` - Unmute executes
- [ ] `/delwarn` - Warning deletion works
- [ ] `/members` - Member list displays
- [ ] `/user` - User info displays
- [ ] `/checkblocked` - Block checking works

**Admin Commands**:
- [ ] `/promote` - Role promotion works
- [ ] `/whitelist` - Whitelist addition works
- [ ] `/announce` - Announcement sends
- [ ] `/editrules` - Rules editor appears
- [ ] `/editwelcome` - Welcome editor appears

**Callback Buttons**:
- [ ] Approve/reject buttons work
- [ ] Moderation action buttons work (warn, kick, ban)
- [ ] Member list navigation works
- [ ] Flag action buttons work
- [ ] Rule editing buttons work
- [ ] Leave confirmation buttons work

### ✅ After Phase 4 (Relay System)
- [ ] Text messages relay to all users
- [ ] Photos relay correctly
- [ ] Videos relay correctly
- [ ] Documents relay correctly
- [ ] Media albums relay as groups (not individually)
- [ ] Replies maintain threading
- [ ] Links are filtered if configured
- [ ] Rate limiting prevents flood errors
- [ ] Deactivated users handled gracefully
- [ ] Message sender receives their own message back

---

## Critical Safeguards

1. **No logic changes** - Only move code, never modify behavior
2. **Preserve all exports** - Public APIs remain identical
3. **TypeScript enforcement** - Leverage compiler to catch broken imports
4. **Incremental progress** - Complete each phase before starting next
5. **Git commits** - Atomic commits for easy rollback
6. **Test thoroughly** - Manual testing after each phase
7. **Backup database** - Before starting, backup production DB

---

## Expected Outcomes

### Code Quality
- ✅ **46 focused modules** averaging 200-400 lines each
- ✅ **Clear separation of concerns**
- ✅ **Single Responsibility Principle** followed
- ✅ **Easier code navigation** in IDE
- ✅ **Better code search** results

### Maintainability
- ✅ **Faster bug location** (know exactly which file to check)
- ✅ **Easier code reviews** (smaller diffs, focused changes)
- ✅ **Simpler testing** (smaller units to test)
- ✅ **Better onboarding** (new devs can understand one module at a time)

### Performance
- ✅ **Faster compilation** (smaller units)
- ✅ **Better tree-shaking** potential
- ✅ **Improved IDE performance** (smaller files to parse)

### Functionality
- ✅ **Zero breaking changes** - All features work identically
- ✅ **Backward compatible** - All imports preserved via index.ts

---

## Risk Assessment

### Low Risk Phases
- **Phase 1 (Database)**: Simple query helpers, easy to verify
- **Phase 2 (Services)**: Well-isolated business logic

### Medium Risk Phases
- **Phase 3 (Handlers)**: Many commands, but straightforward routing

### Higher Risk Phase
- **Phase 4 (Relay)**: Complex state management, requires thorough testing

**Mitigation**: Test relay system extensively, have rollback plan ready

---

## Rollback Plan

If issues arise during any phase:

1. **Identify** which commit introduced the issue
2. **Revert** the specific commit: `git revert <commit-hash>`
3. **Fix** the issue offline
4. **Re-apply** once fixed

Each phase is an atomic commit, making rollback straightforward.

---

## Timeline Estimate

- **Phase 1**: 2-3 hours (database layer is straightforward)
- **Phase 2**: 3-4 hours (two services to split)
- **Phase 3**: 6-8 hours (three large handlers, extensive testing)
- **Phase 4**: 4-5 hours (complex relay logic, thorough testing)

**Total**: 15-20 hours of focused work

---

## Post-Refactoring Tasks

1. **Update documentation** - Reflect new structure in CLAUDE.md
2. **Add module READMEs** - Brief description of each subdirectory's purpose
3. **Create architecture diagram** - Visual representation of new structure
4. **Review for further improvements** - Identify any remaining large files (300-500 line range)

---

## Success Criteria

- ✅ All 8 files successfully split
- ✅ All tests pass (`npm run build && npm run lint`)
- ✅ All manual tests pass
- ✅ No functionality broken
- ✅ Code is more maintainable (subjective but team should agree)
- ✅ Future development is easier (can add features to specific modules)

---

## Notes

- This refactoring is **purely structural** - no feature changes
- All existing functionality must work identically
- Focus on **maintainability**, not performance (though may improve)
- Can be done incrementally over multiple PRs if preferred
- Each phase can be reviewed separately

---

**Status**: Ready to implement
**Next Step**: Begin Phase 1 (Database Layer)
