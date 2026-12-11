import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  validateBattleAdvance,
  validateChallengeInput,
  validateChallengeResponse,
  validateListInput,
  validatePresenceSession,
  validateProfileVisibility,
  validateTeamInput,
  type BattleAdvanceInput,
  type ChallengeInput,
  type ChallengeResponseInput,
  type TeamInput,
} from "./logic.ts";
import { handleSocialAction } from "./social.ts";
import { buildCombatTeamSnapshot } from "./combatSnapshots.ts";
import {
  MAX_ADVANCE_MS,
  VS_RULESET,
  advanceBattle,
  createBattleState,
  createPublicSnapshot,
  deserializeHiddenState,
  serializeHiddenState,
  type BattleEvent,
  type CombatTeamSnapshot,
  type CombatTeamsSnapshot,
} from "./vsCombat.ts";

type JsonObject = Record<string, unknown>;

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
  "content-type": "application/json; charset=utf-8",
};

function response(status: number, body: JsonObject): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function asObject(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : {};
}

function fail(status: number, message: string): Response {
  return response(status, { error: message });
}

function databaseError(error: { code?: string; message?: string }): Response {
  const code = error.code ?? "";
  if (code === "23505") return fail(409, "A conflicting record already exists.");
  if (code === "40001" || code === "55000") return fail(409, error.message ?? "The requested state transition is no longer valid.");
  if (code === "42501") return fail(403, "This action is not permitted for this player.");
  if (code === "P0002") return fail(404, "The requested record was not found.");
  if (code === "22023") return fail(400, error.message ?? "Invalid input.");
  console.error("multiplayer database error", code, error.message);
  return fail(500, "The multiplayer request could not be completed.");
}

function teamSnapshot(team: JsonObject): JsonObject {
  const combatTeam = buildCombatTeamSnapshot(String(team.id ?? ""), team.team_data);
  return {
    team_id: team.id,
    slot: team.slot,
    name: team.name,
    format: team.format,
    team_data: { schemaVersion: 2, game: "ShurikenDex" },
    combat_team: combatTeam,
  };
}

async function ownedTeam(
  admin: SupabaseClient,
  playerId: string,
  teamId: string,
): Promise<{ data: JsonObject | null; error: Response | null }> {
  const { data, error } = await admin.from("teams")
    .select("id, player_id, slot, name, format, visibility, team_data, revision")
    .eq("id", teamId)
    .eq("player_id", playerId)
    .maybeSingle();
  if (error) return { data: null, error: databaseError(error) };
  if (!data) return { data: null, error: fail(404, "Team not found for this player.") };
  return { data: data as JsonObject, error: null };
}

async function publishTeam(admin: SupabaseClient, playerId: string, input: TeamInput): Promise<Response> {
  const { data: existing, error: lookupError } = await admin.from("teams")
    .select("id, revision")
    .eq("player_id", playerId)
    .eq("slot", input.slot)
    .maybeSingle();
  if (lookupError) return databaseError(lookupError);

  const teamValues = {
    name: input.name,
    format: input.format,
    visibility: input.visibility,
    team_data: input.team_data,
  };
  if (existing) {
    if (input.expected_revision === undefined || input.expected_revision !== existing.revision) {
      return fail(409, "Team changed; supply its current expected_revision before updating.");
    }
    const { data, error } = await admin.from("teams")
      .update(teamValues)
      .eq("id", existing.id)
      .eq("player_id", playerId)
      .eq("revision", input.expected_revision)
      .select("id, player_id, slot, name, format, visibility, team_data, revision, updated_at")
      .maybeSingle();
    if (error) return databaseError(error);
    if (!data) return fail(409, "Team changed concurrently; reload and retry.");
    return response(200, { team: data });
  }
  if (input.expected_revision !== undefined) {
    return fail(409, "Team does not exist at the supplied expected_revision.");
  }
  const { data, error } = await admin.from("teams")
    .insert({ player_id: playerId, slot: input.slot, ...teamValues })
    .select("id, player_id, slot, name, format, visibility, team_data, revision, updated_at")
    .single();
  if (error) return databaseError(error);
  return response(201, { team: data });
}

