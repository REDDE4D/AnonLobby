// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { warnCommandHandler } from "./warnCommand";
import { kickCommandHandler } from "./kickCommand";
import { banCommandHandler } from "./banCommand";
import { muteCommandHandler } from "./muteCommand";

/**
 * Combined user moderation handler that includes all user moderation commands:
 * /warn, /kick, /ban, /unban, /mute, /unmute
 */
export const userModerationHandler = new Composer<BotContext>();

userModerationHandler.use(warnCommandHandler);
userModerationHandler.use(kickCommandHandler);
userModerationHandler.use(banCommandHandler);
userModerationHandler.use(muteCommandHandler);
