# Queue Clearing - Quick Reference Card

## 🚨 Emergency Recovery

### Quick Actions

**Bot Slow/Stuck?**

```
/clearqueues
```

**After Downtime?**

1. Edit `.env`: `CLEAR_QUEUES_ON_RESTART=true`
2. Restart bot
3. Edit `.env`: `CLEAR_QUEUES_ON_RESTART=false`

**Check Status**

```
/queuestats
```

---

## 📋 Commands (Admin Only)

| Command        | Description           |
| -------------- | --------------------- |
| `/queuestats`  | View queue statistics |
| `/clearqueues` | Clear all queues NOW  |

---

## ⚙️ Configuration

```env
# Automatic clearing on restart (use temporarily)
CLEAR_QUEUES_ON_RESTART=true   # Clear on restart
CLEAR_QUEUES_ON_RESTART=false  # Normal (default)
```

---

## ✅ What Gets Cleared

- ✅ Rate limit queue
- ✅ Sender throttle queue
- ✅ Processing messages tracking
- ✅ Media group buffers
- ✅ All caches

**Safe**: Messages already in database ✓

---

## 🔍 When to Use

| Situation         | Action                |
| ----------------- | --------------------- |
| Bot slow/hanging  | `/clearqueues`        |
| After downtime    | Restart with clearing |
| High memory       | `/clearqueues`        |
| After maintenance | `/clearqueues`        |

---

## 📊 Reading Queue Stats

```
Sender Throttle Queue:
• Active senders: 5       ← Users with queued messages
• Messages queued: 12     ← Total messages waiting
• Currently processing: 2 ← Being processed now

Rate Limit Queue:
• Total messages: 45      ← Outbound messages waiting
• Active users: 8         ← Users with messages queued
• Processing: 3           ← Being sent now
• Tracked chats: 142      ← Rate limit tracking
```

**Good**: Low numbers (<50)  
**Warning**: Medium numbers (50-500)  
**Critical**: High numbers (>500) - Clear immediately

---

## 🛡️ Safety

- Messages already stored in database ✓
- Users already got confirmation ✓
- Minimal impact on users ✓
- Can re-send if needed ✓

---

## 📖 Full Docs

- `docs/fixes/QUEUE_CLEARING_FEATURE.md` - Complete documentation
- `QUEUE_CLEARING_SUMMARY.md` - Implementation summary
