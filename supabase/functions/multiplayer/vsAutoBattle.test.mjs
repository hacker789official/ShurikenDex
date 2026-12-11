import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("../../migrations/20261210082025_shurikendex_vs_auto_battles.sql", import.meta.url);
const routerUrl = new URL("./index.ts", import.meta.url);

test("VS migration keeps hidden state private and exposes only service-role state transitions", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /add column if not exists hidden_state jsonb not null/i);
  assert.match(sql, /add column if not exists last_advanced_at timestamptz/i);
  assert.match(sql, /revoke select on public\.battles from public, anon, authenticated/i);
  assert.match(sql, /respond_battle_challenge_vs[\s\S]*?auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(sql, /from public\.battle_challenge_snapshots[\s\S]*?where challenge_id = p_challenge_id/i);
  assert.doesNotMatch(sql, /to_jsonb\(v_battle\)/i);
  assert.match(sql, /'battle', jsonb_build_object\([\s\S]*?'id', v_battle\.id/i);
  assert.match(sql, /advance_vs_battle[\s\S]*?auth\.role\(\) is distinct from 'service_role'/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /v_state\.revision <> p_expected_revision/i);
  assert.match(sql, /shurikendex-vs-fixed-v1/i);
  assert.match(sql, /revoke all on function public\.advance_vs_battle\([\s\S]*?from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.advance_vs_battle\([\s\S]*?to service_role/i);
});

test("Edge Function advances from server-owned hidden state and has no manual Strike/Brace route", async () => {
  const router = await readFile(routerUrl, "utf8");
  assert.match(router, /deserializeHiddenState\(JSON\.stringify\(persisted\.hidden_state\), teams\)/);
  assert.match(router, /Date\.now\(\) - lastAdvancedMs/);
  assert.match(router, /advance_vs_battle/);
  assert.match(router, /createBattleState\(teams, randomBattleSeed\(\)\)/);
  assert.match(router, /from\("battle_challenge_snapshots"\)/);
  assert.match(router, /function isLegacyMinimalBattle\(/);
  assert.match(router, /legacy: true/);
  assert.match(router, /older team format/);
  assert.match(router, /battle: Object\.keys\(battle\)\.length \? \{ id: battle\.id, status: battle\.status \} : null/);
  assert.doesNotMatch(router, /select\("challenger_id, opponent_id, challenger_team_snapshot, status"\)/);
  assert.doesNotMatch(router, /action === "battle_action"/);
  assert.doesNotMatch(router, /apply_battle_action/);
  assert.match(router, /status: battle\.status === "in_progress" \? "legacy" : battle\.status/);
  assert.match(router, /rule_set: "minimal-v1"/);
});