function teamLabel(value: unknown): JsonObject {
  const snapshot = asObject(value);
  return {
    name: typeof snapshot.name === "string" ? snapshot.name.slice(0, 40) : "Team",
    slot: typeof snapshot.slot === "number" && Number.isInteger(snapshot.slot) ? snapshot.slot : null,
  };
}

function combatTeamsForBattle(battle: JsonObject): CombatTeamsSnapshot {
  const left = asObject(asObject(battle.challenger_team_snapshot).combat_team);
  const right = asObject(asObject(battle.opponent_team_snapshot).combat_team);
  if (!Object.keys(left).length || !Object.keys(right).length) {
    throw new Error("Battle is missing its validated combat snapshots.");
  }
  return { left: left as unknown as CombatTeamSnapshot, right: right as unknown as CombatTeamSnapshot };
}

type BattleStateRow = {
  state: unknown;
  hidden_state: unknown;
  revision: number;
  last_advanced_at: string;
};

function isLegacyMinimalBattle(battle: JsonObject, state: BattleStateRow): boolean {
  const ruleSet = asObject(battle.result).rule_set;
  const publicState = asObject(state.state);
  return ruleSet === "minimal-v1"
    || typeof publicState.challenger_hp === "number"
    || typeof publicState.opponent_hp === "number";
}

async function advanceBattleForListing(
  admin: SupabaseClient,
  playerId: string,
  battle: JsonObject,
  originalState: BattleStateRow,
): Promise<{ battle: JsonObject | null; error: Response | null }> {
  let persisted = originalState;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const hiddenState = asObject(persisted.hidden_state);
      if (hiddenState.ruleset !== VS_RULESET) {
        if (!isLegacyMinimalBattle(battle, persisted)) throw new Error("Unsupported persisted battle ruleset.");
        return {
          battle: {
            id: battle.id,
            challenger_id: battle.challenger_id,
            opponent_id: battle.opponent_id,
            status: battle.status === "in_progress" ? "legacy" : battle.status,
            turn_number: Number(battle.turn_number) || 0,
            winner_id: battle.winner_id,
            result: battle.result,
            created_at: battle.created_at,
            started_at: battle.started_at,
            completed_at: battle.completed_at,
            challenger_team: teamLabel(battle.challenger_team_snapshot),
            opponent_team: teamLabel(battle.opponent_team_snapshot),
            state: null,
            events: [],
            revision: persisted.revision,
            rule_set: "minimal-v1",
            legacy: true,
          },
          error: null,
        };
      }
      const teams = combatTeamsForBattle(battle);
      const hidden = deserializeHiddenState(JSON.stringify(persisted.hidden_state), teams);
      const lastAdvancedMs = Date.parse(persisted.last_advanced_at);
      if (!Number.isFinite(lastAdvancedMs)) throw new Error("Invalid persisted advance time.");
      const elapsedMs = Math.min(MAX_ADVANCE_MS, Math.max(0, Math.floor(Date.now() - lastAdvancedMs)));
      const advanced = advanceBattle(hidden, teams, elapsedMs);
      let revision = persisted.revision;
      let turnNumber = Number(battle.turn_number) || 0;
      let status = hidden.status === "complete" ? "completed" : "in_progress";
      let winnerId = typeof battle.winner_id === "string" ? battle.winner_id : null;

      if (elapsedMs > 0 && hidden.status === "active") {
        winnerId = advanced.hiddenState.winner === "left"
          ? String(battle.challenger_id)
          : advanced.hiddenState.winner === "right" ? String(battle.opponent_id) : null;
        const actionCount = advanced.events.filter((event: BattleEvent) => event.type === "move").length;
        const { data, error } = await admin.rpc("advance_vs_battle", {
          p_battle_id: battle.id,
          p_actor_id: playerId,
          p_expected_revision: persisted.revision,
          p_elapsed_ms: elapsedMs,
          p_public_state: advanced.publicSnapshot,
          p_hidden_state: JSON.parse(serializeHiddenState(advanced.hiddenState, teams)),
          p_action_count: actionCount,
          p_winner_id: winnerId,
        });
        if (error?.code === "40001" && attempt === 0) {
          const { data: current, error: reloadError } = await admin.from("battle_states")
            .select("state, hidden_state, revision, last_advanced_at")
            .eq("battle_id", battle.id)
            .maybeSingle();
          if (reloadError) return { battle: null, error: databaseError(reloadError) };
          if (!current) return { battle: null, error: fail(404, "Battle state not found.") };
          persisted = current as BattleStateRow;
          continue;
        }
        if (error) return { battle: null, error: databaseError(error) };
        revision = Number(asObject(data).revision) || persisted.revision + 1;
        turnNumber = Number(asObject(data).turn_number) || turnNumber;
        status = asObject(data).status === "completed" ? "completed" : "in_progress";
      }

      return {
        battle: {
          id: battle.id,
          challenger_id: battle.challenger_id,
          opponent_id: battle.opponent_id,
          status,
          turn_number: turnNumber,
          winner_id: winnerId,
          result: battle.result,
          created_at: battle.created_at,
          started_at: battle.started_at,
          completed_at: battle.completed_at,
          challenger_team: teamLabel(battle.challenger_team_snapshot),
          opponent_team: teamLabel(battle.opponent_team_snapshot),
          state: advanced.publicSnapshot,
          events: advanced.events.slice(0, 100),
          revision,
          rule_set: VS_RULESET,
        },
        error: null,
      };
    } catch (error) {
      console.error("invalid persisted VS battle state", error);
      return { battle: null, error: fail(500, "The stored battle state could not be advanced safely.") };
    }
  }
  return { battle: null, error: fail(409, "Battle state changed; refresh and retry.") };
}

