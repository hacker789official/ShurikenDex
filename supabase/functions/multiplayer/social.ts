export type SocialAction =
  | "search_players"
  | "list_friends"
  | "list_friend_requests"
  | "send_friend_request"
  | "respond_friend_request"
  | "remove_friend"
  | "send_message"
  | "list_messages";

export type SocialCursor =
  | { handle: string; player_id: string }
  | { created_at: string; player_id: string }
  | { created_at: string; request_id: string }
  | { created_at: string; message_id: string };

export type SocialInput =
  | { action: "search_players"; query: string; limit: number; cursor?: Extract<SocialCursor, { handle: string }> }
  | { action: "list_friends"; limit: number; cursor?: Extract<SocialCursor, { player_id: string; created_at: string }> }
  | { action: "list_friend_requests"; direction: "inbox" | "outbox"; limit: number; cursor?: Extract<SocialCursor, { request_id: string }> }
  | { action: "send_friend_request"; player_id: string }
  | { action: "respond_friend_request"; request_id: string; decision: "accept" | "decline" }
  | { action: "remove_friend"; player_id: string }
  | { action: "send_message"; recipient_id: string; text: string }
  | { action: "list_messages"; player_id: string; limit: number; cursor?: Extract<SocialCursor, { message_id: string }> };

export type SocialJson = Record<string, unknown>;

export interface SocialRpcError {
  code?: string;
  message?: string;
}

export interface SocialAdminClient {
  rpc(functionName: string, args: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: SocialRpcError | null;
  }>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const CONTROL_CHARACTER_RUNS = /[\u0000-\u001f\u007f-\u009f]/g;

function asObject(value: unknown, label: string): SocialJson {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as SocialJson;
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new Error(`${label} must be a valid UUID.`);
  }
  return value.toLowerCase();
}

function listLimit(value: unknown): number {
  if (value === undefined) return 20;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error("limit must be an integer.");
  }
  return Math.min(50, Math.max(1, value));
}

