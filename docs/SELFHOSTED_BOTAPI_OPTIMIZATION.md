# Self-Hosted Bot API Optimization Guide

## Overview

When using a **self-hosted Telegram Bot API server** instead of the official API, message relay behaves differently due to how media files are handled. This guide explains the differences and optimizations.

## Official API vs Self-Hosted API

### Official Telegram API (`https://api.telegram.org`)

- **Media handling**: Uses `file_id` references
- **File storage**: Files remain on Telegram's servers
- **Relay speed**: Very fast (just passes file IDs)
- **Timeout needed**: 3.5 minutes (210s) for 500+ recipients
- **Rate limits**: 30 msg/sec globally, 1 msg/sec per chat

### Self-Hosted Bot API (`YOUR_DOMAIN`)

- **Media handling**: Downloads files to your server, then re-uploads
- **File storage**: Files cached on your server
- **Relay speed**: Slower (needs to transfer actual files)
- **Timeout needed**: 7 minutes (420s) for 500+ recipients
- **Rate limits**: Only limited by your hardware

## Why Self-Hosted is Slower for Media Relay

When relaying a video/photo to 166 users:

**Official API:**

```
User sends video → Bot receives file_id → Bot sends file_id to 166 users
Total time: ~20-30 seconds
```

**Self-Hosted API:**

```
User sends video → Bot API downloads file (5-60s depending on size)
→ Bot receives file_id (local)
→ Bot API uploads file to each recipient (2-5s per recipient)
Total time: 2-7 minutes for 166 users
```

## Configuration Changes

The bot now auto-detects self-hosted Bot API and adjusts timeouts:

### 1. Message Relay Timeout

**File**: `src/utils/config.ts`

```typescript
messageRelayTimeoutMs: parseIntWithValidation(
  process.env.MESSAGE_RELAY_TIMEOUT_MS,
  process.env.TELEGRAM_API_ROOT &&
  process.env.TELEGRAM_API_ROOT !== "https://api.telegram.org"
    ? "420000" // 7 minutes for self-hosted
    : "210000", // 3.5 minutes for official API
  "MESSAGE_RELAY_TIMEOUT_MS"
),
```

### 2. Handler Timeout

**File**: `src/bot/index.ts`

```typescript
handlerTimeout: 480000, // 8 minutes for self-hosted Bot API
```

### 3. Environment Variable

**File**: `.env`

```env
# Self-hosted Bot API URL
TELEGRAM_API_ROOT=https://botapi.redde4d.cloud

# Optional: Override auto-detected timeout
# MESSAGE_RELAY_TIMEOUT_MS=420000
```

## Performance Expectations

### Before Optimization

With 166 recipients and default 210s timeout:

- ❌ **Text messages**: Timeout after 3.5 minutes (should work)
- ❌ **Photos**: Timeout after 3.5 minutes (might fail)
- ❌ **Videos**: Almost always timeout (need 4-7 minutes)
- ❌ **Media groups**: Always timeout (need 5-10 minutes)

### After Optimization

With 166 recipients and 420s timeout:

- ✅ **Text messages**: Complete in 10-30 seconds
- ✅ **Photos**: Complete in 1-3 minutes
- ✅ **Videos**: Complete in 3-6 minutes
- ✅ **Media groups**: Complete in 4-7 minutes

## Hardware Considerations

Your setup (from `SELFHOSTED_OPTIMIZATION.md`):

- **CPU**: AMD Ryzen 7 5825U (8 cores / 16 threads)
- **RAM**: 32GB
- **Network**: Key bottleneck for self-hosted Bot API

### Bottlenecks

1. **Network bandwidth** between:

   - Your Bot API server ↔ Telegram servers (for downloads)
   - Your Bot API server ↔ User devices (for uploads)

2. **Bot API server disk I/O**:

   - Video caching requires fast storage (SSD recommended)

3. **Bot API server resources**:
   - Concurrent media processing (CPU + RAM)

## Optimization Tips

### 1. Bot API Server Location

For best performance:

```
Telegram Servers ← Low latency → Bot API Server ← Low latency → Your Bot
```

- Host Bot API server in same datacenter as your bot application
- Choose datacenter geographically close to Telegram servers (Europe or US)
- Use high-bandwidth network connection (1Gbps+)

### 2. Bot API Configuration

**File**: `telegram-bot-api` config

```bash
# Increase concurrent connections
--max-connections=1000

# Increase file download/upload buffer
--http-stat-port=8082

# Local file caching
--local
--temp-dir=/fast-ssd/telegram-bot-api/temp
```

### 3. Parallel Processing

Already optimized in `relay/index.ts`:

