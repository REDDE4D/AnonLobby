# Granular Media Restrictions

## Summary

Split the single "Media Restricted" toggle into per-type restriction toggles, while keeping the existing toggle as a master override. Configurable via both the Telegram bot settings panel and the dashboard.

## Current State

- `media_restricted` — blocks ALL non-text media
- `stickers_restricted` — blocks stickers (independent toggle)
- `gifs_restricted` — blocks GIFs/animations (independent toggle)
- `messages_restricted` — blocks text messages (independent toggle)

All restrictions exempt users with `bypass_content_restrictions` role permission or `is_whitelisted` flag.

## Design

### New Settings (Database)

New migration adds 6 boolean settings to `bot_settings`:

| Setting Key | Default | Description |
|---|---|---|
| `photos_restricted` | `false` | Block photos |
| `videos_restricted` | `false` | Block videos |
| `audio_restricted` | `false` | Block music/audio files |
| `voice_restricted` | `false` | Block voice messages |
| `video_notes_restricted` | `false` | Block video notes (round bubbles) |
| `documents_restricted` | `false` | Block documents/files |

Existing settings unchanged:
- `media_restricted` becomes the **master switch** — when ON, overrides all individual media toggles
- `stickers_restricted`, `gifs_restricted`, `messages_restricted` stay as-is

### Relay Middleware Logic

In `src/bot/middleware/relay/index.ts`, the restriction check logic becomes:

```
media_restricted (master) ON  -> block all non-text media (unchanged behavior)
media_restricted (master) OFF -> check individual type toggles:
  photo      -> photos_restricted
  video      -> videos_restricted
  audio      -> audio_restricted
  voice      -> voice_restricted
  video_note -> video_notes_restricted
  document   -> documents_restricted
  sticker    -> stickers_restricted (existing)
  animation  -> gifs_restricted (existing)
```

The existing separate `if` blocks for stickers and GIFs get folded into the same type-mapping pattern. User-facing error messages remain type-specific (e.g., "Photos are currently restricted" vs "Voice messages are currently restricted").

The `bypass_content_restrictions` role permission and `is_whitelisted` exemption apply to all toggles, same as today.

### Settings Manager

Add to `src/utils/settingsManager.ts`:

Getter methods following the existing pattern:
- `getPhotosRestricted(): boolean`
- `getVideosRestricted(): boolean`
- `getAudioRestricted(): boolean`
- `getVoiceRestricted(): boolean`
- `getVideoNotesRestricted(): boolean`
- `getDocumentsRestricted(): boolean`

Convenience method for the relay middleware:
- `isMediaTypeRestricted(type: MessageType): boolean` — checks master switch first, then individual type lookup. Keeps relay middleware clean.

### Bot UI (Telegram Inline Keyboard)

The restrictions panel in `src/bot/handlers/callbacks/admin/systemControl/restrictionControl.ts` expands to:

```
Content Restrictions

Messages Restricted: Disabled
Media Restricted (Master): Disabled

-- Individual Media Types --
Photos: OK       Videos: OK
Audio: OK        Voice: OK
Video Notes: OK  Documents: OK
Stickers: OK     GIFs: OK

[Toggle Messages]
[Toggle Media (Master)]
[Photos]   [Videos]
[Audio]    [Voice]
[V.Notes]  [Docs]
[Stickers] [GIFs]
[Back] [Close]
```

When the master `media_restricted` is ON, individual toggle statuses show "(master override)". Tapping an individual toggle still changes the underlying setting value (takes effect when master is turned off).

Callback data: `control:toggle_photos`, `control:toggle_videos`, `control:toggle_audio`, `control:toggle_voice`, `control:toggle_vnotes`, `control:toggle_docs` — following the existing `control:toggle_media` / `control:toggle_messages` pattern.

### Dashboard UI

New entries in `dashboard/src/utils/settingsMeta.ts` under the "Content Restrictions" subgroup:

- `photos_restricted` -> "Photos Restricted"
- `videos_restricted` -> "Videos Restricted"
- `audio_restricted` -> "Audio/Music Restricted"
- `voice_restricted` -> "Voice Messages Restricted"
- `video_notes_restricted` -> "Video Notes Restricted"
- `documents_restricted` -> "Documents Restricted"

All booleans — rendered as toggles automatically by the existing settings editor. No custom component needed.

The `media_restricted` label updates to "Media Restricted (Master)" to clarify the hierarchy.

### Bot-side Settings Meta

Add the new settings to the "Content Restrictions" subgroup in `src/utils/settingsMeta.ts` so they appear in the bot's `/settings` menu alongside the existing restriction toggles.

## Files to Modify

1. **New migration** `db/migrations/XXX_add_granular_media_restrictions.sql` — insert 6 new settings
2. **`src/utils/settingsManager.ts`** — add 6 getters + `isMediaTypeRestricted()` convenience method
3. **`src/bot/middleware/relay/index.ts`** — replace restriction check block with `isMediaTypeRestricted()` call
4. **`src/bot/handlers/callbacks/admin/systemControl/restrictionControl.ts`** — expand panel UI with individual toggles
5. **`src/utils/settingsMeta.ts`** — add new settings to bot-side "Content Restrictions" subgroup
6. **`dashboard/src/utils/settingsMeta.ts`** — add new settings to dashboard "Content Restrictions" subgroup
7. **`package.json`** — bump patch version
