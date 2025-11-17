# New Features Implemented
**Date**: 2025-11-16

## 🆕 Feature 1: Alias Change Cooldown (7 Days)

### Overview
Users can now only change their alias once every 7 days to prevent abuse and maintain lobby stability.

### Implementation Details
- **Migration**: `db/migrations/004_add_alias_changed_at.sql`
  - Adds `alias_changed_at` column to track when alias was last changed
  - Initializes existing users with `joined_at` or current timestamp
  - Adds index for efficient querying

- **Service Layer**: `src/bot/services/userService.ts`
  - New function: `canChangeAlias(user: User)`
  - Returns cooldown status and days remaining
  - Updated `setUserAlias()` to set `alias_changed_at = NOW()`
  - Updated `User` interface to include `alias_changed_at` field

- **Command Handler**: `src/bot/handlers/commands.ts`
  - `/alias` command now checks cooldown before allowing changes
  - Shows clear message with days remaining if in cooldown
  - Displays last change date for transparency

### User Experience
```
User tries to change alias within 7 days:

⏳ Alias Change Cooldown

You can change your alias again in 5 days

Last changed: 11/11/2025
Current alias: OldName
```

```
User tries after 7 days:

🔄 Change Alias

Current alias: OldName

Send your new alias:
• 3-24 characters
• Letters, numbers, underscores, hyphens only
• Must be unique
```

### Benefits
- **Prevents spam**: Users can't rapidly cycle through aliases
- **Maintains accountability**: Users can't evade blocks/bans by changing aliases
- **Improves UX**: Other users can recognize regular members
- **Fair system**: Clear rules with transparent countdown

---

## 🆕 Feature 2: Complete Rule Editing System

### Overview
Admins can now fully create and edit lobby rules through an interactive text-based interface.

### Implementation Details
- **Session Storage**: `src/bot/handlers/callbacks.ts`
  - In-memory `ruleEditSessions` Map to track editing state
  - Stores selected icon and rule ID during multi-step process
  - Automatic cleanup after completion

- **New Handlers**:
  1. **`rule_text:ruleId`** - Edit existing rule text
     - Shows current rule content
     - Prompts for "Title | Description" format
     - Sets up session with existing icon

  2. **Text Input Handler** - Processes rule text
     - Validates "Title | Description" format
     - Creates new rule or updates existing
     - Auto-assigns rule numbers
     - Clears session on completion

  3. **Enhanced Icon Selection** - Fixed to work with sessions
     - Stores icon choice in session
     - Works for both new and existing rules

### User Flow

#### Creating New Rule:
1. Admin clicks "➕ Add New Rule"
2. System shows icon selector (🤝 🚫 📊 ✅ 🔒 etc.)
3. Admin clicks desired icon
4. System prompts: "Send title and description"
5. Admin sends: `No Spam | Quality over quantity`
6. System creates rule and confirms

#### Editing Existing Rule:
1. Admin clicks rule from list
2. Admin clicks "✏️ Edit Text"
3. System shows current content
4. Admin sends new: `Updated Title | Updated description`
5. System updates rule and confirms

### Format Validation
```typescript
// Valid formats:
"Be Respectful | No harassment or hate speech"
"No Spam | Quality over quantity"

// Invalid formats:
"Just a title"  // Missing description
"Title|"        // Empty description
"No separator"  // Missing pipe
```

### Benefits
- **Complete workflow**: No more incomplete TODO comments
- **User-friendly**: Clear prompts and examples
- **Error handling**: Validates format and provides helpful feedback
- **Flexible**: Works for both creating and editing
- **Admin-only**: Proper permission checks

---

## 📊 Technical Summary

### Database Changes
**Migration 004**: `alias_changed_at` column
- Column: `TIMESTAMP WITH TIME ZONE`
- Nullable: Yes (for backwards compatibility)
- Indexed: Yes
- Default: Set to `joined_at` for existing users

### New Functions
1. `canChangeAlias(user)` - Check 7-day cooldown
2. Enhanced `setUserAlias()` - Updates timestamp
3. Rule text input handler - Parses and saves rules

### Files Modified
- `db/migrations/004_add_alias_changed_at.sql` (NEW)
- `src/bot/services/userService.ts`
- `src/bot/handlers/commands.ts`
- `src/bot/handlers/callbacks.ts`

### Code Quality
- ✅ TypeScript compiles without errors
- ✅ ESLint: 31 warnings (unchanged, all for `any` types)
- ✅ No breaking changes
- ✅ Backwards compatible

---

## 🧪 Testing Checklist

### Alias Cooldown
- [ ] Set alias for first time (should work)
- [ ] Try to change alias immediately (should block with 7 days message)
- [ ] Try to change alias after 8 days (should allow)
- [ ] Check that `alias_changed_at` updates correctly
- [ ] Verify old users without `alias_changed_at` can still change

### Rule Editing
- [ ] Create new rule with icon selection
- [ ] Edit existing rule text
- [ ] Test invalid format (no pipe separator)
- [ ] Test empty title or description
- [ ] Verify non-admins cannot edit rules
- [ ] Check rule numbering auto-increments correctly

### Integration
- [ ] Run migration 004 on fresh database
- [ ] Run migration 004 on existing database with users
- [ ] Test `/alias` command with cooldown
- [ ] Test rule editing in admin panel
- [ ] Verify no conflicts with existing features

---

## 📝 Migration Instructions

### For Fresh Installations
1. Run all migrations in order: `npm run migrate`
2. All features will be available

### For Existing Installations
1. **Backup database first!**
2. Run migration: `npm run migrate`
3. Existing users will have `alias_changed_at` set to their `joined_at`
4. Users can change alias once immediately, then 7-day cooldown applies
5. Existing rules remain unchanged and editable

### Rollback (if needed)
```sql
-- To rollback migration 004:
ALTER TABLE users DROP COLUMN alias_changed_at;
```

---

## 🎯 Future Enhancements

### Potential Improvements
1. **Configurable cooldown**: Make 7 days configurable via env variable
2. **Admin override**: Allow admins to bypass cooldown for specific users
3. **Audit log**: Track alias changes in audit log
4. **Rule preview**: Show preview before saving
5. **Bulk rule import**: Import rules from JSON/CSV
6. **Rule reordering**: Drag-and-drop or manual reordering UI

### Known Limitations
1. Session storage is in-memory (lost on restart)
   - Impact: If bot restarts while admin is editing, they must restart
   - Solution: Could use Redis or database for persistence
2. Text handler uses deprecated `.on("text")` in Telegraf
   - Impact: May need updating in future Telegraf versions
   - Current: Still works, just shows deprecation warning

---

## 🎉 Summary

**All Priority 2 features are now complete!**

✅ Alias change cooldown (7 days)
✅ Rule editing text input handler
✅ N+1 query optimization
✅ Error recovery in quota jobs

The bot now has a complete feature set with no incomplete TODOs in Priority 1 or 2 categories.