function requireTimestamp(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${label} must be an ISO timestamp.`);
  }
  return value;
}

function optionalCursor(value: unknown): SocialJson | undefined {
  if (value === undefined) return undefined;
  return asObject(value, "cursor");
}

function validateSearchCursor(value: unknown): Extract<SocialCursor, { handle: string }> | undefined {
  const cursor = optionalCursor(value);
  if (!cursor) return undefined;
  if (typeof cursor.handle !== "string" || !/^[a-z0-9_]{3,20}$/i.test(cursor.handle)) {
    throw new Error("cursor.handle must be a valid player handle.");
  }
  return { handle: cursor.handle.toLowerCase(), player_id: requireUuid(cursor.player_id, "cursor.player_id") };
}

function validateCreatedPlayerCursor(value: unknown): Extract<SocialCursor, { player_id: string; created_at: string }> | undefined {
  const cursor = optionalCursor(value);
  if (!cursor) return undefined;
  return {
    created_at: requireTimestamp(cursor.created_at, "cursor.created_at"),
    player_id: requireUuid(cursor.player_id, "cursor.player_id"),
  };
}

function validateRequestCursor(value: unknown): Extract<SocialCursor, { request_id: string }> | undefined {
  const cursor = optionalCursor(value);
  if (!cursor) return undefined;
  return {
    created_at: requireTimestamp(cursor.created_at, "cursor.created_at"),
    request_id: requireUuid(cursor.request_id, "cursor.request_id"),
  };
}

function validateMessageCursor(value: unknown): Extract<SocialCursor, { message_id: string }> | undefined {
  const cursor = optionalCursor(value);
  if (!cursor) return undefined;
  return {
    created_at: requireTimestamp(cursor.created_at, "cursor.created_at"),
    message_id: requireUuid(cursor.message_id, "cursor.message_id"),
  };
}

export function validateMessageText(value: unknown): string {
  if (typeof value !== "string") throw new Error("text must be a string.");
  const text = value.trim();
  const characterCount = Array.from(text).length;
  if (characterCount < 1 || characterCount > 1000) {
    throw new Error("text must contain 1 to 1000 characters.");
  }
  if (CONTROL_CHARACTERS.test(text)) {
    throw new Error("text must not contain control characters.");
  }
  return text;
}

export function validateSocialAction(action: unknown, value: unknown): SocialInput {
  if (typeof action !== "string") throw new Error("action must be a string.");
  const input = asObject(value, "social payload");
  switch (action) {
    case "search_players": {
      if (typeof input.query !== "string") throw new Error("query must be a string.");
      const query = input.query.trim();
      if (Array.from(query).length < 2 || Array.from(query).length > 32 || CONTROL_CHARACTERS.test(query)) {
        throw new Error("query must contain 2 to 32 plain-text characters.");
      }
      return { action, query, limit: listLimit(input.limit), ...(validateSearchCursor(input.cursor) ? { cursor: validateSearchCursor(input.cursor)! } : {}) };
    }
    case "list_friends":
      return { action, limit: listLimit(input.limit), ...(validateCreatedPlayerCursor(input.cursor) ? { cursor: validateCreatedPlayerCursor(input.cursor)! } : {}) };
    case "list_friend_requests": {
      if (input.direction !== "inbox" && input.direction !== "outbox") {
        throw new Error("direction must be inbox or outbox.");
      }
      const cursor = validateRequestCursor(input.cursor);
      return { action, direction: input.direction, limit: listLimit(input.limit), ...(cursor ? { cursor } : {}) };
    }
    case "send_friend_request":
      return { action, player_id: requireUuid(input.player_id, "player_id") };
    case "respond_friend_request": {
      if (input.decision !== "accept" && input.decision !== "decline") {
        throw new Error("decision must be accept or decline.");
      }
      return { action, request_id: requireUuid(input.request_id, "request_id"), decision: input.decision };
    }
    case "remove_friend":
      return { action, player_id: requireUuid(input.player_id, "player_id") };
    case "send_message":
      return { action, recipient_id: requireUuid(input.recipient_id, "recipient_id"), text: validateMessageText(input.text) };
    case "list_messages": {
      const cursor = validateMessageCursor(input.cursor);
      return { action, player_id: requireUuid(input.player_id, "player_id"), limit: listLimit(input.limit), ...(cursor ? { cursor } : {}) };
    }
    default:
      throw new Error("Unsupported social action.");
  }
}

function objectOrEmpty(value: unknown): SocialJson {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as SocialJson : {};
}

function rows(value: unknown): SocialJson[] {
  return Array.isArray(value) ? value.filter((row) => row !== null && typeof row === "object" && !Array.isArray(row)) as SocialJson[] : [];
}

function safeUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_PATTERN.test(value) ? value.toLowerCase() : null;
}

function safeText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(CONTROL_CHARACTER_RUNS, "").slice(0, max) : "";
}

function safeTimestamp(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

function safeCursor(value: unknown, kind: "player" | "request" | "message" | "search"): SocialJson | null {
  const cursor = objectOrEmpty(value);
  if (kind === "search") {
    const playerId = safeUuid(cursor.player_id);
    const handle = safeText(cursor.handle, 20);
    return playerId && /^[a-z0-9_]{3,20}$/.test(handle) ? { handle, player_id: playerId } : null;
  }
  const createdAt = safeTimestamp(cursor.created_at);
  if (!createdAt) return null;
  if (kind === "player") {
    const playerId = safeUuid(cursor.player_id);
    return playerId ? { created_at: createdAt, player_id: playerId } : null;
  }
  if (kind === "request") {
    const requestId = safeUuid(cursor.request_id);
    return requestId ? { created_at: createdAt, request_id: requestId } : null;
  }
  const messageId = safeUuid(cursor.message_id);
  return messageId ? { created_at: createdAt, message_id: messageId } : null;
}

function pageFlags(data: SocialJson): { has_more: boolean; next_cursor: SocialJson | null } {
  return {
    has_more: data.has_more === true,
    next_cursor: data.next_cursor !== null && typeof data.next_cursor === "object" && !Array.isArray(data.next_cursor)
      ? data.next_cursor as SocialJson
      : null,
  };
}

function sanitizePlayerRows(value: unknown): SocialJson[] {
  return rows(value).flatMap((row) => {
    const playerId = safeUuid(row.player_id);
    if (!playerId) return [];
    return [{ player_id: playerId, handle: safeText(row.handle, 20), display_name: safeText(row.display_name, 32) }];
  });
}

function sanitizeFriendRows(value: unknown): SocialJson[] {
  return rows(value).flatMap((row) => {
    const playerId = safeUuid(row.player_id);
    const createdAt = safeTimestamp(row.created_at);
    if (!playerId || !createdAt) return [];
    return [{ player_id: playerId, handle: safeText(row.handle, 20), display_name: safeText(row.display_name, 32), created_at: createdAt }];
  });
}

function sanitizeRequestRows(value: unknown): SocialJson[] {
  return rows(value).flatMap((row) => {
    const requestId = safeUuid(row.request_id);
    const requesterId = safeUuid(row.requester_id);
    const recipientId = safeUuid(row.recipient_id);
    const otherPlayerId = safeUuid(row.other_player_id);
    const createdAt = safeTimestamp(row.created_at);
    if (!requestId || !requesterId || !recipientId || !otherPlayerId || !createdAt) return [];
    return [{ request_id: requestId, requester_id: requesterId, recipient_id: recipientId, other_player_id: otherPlayerId,
      handle: safeText(row.handle, 20), display_name: safeText(row.display_name, 32), created_at: createdAt }];
  });
}

function sanitizeMessageRows(value: unknown): SocialJson[] {
  return rows(value).flatMap((row) => {
    const messageId = safeUuid(row.message_id);
    const senderId = safeUuid(row.sender_id);
    const recipientId = safeUuid(row.recipient_id);
    const createdAt = safeTimestamp(row.created_at);
    if (!messageId || !senderId || !recipientId || !createdAt || typeof row.text !== "string") return [];
    return [{ message_id: messageId, sender_id: senderId, recipient_id: recipientId,
      text: safeText(row.text, 1000), created_at: createdAt }];
  });
}

function errorMessage(error: SocialRpcError): string {
  switch (error.code) {
    case "42501": return "This social action is not permitted.";
    case "P0002": return "The requested player or record was not found.";
    case "23505": return "A conflicting request or friendship already exists.";
    case "55000": return "The request is no longer pending.";
    case "22023": return "Invalid social input.";
    default: return "The social request could not be completed.";
  }
}

function rpcArguments(input: SocialInput, actorId: string): { name: string; args: Record<string, unknown> } {
  switch (input.action) {
    case "search_players":
      return { name: "social_search_players", args: {
        p_actor_id: actorId, p_query: input.query, p_limit: input.limit,
        p_before_handle: input.cursor?.handle ?? null, p_before_player_id: input.cursor?.player_id ?? null,
      } };
    case "list_friends":
      return { name: "social_list_friends", args: {
        p_actor_id: actorId, p_limit: input.limit,
        p_before_created_at: input.cursor?.created_at ?? null, p_before_player_id: input.cursor?.player_id ?? null,
      } };
    case "list_friend_requests":
      return { name: "social_list_friend_requests", args: {
        p_actor_id: actorId, p_direction: input.direction, p_limit: input.limit,
        p_before_created_at: input.cursor?.created_at ?? null, p_before_request_id: input.cursor?.request_id ?? null,
      } };
    case "send_friend_request":
      return { name: "social_create_friend_request", args: { p_actor_id: actorId, p_target_id: input.player_id } };
    case "respond_friend_request":
      return { name: "social_respond_friend_request", args: { p_actor_id: actorId, p_request_id: input.request_id, p_decision: input.decision } };
    case "remove_friend":
      return { name: "social_remove_friend", args: { p_actor_id: actorId, p_other_player_id: input.player_id } };
    case "send_message":
      return { name: "social_send_direct_message", args: { p_actor_id: actorId, p_recipient_id: input.recipient_id, p_message_text: input.text } };
    case "list_messages":
      return { name: "social_list_direct_messages", args: {
        p_actor_id: actorId, p_other_player_id: input.player_id, p_limit: input.limit,
        p_before_created_at: input.cursor?.created_at ?? null, p_before_message_id: input.cursor?.message_id ?? null,
      } };
  }
}

function sanitizeRpcResult(input: SocialInput, raw: unknown): SocialJson {
  const data = objectOrEmpty(raw);
  switch (input.action) {
    case "search_players":
      return { players: sanitizePlayerRows(data.players), has_more: data.has_more === true,
        next_cursor: safeCursor(data.next_cursor, "search") };
    case "list_friends":
      return { friends: sanitizeFriendRows(data.friends), has_more: data.has_more === true,
        next_cursor: safeCursor(data.next_cursor, "player") };
    case "list_friend_requests":
      return { requests: sanitizeRequestRows(data.requests), has_more: data.has_more === true,
        next_cursor: safeCursor(data.next_cursor, "request") };
    case "send_friend_request": {
      const requestId = safeUuid(data.request_id);
      const requesterId = safeUuid(data.requester_id);
      const recipientId = safeUuid(data.recipient_id);
      const createdAt = safeTimestamp(data.created_at);
      if (!requestId || !requesterId || !recipientId || !createdAt) return {};
      return { request: { request_id: requestId, requester_id: requesterId, recipient_id: recipientId,
        status: "pending", created_at: createdAt } };
    }
    case "respond_friend_request": {
      const requestId = safeUuid(data.request_id);
      const requesterId = safeUuid(data.requester_id);
      const recipientId = safeUuid(data.recipient_id);
      if (!requestId || !requesterId || !recipientId) return {};
      const friendship = objectOrEmpty(data.friendship);
      const lowId = safeUuid(friendship.player_low_id);
      const highId = safeUuid(friendship.player_high_id);
      return { request: { request_id: requestId, requester_id: requesterId, recipient_id: recipientId,
        status: data.status === "accepted" || data.status === "declined"
          ? data.status
          : input.decision === "accept" ? "accepted" : "declined",
        responded_at: safeTimestamp(data.responded_at) },
        friendship: lowId && highId ? { player_low_id: lowId, player_high_id: highId } : null };
    }
    case "remove_friend":
      return { removed_friendship: data.removed_friendship === true,
        removed_pending_requests: Number.isInteger(data.removed_pending_requests) ? Math.max(0, Number(data.removed_pending_requests)) : 0 };
    case "send_message": {
      const messageId = safeUuid(data.message_id);
      const senderId = safeUuid(data.sender_id);
      const recipientId = safeUuid(data.recipient_id);
      const createdAt = safeTimestamp(data.created_at);
      if (!messageId || !senderId || !recipientId || !createdAt || typeof data.text !== "string") return {};
      return { message: { message_id: messageId, sender_id: senderId, recipient_id: recipientId,
        text: safeText(data.text, 1000), created_at: createdAt } };
    }
    case "list_messages":
      return { messages: sanitizeMessageRows(data.messages), has_more: data.has_more === true,
        next_cursor: safeCursor(data.next_cursor, "message") };
  }
}

/**
 * Dispatch one social operation using a trusted service-role client. The caller
 * must pass the actor ID obtained from verified Supabase auth—not request JSON.
 * Returns JSON-only `{ ok, ... }` objects and never constructs an HTTP Response.
 */
export async function handleSocialAction(
  admin: SocialAdminClient,
  actorId: string,
  action: unknown,
  payload: unknown,
): Promise<SocialJson> {
  try {
    const verifiedActorId = requireUuid(actorId, "actorId");
    const input = validateSocialAction(action, payload);
    const call = rpcArguments(input, verifiedActorId);
    const result = await admin.rpc(call.name, call.args);
    if (result.error) return { ok: false, error: errorMessage(result.error) };
    return { ok: true, ...sanitizeRpcResult(input, result.data) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The social request could not be completed." };
  }
}
