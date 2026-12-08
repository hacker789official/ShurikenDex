import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  validateBattleAction,
  validateChallengeInput,
  validateChallengeResponse,
  validateListInput,
  validatePresenceSession,
  validateProfileVisibility,
  validateTeamInput,
} from "./logic.ts";

const USER_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ab";
const TEAM_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ac";
const BATTLE_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ad";

test("team publishing accepts valid opaque payload and trims bounded text", () => {
  assert.deepEqual(validateTeamInput({
    slot: 4,
    name: "  Squad  ",
    format: " standard ",
    visibility: "private",
    team_data: { members: [{ species: "fox" }] },
  }), {
    slot: 4,
    name: "Squad",
    format: "standard",
    visibility: "private",
    team_data: { members: [{ species: "fox" }] },
  });
});

test("team publishing rejects invalid ranges, non-object data, and oversized payloads", () => {
  const base = { slot: 1, name: "Team", format: "standard", visibility: "private", team_data: {} };
  assert.throws(() => validateTeamInput({ ...base, slot: 0 }), /slot/);
  assert.throws(() => validateTeamInput({ ...base, team_data: [] }), /object/);
  assert.throws(() => validateTeamInput({ ...base, team_data: { value: "x".repeat(25000) } }), /24 KB/);
});

test("challenge requests require valid player and own-team identifiers", () => {
  assert.deepEqual(validateChallengeInput({ opponent_id: USER_ID, team_id: TEAM_ID }), {
    opponent_id: USER_ID,
    team_id: TEAM_ID,
  });
  assert.throws(() => validateChallengeInput({ opponent_id: "not-a-uuid", team_id: TEAM_ID }), /UUID/);
});

test("accepting requires a team; declining does not", () => {
  assert.throws(() => validateChallengeResponse({ challenge_id: BATTLE_ID, decision: "accept" }), /team_id/);
  assert.deepEqual(validateChallengeResponse({ challenge_id: BATTLE_ID, decision: "decline" }), {
    challenge_id: BATTLE_ID,
    decision: "decline",
  });
});

test("battle input uses a distinct command field and strips forged outcome/reward fields", () => {
  assert.deepEqual(validateBattleAction({
    battle_id: BATTLE_ID,
    expected_revision: 4,
    action: "battle_action",
    command: "strike",
    winner_id: USER_ID,
    result: { winner_id: USER_ID },
    reward: 999999,
  }), {
    battle_id: BATTLE_ID,
    expected_revision: 4,
    command: "strike",
  });
  assert.throws(() => validateBattleAction({ battle_id: BATTLE_ID, expected_revision: 1, command: "win" }), /strike or brace/);
  assert.throws(() => validateBattleAction({ battle_id: BATTLE_ID, expected_revision: 0, command: "brace" }), /positive integer/);
});

test("directory and inbox listing inputs are bounded", () => {
  assert.deepEqual(validateListInput({ limit: 500, query: "x".repeat(50), status: "pending" }), {
    limit: 50,
    query: "x".repeat(32),
    status: "pending",
  });
  assert.throws(() => validateListInput({ status: "unknown" }), /status/);
});

test("migration leaves participant read policies and locks mutation RPCs to service_role", async () => {
  const sql = await readFile(new URL("../../migrations/20261207021301_shurikendex_server_multiplayer_api.sql", import.meta.url), "utf8");
  assert.match(sql, /drop policy if exists teams_insert_owner/i);
  assert.match(sql, /revoke insert, update, delete on public\.teams from public, anon, authenticated/i);
  assert.match(sql, /grant select on public\.battles, public\.battle_challenges to authenticated/i);
  assert.match(sql, /auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(sql, /set state = v_next_state, revision = revision \+ 1/i);
  assert.match(sql, /where battle_id = p_battle_id and revision = p_expected_revision/i);
  assert.match(sql, /grant execute on function public\.apply_battle_action\(uuid, uuid, bigint, text\) to service_role/i);
});

test("challenge snapshots are private, persisted on creation, and used safely on acceptance", async () => {
  const sql = await readFile(new URL("../../migrations/20261208103736_shurikendex_challenge_team_snapshots.sql", import.meta.url), "utf8");
  assert.match(sql, /create table public\.battle_challenge_snapshots/i);
  assert.match(sql, /alter table public\.battle_challenge_snapshots enable row level security/i);
  assert.match(sql, /revoke all on public\.battle_challenge_snapshots from public, anon, authenticated/i);
  assert.match(sql, /insert into public\.battle_challenge_snapshots[\s\S]*?p_challenger_team_snapshot/i);
  assert.match(sql, /select challenger_team_snapshot into v_challenger_team_snapshot[\s\S]*?from public\.battle_challenge_snapshots/i);
  assert.match(sql, /v_challenger_team_snapshot, p_opponent_team_snapshot/i);
  assert.match(sql, /ask the sender to send a new challenge/i);
  assert.doesNotMatch(sql, /v_challenge\.challenger_team_snapshot/i);
  assert.match(sql, /grant execute on function public\.create_battle_challenge\(uuid, uuid, jsonb\)\s+to service_role/i);
  assert.match(sql, /grant execute on function public\.respond_battle_challenge\(uuid, uuid, text, jsonb\)\s+to service_role/i);
});

test("profile visibility and presence inputs accept only bounded supported values", () => {
  const SESSION_ID = "3f4adf74-a4aa-4e50-aadc-8d0edbb171ae";
  assert.equal(validateProfileVisibility({ visibility: "public" }), "public");
  assert.equal(validateProfileVisibility({ visibility: "private" }), "private");
  assert.throws(() => validateProfileVisibility({ visibility: "friends" }), /visibility/);
  assert.deepEqual(validatePresenceSession({ session_id: SESSION_ID }), { session_id: SESSION_ID });
  assert.throws(() => validatePresenceSession({ session_id: "not-a-uuid" }), /UUID/);
  assert.throws(() => validatePresenceSession({}), /UUID/);
});

test("presence migration keeps session rows server-only and directory filters private profiles", async () => {
  const sql = await readFile(new URL("../../migrations/20261207131753_shurikendex_player_presence.sql", import.meta.url), "utf8");
  assert.match(sql, /alter table public\.player_presence enable row level security/i);
  assert.match(sql, /revoke all on public\.player_presence from public, anon, authenticated/i);
  assert.match(sql, /auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(sql, /p\.profile_visibility = 'public'/i);
  assert.match(sql, /bool_or\(pp\.online_until > statement_timestamp\(\)\)/i);
  assert.match(sql, /max\(pp\.last_seen_at\) filter/i);
  assert.match(sql, /pp\.last_seen_at >= statement_timestamp\(\) - interval '30 days'/i);
});