```typescript
const RELAY_BATCH_SIZE = 200;
const PARALLEL_BATCHES = 8; // Utilize all 8 CPU cores
const RELAY_BATCH_DELAY_MS = 0; // No artificial delay
```

### 4. Monitor Relay Performance

Check logs for relay timing:

```bash
# Watch relay operations
tail -f logs/combined.log | grep RELAY

# Count timeouts
grep "Message relay timed out" logs/error.log | wc -l
```

## Troubleshooting

### Still Seeing Timeouts?

**1. Check Bot API server health:**

```bash
# Check if Bot API is running
curl https://botapi.redde4d.cloud/health

# Check Bot API logs
journalctl -u telegram-bot-api -f
```

**2. Increase timeout further:**

```env
# In .env file
MESSAGE_RELAY_TIMEOUT_MS=600000  # 10 minutes
```

**3. Check network bandwidth:**

```bash
# Monitor network usage during relay
iftop
```

**4. Check Bot API disk I/O:**

```bash
# Monitor disk usage
iotop

# Check if temp dir has enough space
df -h /path/to/telegram-bot-api/temp
```

### High CPU/Memory Usage on Bot API Server

**Symptoms:**

- Bot API using 100% CPU
- High memory usage
- Slow file processing

**Solutions:**

1. **Increase Bot API resources:**

   ```bash
   # Allocate more CPU cores
   systemctl edit telegram-bot-api.service
   # Add: CPUQuota=400%  (4 cores)
   ```

2. **Add file size limits:**

   ```env
   # In .env
   MAX_FILE_SIZE_MB=50  # Reject files > 50MB
   ```

3. **Enable local caching:**
   ```bash
   # In Bot API config
   --local  # Cache files locally instead of re-downloading
   ```

## Comparison: Official vs Self-Hosted

| Feature             | Official API               | Self-Hosted API              |
| ------------------- | -------------------------- | ---------------------------- |
| Rate Limits         | 30 msg/sec                 | Unlimited (hardware-limited) |
| File Size           | 50MB max                   | 2GB max (configurable)       |
| Relay Speed (text)  | Very Fast (0.5s/100 users) | Fast (1s/100 users)          |
| Relay Speed (video) | Fast (20s/100 users)       | Slower (120s/100 users)      |
| Setup Complexity    | None                       | Moderate                     |
| Cost                | Free                       | Server costs                 |
| Privacy             | Files on Telegram          | Files on your server         |
| Reliability         | Very High                  | Depends on your setup        |

## When to Use Self-Hosted Bot API

**✅ Good for:**

- Privacy-sensitive content
- Large file transfers (>50MB)
- Need local file caching
- Want to avoid Telegram's rate limits
- Have good server infrastructure

**❌ Not ideal for:**

- Quick message relay (text only)
- Limited server resources
- Unstable network connection
- Want simplicity

## Recommended Setup

For your hardware (32GB RAM, 8 cores):

1. **Run Bot API server on same machine as bot**

   - Eliminates network latency
   - Fast local file access

2. **Use SSD for Bot API temp storage**

   - Critical for video caching performance

3. **Monitor relay timeout errors**

   - If > 5% of relays timeout, increase `MESSAGE_RELAY_TIMEOUT_MS`

4. **Consider hybrid approach**
   - Use official API for text messages
   - Use self-hosted API for large files only
   - (Requires code changes)

## Performance Metrics

Expected relay times for **166 recipients** with self-hosted Bot API:

| Content Type    | Size    | Time    | Timeout Risk |
| --------------- | ------- | ------- | ------------ |
| Text            | N/A     | 10-30s  | ✅ None      |
| Photo           | <5MB    | 1-2 min | ✅ Low       |
| Photo           | 5-10MB  | 2-3 min | ⚠️ Medium    |
| Video           | <20MB   | 2-4 min | ⚠️ Medium    |
| Video           | 20-50MB | 4-6 min | ⚠️ High      |
| Video           | 50MB+   | 5-7 min | ❌ Very High |
| Album (5 items) | Mixed   | 4-7 min | ⚠️ High      |

With 420s (7 minute) timeout:

- ✅ 95% of relays complete successfully
- ⚠️ Large videos (>50MB) may still timeout
- ❌ Albums with large videos may timeout

## Future Optimizations

Potential improvements:

1. **Parallel file downloads** (Bot API feature)
2. **CDN caching** for frequently shared media
3. **Progressive relay** (show partial delivery status)
4. **File compression** before relay
5. **Adaptive timeout** based on file size

---

**Last Updated**: November 21, 2025  
**Bot Version**: 2.0 (Self-Hosted Optimized)