async function listBattles(admin: SupabaseClient, playerId: string, limit: number): Promise<Response> {
  const { data: rows, error } = await admin.from("battles")
    .select("id, challenger_id, opponent_id, status, turn_number, winner_id, result, created_at, started_at, completed_at, challenger_team_snapshot, opponent_team_snapshot")
    .or(`challenger_id.eq.${playerId},opponent_id.eq.${playerId}`)
    .order("created_at", { ascending: false })
    .limit(Math.min(limit, 20));
  if (error) return databaseError(error);
  const battles = rows ?? [];
  const ids = battles.map((battle) => battle.id);
  const stateByBattle = new Map<string, BattleStateRow>();
  if (ids.length) {
    const { data: states, error: stateError } = await admin.from("battle_states")
      .select("battle_id, state, hidden_state, revision, last_advanced_at")
      .in("battle_id", ids);
    if (stateError) return databaseError(stateError);
    for (const row of states ?? []) stateByBattle.set(row.battle_id, row as BattleStateRow);
  }
  const result: JsonObject[] = [];
  for (const battle of battles) {
    const state = stateByBattle.get(battle.id);
    if (!state) return fail(500, "A battle is missing its server state.");
    const advanced = await advanceBattleForListing(admin, playerId, battle as JsonObject, state);
    if (advanced.error) return advanced.error;
    if (advanced.battle) result.push(advanced.battle);
  }
  return response(200, { battles: result });
}

function randomBattleSeed(): number {
  const words = new Uint32Array(1);
  crypto.getRandomValues(words);
  return words[0];
}

async function advanceOneBattle(admin: SupabaseClient, playerId: string, input: BattleAdvanceInput): Promise<Response> {
  const { data: battle, error: battleError } = await admin.from("battles")
    .select("id, challenger_id, opponent_id, status, turn_number, winner_id, result, created_at, started_at, completed_at, challenger_team_snapshot, opponent_team_snapshot")
    .eq("id", input.battle_id)
    .or(`challenger_id.eq.${playerId},opponent_id.eq.${playerId}`)
    .maybeSingle();
  if (battleError) return databaseError(battleError);
  if (!battle) return fail(404, "Battle not found for this player.");
  const { data: state, error: stateError } = await admin.from("battle_states")
    .select("state, hidden_state, revision, last_advanced_at")
    .eq("battle_id", input.battle_id)
    .maybeSingle();
  if (stateError) return databaseError(stateError);
  if (!state) return fail(404, "Battle state not found.");
  if (input.expected_revision !== undefined && input.expected_revision !== state.revision) {
    return fail(409, "Battle state changed; refresh and retry.");
  }
  const advanced = await advanceBattleForListing(admin, playerId, battle as JsonObject, state as BattleStateRow);
  return advanced.error ?? response(200, { battle: advanced.battle });
}

