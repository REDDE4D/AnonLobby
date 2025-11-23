# Pending Approvals Management Command

## Overview

The `/pendingapprovals` command provides admins with an easy way to view and manage pending user approval requests in a button-based interface.

## Command Usage

### View Pending Approvals

```
/pendingapprovals
```

This command will display:

- Total count of pending approval requests
- List of users awaiting approval with:
  - User alias
  - Number of media items submitted
  - Time since submission (e.g., "2h ago", "3d ago")
- Individual "Remove" buttons for each approval request
- A "Remove All" button at the bottom

## Features

### Individual Removal

Each pending approval has its own "🗑️ Remove [User]" button that allows you to:

- Remove a specific approval request
- Automatically refresh the list after removal
- See updated count of remaining approvals

### Bulk Removal

The "🗑️ Remove All" button at the bottom allows you to:

- Remove all pending approval requests at once
- See confirmation of how many approvals were removed
- Quickly clear the approval queue

## Access Control

- **Required Permission:** Admin only
- Users without admin permissions will receive: "❌ This command is only available to admins."

## Example Output

```
📋 Pending Approval Requests

Found 3 pending approvals:

• Alice - 2 media (1h ago)
• Bob - 1 media (3h ago)
• Charlie - 3 media (2d ago)

[🗑️ Remove Alice]
[🗑️ Remove Bob]
[🗑️ Remove Charlie]
[🗑️ Remove All]
```

## Implementation Details

### Files Modified

1. **src/bot/services/approvalService.ts**

   - Added `getAllPendingApprovals()` function to fetch all pending approvals

2. **src/bot/handlers/moderation/adminCommands.ts**

   - Added `/pendingapprovals` command handler
   - Added `getTimeAgo()` helper function for time formatting

3. **src/bot/handlers/callbacks/approvalCallbacks.ts**
   - Added `remove_approval:approvalId` callback handler for individual removal
   - Added `remove_all_approvals` callback handler for bulk removal
   - Added duplicate `getTimeAgo()` helper function

### Database Queries

The command uses existing database queries:

- `getAllPendingApprovals()`: Fetches all approvals with `status = 'pending'`
- `deletePendingApproval(id)`: Removes a specific approval by ID
- `getUserById(userId)`: Retrieves user information for display

## Use Cases

1. **Regular Queue Maintenance**: Admins can periodically review and clean up stale approval requests
2. **Reset After Migration**: Quickly clear all pending approvals after database changes
3. **User Management**: Remove specific users from the approval queue who may have left or been banned
4. **Queue Overview**: Get a quick snapshot of all users waiting for approval

## Notes

- The list automatically refreshes after removing individual approvals
- Timestamps are formatted in a user-friendly way (minutes, hours, or days)
- All removal actions are logged for audit purposes
- The command respects the existing authorization system
