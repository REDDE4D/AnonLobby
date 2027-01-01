// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

const { createServer } = require("node:http");

const bot = { id: 511111112, first_name: "Smoke Test", username: "relay_test_bot", is_bot: true };
const updates = [];
const deliveries = [];
let lastUpdate = 0;
let outgoing = 100;

function chat(id) {
  return { id: Number(id), first_name: "Smoke Test", type: "private" };
}

function addUpdate({ userId, text, photo, caption, album, replyTo, callbackData, menuMessage }) {
  const updateId = ++lastUpdate;
  if (callbackData) {
    updates.push({
      update_id: updateId,
      callback_query: {
        id: String(updateId), from: { id: userId, first_name: "Relay Tester", is_bot: false },
        chat_instance: String(userId), message: menuMessage, data: callbackData,
      },
    });
    return updateId;
  }
  const message = {
    message_id: updateId,
    date: Math.floor(Date.now() / 1000),
    from: { id: userId, first_name: "Relay Tester", is_bot: false },
    chat: chat(userId),
  };
  if (text) {
    message.text = text;
    if (text.startsWith("/")) message.entities = [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }];
  }
  if (photo) {
    message.photo = [{ file_id: photo, file_unique_id: photo, width: 100, height: 100, file_size: 1000 }];
    message.caption = caption;
  }
  if (album) message.media_group_id = album;
  if (replyTo) message.reply_to_message = replyTo;
  updates.push({ update_id: updateId, message });
  return updateId;
}

createServer(async (req, res) => {
  let payload = "";
  for await (const chunk of req) payload += chunk;
  const data = payload ? JSON.parse(payload) : {};
  const method = req.url.split("/").pop();
  let result = true;

  if (method === "enqueue") result = addUpdate(data);
  if (method === "deliveries") result = deliveries;
  if (method === "getMe") result = bot;
  if (method === "getUpdates") {
    while (updates.length && updates[0].update_id < (data.offset ?? 0)) updates.shift();
    await new Promise((resolve) => setTimeout(resolve, 120));
    result = updates.slice(0, data.limit ?? 100);
  }

  if (["sendMessage", "sendPhoto", "sendMediaGroup"].includes(method)) {
    const makeMessage = (item) => ({
      message_id: ++outgoing,
      date: Math.floor(Date.now() / 1000),
      chat: chat(data.chat_id),
      from: bot,
      ...(item.text ? { text: item.text } : {}),
      ...(item.caption ? { caption: item.caption } : {}),
      ...(item.media ? { photo: [{ file_id: item.media, file_unique_id: item.media, width: 100, height: 100 }] } : {}),
    });
    result = method === "sendMediaGroup"
      ? data.media.map((item) => makeMessage(item))
      : makeMessage(method === "sendPhoto" ? { ...data, media: data.photo } : data);
  }

  if (/^(send|edit|delete|answerCallbackQuery)/.test(method)) deliveries.push({ method, payload: data, result });
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: true, result }));
}).listen(8081, "0.0.0.0");
