#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d)
project="anonlobby-relay-smoke-$(basename "$scratch" | tr '[:upper:]' '[:lower:]' | tr -cd '[:alnum:]')"
umask 077

{
  printf 'BOT_TOKEN=511111112:local-smoke-fixture\nADMIN_TELEGRAM_ID=511111111\nDASHBOARD_ENABLED=false\n'
  printf 'POSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 16)"
} > "$scratch/fixture.env"

node - "$root/tests/relay/telegram-smoke-fixture.cjs" "$project" > "$scratch/override.json" <<'JS'
const {readFileSync} = require("node:fs");
const fixture = readFileSync(process.argv[2], "utf8");
const image = process.argv[3] + ":test";
const environment = { TELEGRAM_API_ROOT: "http://telegram-test:8081" };
const migrate = `
const { execFileSync } = require("node:child_process");
const { Client } = require("pg");
execFileSync(process.execPath, ["scripts/migrate.js"], { stdio: "inherit" });
(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("UPDATE bot_settings SET value = $$1::jsonb WHERE key = $$2", [
      "false", "perceptual_dedupe_enabled",
    ]);
  } finally {
    await client.end();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
`;
console.log(JSON.stringify({ services: {
  bot: { image, environment },
  worker: { image, environment },
  migrate: { image, command: ["node", "-e", migrate] },
  "telegram-test": { image: "node:24-bookworm-slim", command: ["node", "-e", fixture] },
}}));
JS

