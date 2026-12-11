import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  handleSocialAction,
  validateMessageText,
  validateSocialAction,
} from "../supabase/functions/multiplayer/social.ts";

const ACTOR_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ab";
const PLAYER_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ac";
const REQUEST_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ad";
const MESSAGE_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ae";

function mockAdmin(data, error = null) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args });
      return { data, error };
    },
  };
}

test("social validators normalize bounded queries and page sizes, and ignore forged fields", () => {
  assert.deepEqual(validateSocialAction("search_players", {
    query: "  pi ", limit: 500, actor_id: PLAYER_ID, is_admin: true,
  }), { action: "search_players", query: "pi", limit: 50 });
  assert.deepEqual(validateSocialAction("list_friends", { limit: -2 }), {
    action: "list_friends", limit: 1,
  });
  assert.throws(() => validateSocialAction("search_players", { query: "x" }), /2 to 32/);
  assert.throws(() => validateSocialAction("list_messages", { player_id: "bad" }), /UUID/);
  assert.throws(() => validateSocialAction("respond_friend_request", {
    request_id: REQUEST_ID, decision: "pass", recipient_id: PLAYER_ID,
  }), /decision/);
});

test("message text is trimmed, counts Unicode characters, and rejects controls and oversize data", () => {
  assert.equal(validateMessageText("  hello 🌸  "), "hello 🌸");
  assert.equal(validateMessageText("🌸".repeat(1000)).length, 2000);
  assert.throws(() => validateMessageText("  \t  "), /1 to 1000/);
  assert.throws(() => validateMessageText("hello\nthere"), /control characters/);
  assert.throws(() => validateMessageText("🌸".repeat(1001)), /1 to 1000/);
});

test("cursor shapes are validated and page sizes never exceed the server cap", () => {
  assert.deepEqual(validateSocialAction("list_messages", {
    player_id: PLAYER_ID, limit: 80,
    cursor: { created_at: "2026-12-08T10:00:00.000Z", message_id: MESSAGE_ID },
  }), {
    action: "list_messages", player_id: PLAYER_ID, limit: 50,
    cursor: { created_at: "2026-12-08T10:00:00.000Z", message_id: MESSAGE_ID },
  });
  assert.throws(() => validateSocialAction("list_friends", {
    cursor: { created_at: "yesterday", player_id: PLAYER_ID },
  }), /ISO timestamp/);
});

test("friend request handler sends server-derived actor ID and returns whitelisted fields only", async () => {
  const admin = mockAdmin({
    request_id: REQUEST_ID, requester_id: ACTOR_ID, recipient_id: PLAYER_ID,
    status: "pending", created_at: "2026-12-08T10:00:00.000Z", private_notes: "drop me",
  });
  const result = await handleSocialAction(admin, ACTOR_ID, "send_friend_request", {
    player_id: PLAYER_ID, actor_id: PLAYER_ID, request_id: MESSAGE_ID,
  });
  assert.deepEqual(admin.calls, [{
    name: "social_create_friend_request",
    args: { p_actor_id: ACTOR_ID, p_target_id: PLAYER_ID },
  }]);
  assert.deepEqual(result, {
    ok: true,
    request: {
      request_id: REQUEST_ID, requester_id: ACTOR_ID, recipient_id: PLAYER_ID,
      status: "pending", created_at: "2026-12-08T10:00:00.000Z",
    },
  });
});

test("message listing constructs descending tuple cursor RPC args and sanitizes rows", async () => {
  const admin = mockAdmin({
    messages: [{
      message_id: MESSAGE_ID, sender_id: ACTOR_ID, recipient_id: PLAYER_ID,
      text: "plain text", created_at: "2026-12-08T10:00:00.000Z", html: "<img>",
    }],
    has_more: true,
    next_cursor: { created_at: "2026-12-08T10:00:00.000Z", message_id: MESSAGE_ID, extra: "omit" },
  });
  const result = await handleSocialAction(admin, ACTOR_ID, "list_messages", {
    player_id: PLAYER_ID, limit: 25,
    cursor: { created_at: "2026-12-08T11:00:00.000Z", message_id: REQUEST_ID },
  });
  assert.deepEqual(admin.calls[0], {
    name: "social_list_direct_messages",
    args: {
      p_actor_id: ACTOR_ID, p_other_player_id: PLAYER_ID, p_limit: 25,
      p_before_created_at: "2026-12-08T11:00:00.000Z", p_before_message_id: REQUEST_ID,
    },
  });
  assert.deepEqual(result, {
    ok: true,
    messages: [{
      message_id: MESSAGE_ID, sender_id: ACTOR_ID, recipient_id: PLAYER_ID,
      text: "plain text", created_at: "2026-12-08T10:00:00.000Z",
    }],
    has_more: true,
    next_cursor: { created_at: "2026-12-08T10:00:00.000Z", message_id: MESSAGE_ID },
  });
});

test("RPC errors are generalized and invalid actor IDs cannot reach the service client", async () => {
  const admin = mockAdmin(null, { code: "42501", message: "sensitive db detail" });
  const forbidden = await handleSocialAction(admin, ACTOR_ID, "send_message", {
    recipient_id: PLAYER_ID, text: "hello",
  });
  assert.deepEqual(forbidden, { ok: false, error: "This social action is not permitted." });
  const invalidActor = await handleSocialAction(admin, "not-a-uuid", "list_friends", {});
  assert.deepEqual(invalidActor, { ok: false, error: "actorId must be a valid UUID." });
  assert.equal(admin.calls.length, 1);
});

test("social migration hides tables and grants RPC execution only to service_role", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20261210081950_shurikendex_social.sql", import.meta.url), "utf8");
  for (const table of ["friend_requests", "friendships", "direct_messages"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
  }
  assert.match(sql, /revoke all on public\.friend_requests, public\.friendships, public\.direct_messages\s+from public, anon, authenticated/i);
  assert.match(sql, /grant select, insert, update, delete on public\.friend_requests, public\.friendships, public\.direct_messages\s+to service_role/i);
  assert.equal((sql.match(/auth\.role\(\) is distinct from 'service_role'/gi) ?? []).length, 8);
  assert.match(sql, /char_length\(btrim\(p_message_text\)\) not between 1 and 1000/i);
  assert.match(sql, /create unique index friend_requests_one_pending_pair_uidx/i);
  assert.match(sql, /insert into public\.friendships[\s\S]*?on conflict \(player_low_id, player_high_id\) do nothing/i);
  assert.match(sql, /messages require an accepted friendship/i);
  assert.match(sql, /limit p_limit \+ 1/i);
  assert.match(sql, /revoke all on function public\.social_list_direct_messages\(uuid, uuid, integer, timestamptz, uuid\) from public, anon, authenticated/i);
});
