// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Download a Telegram file by its file_id.
 *
 * Two-step process: call Bot API `getFile` to retrieve the file_path, then
 * GET <apiRoot>/file/bot<token>/<file_path>.
 *
 * Telegram limits Bot API downloads to 20 MB. Larger files will return a
 * "file is too big" error from getFile.
 *
 * Extracted into its own module so the perceptual-hash worker can mock the
 * download in tests without spinning up an HTTP server.
 *
 * Uses `fetch()` (Node 18+ global) rather than `https.get` so that an
 * `http://` apiRoot — e.g. a locally-hosted Bot API proxy — works without
 * throwing "Protocol not supported".
 */

import { getWorkerBotClient } from "./botClient";
import { config } from "../../utils/config";
import * as dynamicSettings from "../../utils/dynamicSettings";

export async function downloadTelegramFile(
  telegramFileId: string
): Promise<Buffer> {
  const api = getWorkerBotClient();
  const fileMeta = await api.getFile(telegramFileId);
  if (!fileMeta.file_path) {
    throw new Error(
      `Telegram getFile returned no file_path for file_id=${telegramFileId}`
    );
  }

  const apiRoot =
    dynamicSettings.getTelegramFilesRoot() || "https://api.telegram.org";
  const url = `${apiRoot}/file/bot${config.botToken}/${fileMeta.file_path}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Telegram file download failed: HTTP ${response.status} for file_id=${telegramFileId}`
    );
  }
  return Buffer.from(await response.arrayBuffer());
}
