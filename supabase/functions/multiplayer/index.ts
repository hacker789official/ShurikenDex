import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  validateBattleAction,
  validateChallengeInput,
  validateChallengeResponse,
  validateListInput,
  validateTeamInput,
  type BattleActionInput,
  type ChallengeInput,
  type ChallengeResponseInput,
  type TeamInput,
} from "./logic.ts";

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
  return {
    team_id: team.id,
    slot: team.slot,
    name: team.name,
    format: team.format,
    team_data: team.team_data,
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

async function handleAction(
  admin: SupabaseClient,
  playerId: string | null,
  action: string,
  payload: JsonObject,
): Promise<Response> {
  if (action !== "list_players" && playerId === null) return fail(401, "Sign in to use this multiplayer action.");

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
    if (input.decision === "accept") {
      const owned = await ownedTeam(admin, playerId, input.team_id!);
      if (owned.error) return owned.error;
      snapshot = teamSnapshot(owned.data!);
    }
    const { data, error } = await admin.rpc("respond_battle_challenge", {
      p_challenge_id: input.challenge_id,
      p_opponent_id: playerId,
      p_decision: input.decision,
      p_opponent_team_snapshot: snapshot,
    });
    if (error) return databaseError(error);
    return response(200, asObject(data));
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

  if (action === "battle_action") {
    const input: BattleActionInput = validateBattleAction(payload);
    const { data, error } = await admin.rpc("apply_battle_action", {
      p_battle_id: input.battle_id,
      p_actor_id: playerId,
      p_expected_revision: input.expected_revision,
      p_action: input.action,
    });
    if (error) return databaseError(error);
    return response(200, { battle: data });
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
    if (authError || !authData.user) return fail(401, "Access token is invalid or expired.");
    playerId = authData.user.id;
  } else if (payload.action !== "list_players") {
    return fail(401, "A valid Bearer access token is required.");
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    return await handleAction(admin, playerId, payload.action, payload);
  } catch (error) {
    if (error instanceof Error) return fail(400, error.message);
    console.error("unexpected multiplayer error", error);
    return fail(500, "The multiplayer request could not be completed.");
  }
});