dc() {
  docker compose --env-file "$scratch/fixture.env" -p "$project" \
    -f "$root/infrastructure/docker-compose.yml" -f "$scratch/override.json" "$@"
}
cleanup() {
  dc down --volumes > "$scratch/cleanup.log" 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT

if dc config --services | grep -Eq '^(dashboard|mongo|caddy)$'; then
  echo "The bot-only test unexpectedly includes dashboard services." >&2
  exit 1
fi

if ! dc up -d --build --wait --wait-timeout 180 > "$scratch/startup.log" 2>&1; then
  tail -40 "$scratch/startup.log" >&2
  exit 1
fi

dc exec -T pgbouncer sh -ec 'PGPASSWORD="$DB_PASSWORD" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1' <<'SQL'
INSERT INTO users (telegram_id,alias,is_approved,is_whitelisted,joined_at,role,role_id)
VALUES
 (511111111,'RelaySender',true,true,NOW(),'admin',(SELECT id FROM roles ORDER BY hierarchy_level DESC LIMIT 1)),
 (511111113,'RelayRecipient',true,true,NOW(),'user',(SELECT id FROM roles ORDER BY hierarchy_level LIMIT 1));
SQL

if ! dc exec -T telegram-test node - <<'JS'
const assert = require("node:assert/strict");
const { setTimeout: sleep } = require("node:timers/promises");
const sender = 511111111;
const recipient = 511111113;
const root = "http://127.0.0.1:8081";

async function inject(update) {
  const response = await fetch(root + "/enqueue", { method:"POST", body:JSON.stringify(update) });
  assert.equal((await response.json()).ok, true);
}

async function observe(label, predicate) {
  for (let attempt = 0; attempt < 75; attempt++) {
    const { result } = await fetch(root + "/deliveries").then((response) => response.json());
    const match = predicate(result);
    if (match) return match;
    await sleep(400);
  }
  throw Error("Did not observe " + label);
}

function sentTo(records, chatId, method, marker) {
  return records.find(({ method: loggedMethod, payload }) =>
    loggedMethod === method && Number(payload.chat_id) === chatId &&
    [payload.text, payload.caption, ...(payload.media ?? []).map(item => item.caption)]
      .some(text => text?.includes(marker)));
}

function deleted(records, id) {
  return records.some(({ method, payload }) => Number(payload.chat_id) === sender &&
    (method === "deleteMessage" && payload.message_id === id ||
     method === "deleteMessages" && payload.message_ids.includes(id)));
}

async function openAdmin(command, afterId = 0) {
  await inject({userId:sender, text:command});
  return observe(command + " menu", records => sentTo(records.filter(record =>
    record.result?.message_id > afterId), sender, "sendMessage", "Admin tools"));
}

async function tapMenu(menuMessage, callbackData, title) {
  const {result: before} = await fetch(root + "/deliveries").then(response => response.json());
  await inject({userId:menuMessage.chat.id, callbackData, menuMessage});
  return observe(title, records => records.slice(before.length).find(({method,payload}) =>
    method === "editMessageText" && payload.message_id === menuMessage.message_id &&
    Number(payload.chat_id) === menuMessage.chat.id && payload.text.includes(title)));
}

(async () => {
  const firstMenu = await openAdmin("/admin");
  const shortcutMenu = await openAdmin("/settings", firstMenu.result.message_id);
  const buttons = payload => payload.reply_markup.inline_keyboard.flat();
  assert.deepEqual(buttons(firstMenu.payload), buttons(shortcutMenu.payload));
  assert.deepEqual(buttons(firstMenu.payload).map(button => button.text), [
    "Review", "Members", "Joining", "Chat & media", "Lobby", "System", "Close",
  ]);
  const menuMessage = firstMenu.result;
  const join = await tapMenu(menuMessage, "admin_menu:joining", "<b>Joining</b>");
  assert.ok(buttons(join.payload).some(button => button.text === "How members qualify"));
  const approval = await tapMenu(menuMessage, "edit_setting:approval_mode:j", "How members qualify");
  assert.equal(buttons(approval.payload).find(button => button.text === "Back")?.callback_data, "admin_menu:joining");
  const registration = await tapMenu(menuMessage, "settings_sub:approval:registration:j", "Registration");
  assert.equal(buttons(registration.payload).find(button => button.text === "Back")?.callback_data, "admin_menu:joining");
  const flags = await tapMenu(menuMessage, "admin_action:flags", "No Active Flags");
  assert.equal(buttons(flags.payload).find(button => button.text.includes("Back"))?.callback_data, "admin_menu:review");
  await inject({userId:sender, text:"/cmds"});
  const guide = await observe("command guide", records => sentTo(records, sender, "sendMessage", "commands</b>"));
  assert.ok(buttons(guide.payload).some(button => button.callback_data === "help:admin"));
  await inject({userId:recipient, text:"/cmds"});
  const memberGuide = await observe("member command guide", records => sentTo(records, recipient, "sendMessage", "commands</b>"));
  assert.ok(!buttons(memberGuide.payload).some(button => button.callback_data === "help:admin"));
  const basics = await tapMenu(memberGuide.result, "help:basic", "Basic Commands");
  const helpBack = buttons(basics.payload).find(button => button.text === "Back");
  assert.equal(helpBack?.callback_data, "help:main");
  await tapMenu(memberGuide.result, helpBack.callback_data, "commands</b>");

  await inject({userId:sender, text:"/voucher"});
  const voucher = await observe("voucher menu", records => sentTo(records, sender, "sendMessage", "<b>Vouchers</b>"));
  const voucherMenu = voucher.result;
  await tapMenu(voucherMenu, "voucher_menu:generate", "Step 1/3");
  await tapMenu(voucherMenu, "voucher_gen:count:5", "Step 2/3");
  const notes = await tapMenu(voucherMenu, "voucher_gen:expiry:7", "Step 3/3");
  const voucherBack = buttons(notes.payload).find(button => button.text === "Back");
  const expiry = await tapMenu(voucherMenu, voucherBack?.callback_data, "Step 2/3");
  assert.match(expiry.payload.text, /Quantity:<\/b> 5/);
  const voucherCancel = buttons(expiry.payload).find(button => button.text === "Cancel");
  await tapMenu(voucherMenu, voucherCancel?.callback_data, "<b>Vouchers</b>");

  await tapMenu(menuMessage, "admin_action:createpoll", "Poll Builder");
  await inject({userId:sender, menuMessage, callbackData:"poll:set_question"});
  const question = await observe("poll question prompt", records =>
    sentTo(records, sender, "sendMessage", "Enter Poll Question"));
  const pollCancel = buttons(question.payload).find(button => button.text === "Cancel");
  assert.equal(pollCancel?.callback_data, "poll:back_to_menu");
  await tapMenu(question.result, pollCancel.callback_data, "Poll Builder");
  await inject({userId:sender, menuMessage:question.result, callbackData:"poll:cancel"});
  await observe("discarded test poll", records => sentTo(records, sender, "sendMessage", "Poll creation cancelled."));

  await tapMenu(menuMessage, "admin_action:back", "Admin tools");
  await inject({userId:recipient, text:"/settings"});
  await observe("admin shortcut permission check", records =>
    sentTo(records, recipient, "sendMessage", "only available to lobby admins"));
  await inject({userId:recipient, menuMessage: { ...menuMessage, chat: { ...menuMessage.chat, id: recipient } },
    callbackData:"admin_menu:system"});
  await observe("admin callback permission check", records =>
    records.find(({method,payload}) => method === "answerCallbackQuery" && payload.text === "Admins only."));
  await tapMenu(menuMessage, "admin_menu:system", "<b>System</b>");
  await inject({userId:sender, menuMessage, callbackData:"admin_menu:health"});
  const menuHealth = await observe("health from the admin menu", records => sentTo(records, sender, "sendMessage", "Bot health"));

  await inject({userId:sender, text:"/health"});
  const health = await observe("private bot-only health report", records => sentTo(records.filter(record => record.result?.message_id > menuHealth.result.message_id), sender, "sendMessage", "Bot health"));
  assert.match(health.payload.text, /Telegram polling: last successful poll/);
  assert.equal(health.payload.text.match(/Workers: [1-9]/g)?.length, 2);
  await inject({userId:recipient, text:"/health"});
  await observe("health permission check", records => sentTo(records, recipient, "sendMessage", "as a lobby admin"));

  await inject({userId:sender, text:"smoke text delivery"});
  const delivery = await observe("text relay", records => sentTo(records, recipient, "sendMessage", "smoke text delivery"));
  const original = await observe("sender copy", records => sentTo(records, sender, "sendMessage", "smoke text delivery"));
  await inject({userId:recipient, text:"smoke reply delivery", replyTo:delivery.result});
  const reply = await observe("mapped reply", records => sentTo(records, sender, "sendMessage", "smoke reply delivery"));
  assert.equal(reply.payload.reply_parameters?.message_id, original.result.message_id);

  const recordCount = async () => (await fetch(root + "/deliveries").then(response => response.json())).result.length;
  const singleStart = await recordCount();
  await inject({userId:sender, photo:"single-photo", caption:"smoke single photo"});
  await observe("single media relay and cleanup", records => {
    const progress = sentTo(records.slice(singleStart), sender, "sendMessage", "Uploading media");
    return progress && deleted(records, progress.result.message_id) &&
      sentTo(records, recipient, "sendPhoto", "smoke single photo");
  });

  const albumStart = await recordCount();
  await inject({userId:sender, photo:"album-photo-1", caption:"smoke album", album:"smoke-album"});
  await inject({userId:sender, photo:"album-photo-2", album:"smoke-album"});
  const album = await observe("album relay and progress cleanup", records => {
    const progress = sentTo(records.slice(albumStart), sender, "sendMessage", "Uploading media");
    return progress && deleted(records, progress.result.message_id) &&
      sentTo(records, recipient, "sendMediaGroup", "smoke album");
  });
  assert.equal(album.payload.media.length, 2);
  const {result: records} = await fetch(root + "/deliveries").then(response => response.json());
  const albumDeliveries = records.filter(({method,payload}) => method === "sendMediaGroup" &&
    Number(payload.chat_id) === recipient && payload.media.some(item => item.caption?.includes("smoke album")));
  assert.equal(albumDeliveries.length, 1);
  console.log("Verified unified admin navigation, private health, text, reply, media, album, and progress cleanup.");
})().catch(error => { console.error(error.message); process.exitCode = 1; });
JS
then
  dc logs --tail 35 bot worker >&2
  exit 1
fi
