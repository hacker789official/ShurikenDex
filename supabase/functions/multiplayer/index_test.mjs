import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  validateBattleAction,
  validateChallengeInput,
  validateChallengeResponse,
  validateListInput,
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