async function handleAction(
  admin: SupabaseClient,
  playerId: string,
  action: string,
  payload: JsonObject,
): Promise<Response> {
  const socialActions = new Set([
    "search_players", "list_friends", "list_friend_requests", "send_friend_request",
    "respond_friend_request", "remove_friend", "send_message", "list_messages",
  ]);
  if (socialActions.has(action)) {
    const result = await handleSocialAction(admin, playerId, action, payload);
    if (result.ok !== true) return fail(400, typeof result.error === "string" ? result.error : "Social request rejected.");
    return response(200, result);
  }

  if (action === "get_profile_visibility") {
    const { data, error } = await admin.from("players")
      .select("profile_visibility")
      .eq("id", playerId)
      .maybeSingle();
    if (error) return databaseError(error);
    if (!data) return fail(404, "Player profile not found.");
    return response(200, { profile_visibility: data.profile_visibility });
  }

  if (action === "set_profile_visibility") {
    const visibility = validateProfileVisibility(payload);
    const { data, error } = await admin.from("players")
      .update({ profile_visibility: visibility })
      .eq("id", playerId)
      .select("profile_visibility")
      .maybeSingle();
    if (error) return databaseError(error);
    if (!data) return fail(404, "Player profile not found.");
    return response(200, { profile_visibility: data.profile_visibility });
  }

  if (action === "presence_heartbeat" || action === "presence_leave") {
    const { session_id } = validatePresenceSession(payload);
    const { data, error } = await admin.rpc("set_player_presence", {
      p_player_id: playerId,
      p_session_id: session_id,
      p_online: action === "presence_heartbeat",
    });
    if (error) return databaseError(error);
    const presence = Array.isArray(data) ? data[0] : null;
    return response(200, {
      online: action === "presence_heartbeat",
      last_seen_at: presence?.last_seen_at ?? null,
      online_until: presence?.online_until ?? null,
    });
  }

  if (action === "publish_team") {
    const team = validateTeamInput(payload.team);
    return await publishTeam(admin, playerId, team);
  }

  if (action === "challenge") {
    const input: ChallengeInput = validateChallengeInput(payload);
    if (input.opponent_id === playerId) return fail(400, "You cannot challenge yourself.");
    const owned = await ownedTeam(admin, playerId, input.team_id);
    if (owned.error) return owned.error;
    const { data, error } = await admin.rpc("create_battle_challenge", {
      p_challenger_id: playerId,
      p_opponent_id: input.opponent_id,
      p_challenger_team_snapshot: teamSnapshot(owned.data!),
    });
    if (error) return databaseError(error);
    return response(201, { challenge: data });
  }

  if (action === "respond_challenge") {
    const input: ChallengeResponseInput = validateChallengeResponse(payload);
    let snapshot: JsonObject | null = null;
    let initialPublicState: JsonObject | null = null;
    let initialHiddenState: JsonObject | null = null;
    if (input.decision === "accept") {
      const owned = await ownedTeam(admin, playerId, input.team_id!);
      if (owned.error) return owned.error;
      snapshot = teamSnapshot(owned.data!);
      const { data: challenge, error: challengeError } = await admin.from("battle_challenges")
        .select("challenger_id, opponent_id, status")
        .eq("id", input.challenge_id)
        .eq("opponent_id", playerId)
        .maybeSingle();
      if (challengeError) return databaseError(challengeError);
      if (!challenge) return fail(404, "Challenge not found for this player.");
      const { data: challengeSnapshot, error: snapshotError } = await admin.from("battle_challenge_snapshots")
        .select("challenger_team_snapshot")
        .eq("challenge_id", input.challenge_id)
        .maybeSingle();
      if (snapshotError) return databaseError(snapshotError);
      if (!challengeSnapshot) return fail(409, "This invitation has no saved team snapshot. Ask the sender to send a new challenge.");
      const savedSnapshot = asObject(challengeSnapshot.challenger_team_snapshot);
      const challengerCombatTeam = asObject(savedSnapshot.combat_team);
      if (!Object.keys(challengerCombatTeam).length) {
        return fail(409, "This invitation uses an older team format. Ask the sender to send a new challenge.");
      }
      const left = challengerCombatTeam as unknown as CombatTeamSnapshot;
      const right = asObject(snapshot.combat_team) as unknown as CombatTeamSnapshot;
      const teams: CombatTeamsSnapshot = { left, right };
      const hidden = createBattleState(teams, randomBattleSeed());
      initialPublicState = createPublicSnapshot(hidden, teams) as unknown as JsonObject;
      initialHiddenState = JSON.parse(serializeHiddenState(hidden, teams)) as JsonObject;
    }
    const { data, error } = await admin.rpc("respond_battle_challenge_vs", {
      p_challenge_id: input.challenge_id,
      p_opponent_id: playerId,
      p_decision: input.decision,
      p_opponent_team_snapshot: snapshot,
      p_initial_public_state: initialPublicState,
      p_initial_hidden_state: initialHiddenState,
    });
    if (error) return databaseError(error);
    const result = asObject(data);
    const challenge = asObject(result.challenge);
    const battle = asObject(result.battle);
    return response(200, {
      challenge: {
        id: challenge.id,
        status: challenge.status,
        battle_id: challenge.battle_id,
      },
      battle: Object.keys(battle).length ? { id: battle.id, status: battle.status } : null,
    });
  }

  if (action === "list_players") {
    const input = validateListInput(payload);
    const { data, error } = await admin.rpc("get_public_players", {
      p_query: input.query,
      p_limit: input.limit,
    });
    if (error) return databaseError(error);
    return response(200, { players: data ?? [] });
  }

  if (action === "list_teams") {
    const { data, error } = await admin.from("teams")
      .select("id, slot, name, format, visibility, revision, updated_at")
      .eq("player_id", playerId)
      .order("slot", { ascending: true })
      .limit(30);
    if (error) return databaseError(error);
    return response(200, { teams: data ?? [] });
  }

  if (action === "list_challenges") {
    const input = validateListInput(payload);
    let query = admin.from("battle_challenges")
      .select("id, challenger_id, opponent_id, status, battle_id, created_at, expires_at, responded_at")
      .or(`challenger_id.eq.${playerId},opponent_id.eq.${playerId}`)
      .order("created_at", { ascending: false })
      .limit(input.limit);
    if (input.status !== undefined) query = query.eq("status", input.status);
    const { data, error } = await query;
    if (error) return databaseError(error);
    return response(200, { challenges: data ?? [] });
  }

  if (action === "list_battles") {
    const input = validateListInput(payload);
    return await listBattles(admin, playerId, input.limit);
  }

  if (action === "advance_battle") {
    const input = validateBattleAdvance(payload);
    return await advanceOneBattle(admin, playerId, input);
  }

  return fail(400, "Unsupported action.");
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return fail(405, "Use POST.");

  const authorization = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+([^\s]+)$/i.exec(authorization);

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 65536) return fail(413, "Request body is too large.");
  let payload: JsonObject;
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 65536) return fail(413, "Request body is too large.");
    payload = asObject(JSON.parse(rawBody));
  } catch {
    return fail(400, "Request body must be valid JSON.");
  }
  if (!Object.keys(payload).length || typeof payload.action !== "string") {
    return fail(400, "Request must include an action.");
  }

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceRoleKey) {
    console.error("multiplayer function is missing Supabase environment variables");
    return fail(500, "Multiplayer API is not configured.");
  }

  let playerId: string | null = null;
  if (bearer) {
    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(bearer[1]);
    if (authError || !authData.user) {
      if (payload.action !== "list_players") return fail(401, "Access token is invalid or expired.");
    } else {
      playerId = authData.user.id;
    }
  } else if (payload.action !== "list_players") {
    return fail(401, "A valid Bearer access token is required.");
  }

  if (playerId === null && payload.action !== "list_players") {
    return fail(401, "Sign in to use this multiplayer action.");
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    return await handleAction(admin, playerId ?? "", payload.action, payload);
  } catch (error) {
    if (error instanceof Error) return fail(400, error.message);
    console.error("unexpected multiplayer error", error);
    return fail(500, "The multiplayer request could not be completed.");
  }
});
