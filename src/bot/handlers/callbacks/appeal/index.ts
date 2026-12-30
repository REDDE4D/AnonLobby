// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import type { BotContext } from "../../../middleware/auth";
import { appealApproveCallbacks } from "./approveCallback";
import { appealRejectCallbacks } from "./rejectCallback";

export const appealCallbacks = new Composer<BotContext>();
appealCallbacks.use(appealApproveCallbacks);
appealCallbacks.use(appealRejectCallbacks);
