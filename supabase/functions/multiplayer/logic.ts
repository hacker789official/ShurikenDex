export type TeamInput = {
  slot: number;
  name: string;
  format: string;
  visibility: "private" | "public";
  team_data: Record<string, unknown>;
  expected_revision?: number;
};

export type ChallengeInput = { opponent_id: string; team_id: string };
export type ChallengeResponseInput = {
  challenge_id: string;
  decision: "accept" | "decline";
  team_id?: string;
};
export type BattleActionInput = {
  battle_id: string;
  expected_revision: number;
  command: "strike" | "brace";
};
export type BattleAdvanceInput = {
  battle_id: string;
  expected_revision?: number;
};
export type ListInput = {
  limit: number;
  query: string | null;
  status?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const objectLike = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function requireObject(value: unknown, label: string): Record<string, unknown> {
  if (!objectLike(value)) throw new Error(`${label} must be an object.`);
  return value;
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error(`${label} must be a UUID.`);
  return value;
}

function requirePositiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return value;
}

export function validateTeamInput(value: unknown): TeamInput {
  const input = requireObject(value, "team");
  const slot = input.slot;
  if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > 30) {
    throw new Error("team.slot must be an integer between 1 and 30.");
  }
  if (typeof input.name !== "string" || input.name.trim().length < 1 || input.name.trim().length > 40) {
    throw new Error("team.name must contain 1 to 40 characters.");
  }
  if (typeof input.format !== "string" || input.format.trim().length < 1 || input.format.trim().length > 48) {
    throw new Error("team.format must contain 1 to 48 characters.");
  }
  if (input.visibility !== "private" && input.visibility !== "public") {
    throw new Error("team.visibility must be private or public.");
  }
  const teamData = requireObject(input.team_data, "team.team_data");
  if (new TextEncoder().encode(JSON.stringify(teamData)).byteLength > 24000) {
    throw new Error("team.team_data must be at most 24 KB when serialized.");
  }
  let expectedRevision: number | undefined;
  if (input.expected_revision !== undefined) {
    expectedRevision = requirePositiveInteger(input.expected_revision, "expected_revision");
  }
  return {
    slot,
    name: input.name.trim(),
    format: input.format.trim(),
    visibility: input.visibility,
    team_data: teamData,
    ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
  };
}

export function validateChallengeInput(value: unknown): ChallengeInput {
  const input = requireObject(value, "challenge request");
  return {
    opponent_id: requireUuid(input.opponent_id, "opponent_id"),
    team_id: requireUuid(input.team_id, "team_id"),
  };
}

export function validateChallengeResponse(value: unknown): ChallengeResponseInput {
  const input = requireObject(value, "challenge response");
  const decision = input.decision;
  if (decision !== "accept" && decision !== "decline") {
    throw new Error("decision must be accept or decline.");
  }
  const teamId = input.team_id === undefined ? undefined : requireUuid(input.team_id, "team_id");
  if (decision === "accept" && teamId === undefined) {
    throw new Error("team_id is required when accepting a challenge.");
  }
  return {
    challenge_id: requireUuid(input.challenge_id, "challenge_id"),
    decision,
    ...(teamId === undefined ? {} : { team_id: teamId }),
  };
}

export function validateBattleAction(value: unknown): BattleActionInput {
  const input = requireObject(value, "battle action");
  if (input.command !== "strike" && input.command !== "brace") {
    throw new Error("command must be strike or brace.");
  }
  return {
    battle_id: requireUuid(input.battle_id, "battle_id"),
    expected_revision: requirePositiveInteger(input.expected_revision, "expected_revision"),
    command: input.command,
  };
}

export function validateBattleAdvance(value: unknown): BattleAdvanceInput {
  const input = requireObject(value, "battle advance");
  const expectedRevision = input.expected_revision === undefined
    ? undefined
    : requirePositiveInteger(input.expected_revision, "expected_revision");
  return {
    battle_id: requireUuid(input.battle_id, "battle_id"),
    ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
  };
}

export function validateListInput(value: unknown): ListInput {
  const input = requireObject(value, "list request");
  let limit = 20;
  if (input.limit !== undefined) {
    if (typeof input.limit !== "number" || !Number.isInteger(input.limit)) {
      throw new Error("limit must be an integer.");
    }
    limit = Math.min(Math.max(input.limit, 1), 50);
  }
  let query: string | null = null;
  if (input.query !== undefined && input.query !== null) {
    if (typeof input.query !== "string") throw new Error("query must be a string.");
    query = input.query.trim().slice(0, 32) || null;
  }
  let status: string | undefined;
  if (input.status !== undefined) {
    const supported = ["pending", "accepted", "declined", "cancelled", "expired"];
    if (typeof input.status !== "string" || !supported.includes(input.status)) {
      throw new Error("status is not a supported challenge status.");
    }
    status = input.status;
  }
  return { limit, query, ...(status === undefined ? {} : { status }) };
}

export function validateProfileVisibility(value: unknown): "private" | "public" {
  const input = requireObject(value, "profile visibility request");
  if (input.visibility !== "private" && input.visibility !== "public") {
    throw new Error("visibility must be private or public.");
  }
  return input.visibility;
}

export function validatePresenceSession(value: unknown): { session_id: string } {
  const input = requireObject(value, "presence request");
  return { session_id: requireUuid(input.session_id, "session_id") };
}
