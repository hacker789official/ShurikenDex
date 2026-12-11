/**
 * Standalone, deterministic VS auto-battle core. No DOM, Supabase, wall clock,
 * or client-provided combat results are used here. Callers must build snapshots
 * from trusted server-side team data and supply elapsedMs from server time.
 *
 * Ruleset: shurikendex-vs-fixed-v1. This is a documented subset, not exact parity:
 * it uses a fixed 2,000 ms cadence independent of Speed, the project's
 * 1.5x/0.5x type chart, move-cycle behavior, stat-star damage shape, discrete
 * +/-1/+/-2 stage multipliers, level multiplier and STAB. It uses the same
 * project type chart but deliberately omits abilities, held items, weather,
 * fields, cross-power, multihit, move-specific JavaScript callbacks, and other
 * unnormalized legacy effects. IV influence is applied symmetrically to the
 * attack/defense star terms; the source player-side and wild-side paths apply
 * those terms asymmetrically. Damage uses a bounded 0.85–1.00 seeded roll, an
 * explicit server-engine extension rather than an explore.js exact mechanic.
 */

export const VS_RULESET = "shurikendex-vs-fixed-v1" as const;
export const FIXED_MOVE_CADENCE_MS = 2_000;
export const MAX_ADVANCE_MS = 3_600_000;
export const MAX_ACTIONS_PER_ADVANCE = 100_000;
export const MAX_TEAM_SIZE = 6;

export const TYPES = [
  "normal", "fire", "water", "electric", "grass", "ice", "fighting", "poison",
  "ground", "flying", "psychic", "bug", "rock", "ghost", "dragon", "dark", "steel", "fairy",
] as const;
export type ElementType = (typeof TYPES)[number];
export type DamageSplit = "physical" | "special" | "status";
export type CombatStat = "atk" | "def" | "satk" | "sdef" | "spe";
export type StatusKind = "burn" | "poisoned" | "paralysis" | "freeze" | "sleep" | "confused";

export interface CombatStats {
  /** Game stat stars, not conventional Pokémon stat points. */
  hp: number;
  atk: number;
  def: number;
  satk: number;
  sdef: number;
  spe: number;
}

export interface CombatIvs {
  hp: number;
  atk: number;
  def: number;
  satk: number;
  sdef: number;
  spe: number;
}

export type MoveEffect =
  | { kind: "status"; status: StatusKind; target?: "self" | "opponent"; chance?: number; durationTurns?: number }
  | { kind: "stage"; stat: CombatStat; delta: number; target?: "self" | "opponent"; chance?: number };

/** Static, normalized move data copied into a server-owned team snapshot. */
export interface CombatMoveSnapshot {
  id: string;
  type: ElementType;
  split: DamageSplit;
  power: number;
  /** Legacy catalog metadata; online PvP always uses FIXED_MOVE_CADENCE_MS. */
  timerMs?: number;
  effects?: MoveEffect[];
}

/** Static creature data only. HP and current combat outcomes are never accepted here. */
export interface CombatCreatureSnapshot {
  id: string;
  speciesId: string;
  level: number;
  types: ElementType[];
  stats: CombatStats;
  ivs: CombatIvs;
  moves: CombatMoveSnapshot[];
}

export interface CombatTeamSnapshot {
  id: string;
  creatures: CombatCreatureSnapshot[];
}

export interface CombatTeamsSnapshot {
  left: CombatTeamSnapshot;
  right: CombatTeamSnapshot;
}

export interface CombatStages {
  atk: number;
  def: number;
  satk: number;
  sdef: number;
  spe: number;
}

export interface ActiveStatus {
  kind: StatusKind;
  turnsRemaining: number;
}

export interface CreatureCombatState {
  hp: number;
  maxHp: number;
  status: ActiveStatus | null;
  stages: CombatStages;
}

export interface SideCombatState {
  activeSlot: number;
  /** Index in the active creature's move list; rotated independently per side. */
  moveSlot: number;
  timerRemainingMs: number;
  creatures: CreatureCombatState[];
}

/** Full, private persistence object. Do not expose it to clients. */
export interface HiddenBattleState {
  schemaVersion: 1;
  ruleset: typeof VS_RULESET;
  status: "active" | "complete";
  elapsedMs: number;
  rngState: number;
  winner: "left" | "right" | null;
  sides: { left: SideCombatState; right: SideCombatState };
}

export interface PublicCreatureState {
  id: string;
  speciesId: string;
  hp: number;
  maxHp: number;
  fainted: boolean;
  status: ActiveStatus | null;
  stages: CombatStages;
}

export interface PublicSideState {
  teamId: string;
  activeSlot: number;
  creatures: PublicCreatureState[];
}

export interface PublicBattleSnapshot {
  ruleset: typeof VS_RULESET;
  status: "active" | "complete";
  winner: "left" | "right" | null;
  sides: { left: PublicSideState; right: PublicSideState };
}

export type BattleEvent =
  | { type: "move"; side: "left" | "right"; actorId: string; moveId: string; targetId: string; damage: number; effectiveness: number; critical: false }
  | { type: "status"; side: "left" | "right"; actorId: string; targetId: string; status: StatusKind; applied: boolean }
  | { type: "stage"; side: "left" | "right"; actorId: string; targetId: string; stat: CombatStat; before: number; after: number }
  | { type: "faint"; side: "left" | "right"; creatureId: string }
  | { type: "switch"; side: "left" | "right"; creatureId: string; slot: number }
  | { type: "battle_end"; winner: "left" | "right" };

export interface AdvanceBattleResult {
  hiddenState: HiddenBattleState;
  publicSnapshot: PublicBattleSnapshot;
  events: BattleEvent[];
}

const STAGE_STATS: CombatStat[] = ["atk", "def", "satk", "sdef", "spe"];
const STAT_KEYS: (keyof CombatStats)[] = ["hp", "atk", "def", "satk", "sdef", "spe"];
const STATUS_KINDS: StatusKind[] = ["burn", "poisoned", "paralysis", "freeze", "sleep", "confused"];
const TYPE_CHART: Partial<Record<ElementType, Partial<Record<ElementType, number>>>> = {
  normal: { rock: 0.5, ghost: 0, steel: 0.5 },
  fire: { fire: 0.5, water: 0.5, grass: 1.5, ice: 1.5, bug: 1.5, rock: 0.5, dragon: 0.5, steel: 1.5 },
  water: { fire: 1.5, water: 0.5, grass: 0.5, ground: 1.5, rock: 1.5, dragon: 0.5 },
  electric: { water: 1.5, electric: 0.5, grass: 0.5, ground: 0, flying: 1.5, dragon: 0.5 },
  grass: { fire: 0.5, water: 1.5, grass: 0.5, poison: 0.5, ground: 1.5, flying: 0.5, bug: 0.5, rock: 1.5, dragon: 0.5, steel: 0.5 },
  ice: { fire: 0.5, water: 0.5, grass: 1.5, ice: 0.5, ground: 1.5, flying: 1.5, dragon: 1.5, steel: 0.5 },
  fighting: { normal: 1.5, ice: 1.5, rock: 1.5, dark: 1.5, steel: 1.5, poison: 0.5, flying: 0.5, psychic: 0.5, bug: 0.5, fairy: 0.5, ghost: 0 },
  poison: { grass: 1.5, fairy: 1.5, poison: 0.5, ground: 0.5, rock: 0.5, ghost: 0.5, steel: 0 },
  ground: { fire: 1.5, electric: 1.5, grass: 0.5, poison: 1.5, flying: 0, bug: 0.5, rock: 1.5, steel: 1.5 },
  flying: { electric: 0.5, grass: 1.5, fighting: 1.5, bug: 1.5, rock: 0.5, steel: 0.5 },
  psychic: { fighting: 1.5, poison: 1.5, psychic: 0.5, dark: 0, steel: 0.5 },
  bug: { fire: 0.5, grass: 1.5, fighting: 0.5, poison: 0.5, flying: 0.5, psychic: 1.5, ghost: 0.5, dark: 1.5, steel: 0.5, fairy: 0.5 },
  rock: { fire: 1.5, ice: 1.5, fighting: 0.5, ground: 0.5, flying: 1.5, bug: 1.5, steel: 0.5 },
  ghost: { normal: 0, psychic: 1.5, ghost: 1.5, dark: 0.5 },
  dragon: { dragon: 1.5, steel: 0.5, fairy: 0 },
  dark: { fighting: 0.5, psychic: 1.5, ghost: 1.5, dark: 0.5, fairy: 0.5 },
  steel: { fire: 0.5, water: 0.5, electric: 0.5, ice: 1.5, rock: 1.5, steel: 0.5, fairy: 1.5 },
  fairy: { fire: 0.5, fighting: 1.5, poison: 0.5, dragon: 1.5, dark: 1.5, steel: 0.5 },
};

const hasOwn = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isType = (value: unknown): value is ElementType => typeof value === "string" && (TYPES as readonly string[]).includes(value);
const isStatus = (value: unknown): value is StatusKind => typeof value === "string" && STATUS_KINDS.includes(value as StatusKind);

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid VS battle input/state: ${message}`);
}

function validateTeams(teams: CombatTeamsSnapshot): void {
  requireValue(isRecord(teams) && isRecord(teams.left) && isRecord(teams.right), "teams must contain left and right snapshots");
  for (const sideName of ["left", "right"] as const) {
    const team = teams[sideName];
    requireValue(typeof team.id === "string" && team.id.length > 0 && team.id.length <= 128, `${sideName} team id`);
    requireValue(Array.isArray(team.creatures) && team.creatures.length >= 1 && team.creatures.length <= MAX_TEAM_SIZE, `${sideName} team size`);
    const creatureIds = new Set<string>();
    for (const [slot, creature] of team.creatures.entries()) {
      requireValue(isRecord(creature), `${sideName} creature ${slot}`);
      requireValue(typeof creature.id === "string" && creature.id.length > 0 && creature.id.length <= 128, `${sideName} creature id`);
      requireValue(!creatureIds.has(creature.id), `${sideName} duplicate creature id`);
      creatureIds.add(creature.id);
      requireValue(typeof creature.speciesId === "string" && creature.speciesId.length > 0 && creature.speciesId.length <= 128, `${sideName} species id`);
      requireValue(finite(creature.level) && creature.level >= 1 && creature.level <= 200, `${sideName} level`);
      requireValue(Array.isArray(creature.types) && creature.types.length >= 1 && creature.types.length <= 2 && creature.types.every(isType), `${sideName} types`);
      requireValue(new Set(creature.types).size === creature.types.length, `${sideName} duplicate types`);
      requireValue(isRecord(creature.stats) && isRecord(creature.ivs), `${sideName} stats/IVs`);
      for (const stat of STAT_KEYS) {
        requireValue(finite(creature.stats[stat]) && creature.stats[stat] >= 0 && creature.stats[stat] <= 30, `${sideName} stat ${stat}`);
        requireValue(Number.isInteger(creature.ivs[stat]) && creature.ivs[stat] >= 0 && creature.ivs[stat] <= 6, `${sideName} IV ${stat}`);
      }
      requireValue(Array.isArray(creature.moves) && creature.moves.length >= 1 && creature.moves.length <= 4, `${sideName} move slots`);
      for (const [moveSlot, move] of creature.moves.entries()) {
        requireValue(isRecord(move), `${sideName} move ${moveSlot}`);
        requireValue(typeof move.id === "string" && move.id.length > 0 && move.id.length <= 128, `${sideName} move id`);
        requireValue(isType(move.type), `${sideName} move type`);
        requireValue(move.split === "physical" || move.split === "special" || move.split === "status", `${sideName} move split`);
        requireValue(finite(move.power) && move.power >= 0 && move.power <= 1000, `${sideName} move power`);
        requireValue(move.split === "status" || move.power > 0 || Array.isArray(move.effects), `${sideName} zero-power damaging move`);
        if (move.timerMs !== undefined) requireValue(finite(move.timerMs) && move.timerMs >= 1 && move.timerMs <= 120_000, `${sideName} move timer`);
        if (move.effects !== undefined) {
          requireValue(Array.isArray(move.effects) && move.effects.length <= 16, `${sideName} move effects`);
          for (const effect of move.effects) {
            requireValue(isRecord(effect), `${sideName} move effect`);
            requireValue(effect.target === undefined || effect.target === "self" || effect.target === "opponent", `${sideName} effect target`);
            requireValue(effect.chance === undefined || (finite(effect.chance) && effect.chance >= 0 && effect.chance <= 1), `${sideName} effect chance`);
            if (effect.kind === "status") {
              requireValue(isStatus(effect.status), `${sideName} effect status`);
              requireValue(effect.durationTurns === undefined || (Number.isInteger(effect.durationTurns) && effect.durationTurns >= 1 && effect.durationTurns <= 100), `${sideName} status duration`);
            } else if (effect.kind === "stage") {
              requireValue(STAGE_STATS.includes(effect.stat as CombatStat), `${sideName} stage stat`);
              requireValue(Number.isInteger(effect.delta) && effect.delta >= -2 && effect.delta <= 2 && effect.delta !== 0, `${sideName} stage delta`);
            } else requireValue(false, `${sideName} effect kind`);
          }
        }
      }
    }
  }
  requireValue(teams.left.id !== teams.right.id, "team ids must differ");
}

/** A fresh creature's HP is derived from trusted stars/IVs, never a submitted HP field. */
export function deriveMaxHp(creature: CombatCreatureSnapshot): number {
  // explore.js:3069's player-fraction term supplies the game's HP/defense weighting.
  return Math.max(1, Math.floor(100
    + creature.stats.hp * 30 * Math.pow(1.15, creature.ivs.hp)
    + creature.stats.def * 15 * Math.pow(1.15, creature.ivs.def)
    + creature.stats.sdef * 15 * Math.pow(1.15, creature.ivs.sdef)));
}

function effectiveMoveTimer(creature: CombatCreatureSnapshot, move: CombatMoveSnapshot, state: CreatureCombatState): number {
  // Speed, Speed IVs/stages, move metadata, and paralysis never change PvP timing.
  void creature;
  void move;
  void state;
  return FIXED_MOVE_CADENCE_MS;
}

function mulberry32Next(state: HiddenBattleState): number {
  let value = state.rngState >>> 0;
  value = (value + 0x6D2B79F5) >>> 0;
  let t = value;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  state.rngState = value >>> 0;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
}

export function createBattleState(teams: CombatTeamsSnapshot, serverSeed: number): HiddenBattleState {
  validateTeams(teams);
  requireValue(Number.isInteger(serverSeed) && serverSeed >= 0 && serverSeed <= 0xFFFF_FFFF, "server seed must be uint32");
  const initSide = (team: CombatTeamSnapshot): SideCombatState => {
    const creatures = team.creatures.map((creature) => ({
      hp: deriveMaxHp(creature),
      maxHp: deriveMaxHp(creature),
      status: null,
      stages: { atk: 0, def: 0, satk: 0, sdef: 0, spe: 0 },
    }));
    const side: SideCombatState = { activeSlot: 0, moveSlot: 0, timerRemainingMs: 0, creatures };
    side.timerRemainingMs = effectiveMoveTimer(team.creatures[0], team.creatures[0].moves[0], creatures[0]);
    return side;
  };
  return {
    schemaVersion: 1,
    ruleset: VS_RULESET,
    status: "active",
    elapsedMs: 0,
    rngState: serverSeed >>> 0,
    winner: null,
    sides: { left: initSide(teams.left), right: initSide(teams.right) },
  };
}

function validateHiddenState(state: HiddenBattleState, teams: CombatTeamsSnapshot): void {
  validateTeams(teams);
  requireValue(isRecord(state) && state.schemaVersion === 1 && state.ruleset === VS_RULESET, "schema/ruleset");
  requireValue(state.status === "active" || state.status === "complete", "battle status");
  requireValue(finite(state.elapsedMs) && state.elapsedMs >= 0 && state.elapsedMs <= Number.MAX_SAFE_INTEGER, "elapsed time");
  requireValue(Number.isInteger(state.rngState) && state.rngState >= 0 && state.rngState <= 0xFFFF_FFFF, "PRNG state");
  requireValue(state.winner === null || state.winner === "left" || state.winner === "right", "winner");
  requireValue(isRecord(state.sides) && isRecord(state.sides.left) && isRecord(state.sides.right), "side state");
  for (const sideName of ["left", "right"] as const) {
    const side = state.sides[sideName];
    const team = teams[sideName];
    requireValue(Array.isArray(side.creatures) && side.creatures.length === team.creatures.length, `${sideName} creature state count`);
    requireValue(Number.isInteger(side.activeSlot) && side.activeSlot >= 0 && side.activeSlot < team.creatures.length, `${sideName} active slot`);
    requireValue(Number.isInteger(side.moveSlot) && side.moveSlot >= 0 && side.moveSlot < team.creatures[side.activeSlot].moves.length, `${sideName} move slot`);
    requireValue(finite(side.timerRemainingMs) && side.timerRemainingMs >= 0 && side.timerRemainingMs <= 120_000, `${sideName} timer`);
    for (const creatureState of side.creatures) {
      requireValue(isRecord(creatureState) && finite(creatureState.hp) && finite(creatureState.maxHp), `${sideName} hp state`);
      requireValue(creatureState.maxHp === deriveMaxHp(team.creatures[side.creatures.indexOf(creatureState)]), `${sideName} max HP`);
      requireValue(creatureState.hp >= 0 && creatureState.hp <= creatureState.maxHp, `${sideName} hp bounds`);
      requireValue(creatureState.status === null || (isRecord(creatureState.status) && isStatus(creatureState.status.kind) && Number.isInteger(creatureState.status.turnsRemaining) && creatureState.status.turnsRemaining >= 1 && creatureState.status.turnsRemaining <= 100), `${sideName} status state`);
      requireValue(isRecord(creatureState.stages), `${sideName} stages`);
      for (const stat of STAGE_STATS) requireValue(Number.isInteger(creatureState.stages[stat]) && creatureState.stages[stat] >= -2 && creatureState.stages[stat] <= 2, `${sideName} stage ${stat}`);
    }
  }
  const leftAlive = state.sides.left.creatures.some((creature) => creature.hp > 0);
  const rightAlive = state.sides.right.creatures.some((creature) => creature.hp > 0);
  if (state.status === "complete") requireValue(state.winner !== null && !(leftAlive && rightAlive), "complete state/winner mismatch");
  else requireValue(state.winner === null && leftAlive && rightAlive, "active state/winner mismatch");
}

function stageMultiplier(stage: number): number {
  if (stage === 2) return 2;
  if (stage === 1) return 1.5;
  if (stage === -1) return 1 / 1.5;
  if (stage === -2) return 0.5;
  return 1;
}

/** Project type chart from explore.js:3102; dual typing multiplies per defender type. */
export function typeEffectiveness(moveType: ElementType, defenderTypes: readonly ElementType[]): number {
  return defenderTypes.reduce((multiplier, defenderType) => multiplier * (TYPE_CHART[moveType]?.[defenderType] ?? 1), 1);
}

function getLive(side: SideCombatState, team: CombatTeamSnapshot): { creature: CombatCreatureSnapshot; state: CreatureCombatState; slot: number } {
  return { creature: team.creatures[side.activeSlot], state: side.creatures[side.activeSlot], slot: side.activeSlot };
}

function chooseNextAlive(side: SideCombatState): number {
  return side.creatures.findIndex((creature) => creature.hp > 0);
}

function finishIfNeeded(state: HiddenBattleState, events: BattleEvent[]): void {
  const leftAlive = state.sides.left.creatures.some((creature) => creature.hp > 0);
  const rightAlive = state.sides.right.creatures.some((creature) => creature.hp > 0);
  if (!leftAlive || !rightAlive) {
    state.status = "complete";
    state.winner = leftAlive ? "left" : "right";
    events.push({ type: "battle_end", winner: state.winner });
  }
}

function faintAndSwitch(state: HiddenBattleState, sideName: "left" | "right", team: CombatTeamSnapshot, events: BattleEvent[]): void {
  const side = state.sides[sideName];
  const active = team.creatures[side.activeSlot];
  const combat = side.creatures[side.activeSlot];
  if (combat.hp > 0) return;
  combat.hp = 0;
  events.push({ type: "faint", side: sideName, creatureId: active.id });
  finishIfNeeded(state, events);
  if (state.status === "complete") return;
  const next = chooseNextAlive(side);
  if (next >= 0) {
    side.activeSlot = next;
    side.moveSlot = 0;
    side.timerRemainingMs = effectiveMoveTimer(team.creatures[next], team.creatures[next].moves[0], side.creatures[next]);
    events.push({ type: "switch", side: sideName, creatureId: team.creatures[next].id, slot: next });
  }
}

function applyMoveEffects(
  state: HiddenBattleState,
  sideName: "left" | "right",
  move: CombatMoveSnapshot,
  teams: CombatTeamsSnapshot,
  events: BattleEvent[],
): void {
  const targetSideName = sideName === "left" ? "right" : "left";
  const actor = getLive(state.sides[sideName], teams[sideName]);
  const target = getLive(state.sides[targetSideName], teams[targetSideName]);
  for (const effect of move.effects ?? []) {
    if (state.status !== "active" || actor.state.hp <= 0 || target.state.hp <= 0) break;
    if ((effect.chance ?? 1) < 1 && mulberry32Next(state) >= (effect.chance ?? 1)) continue;
    const destinationSide = effect.target === "self" ? sideName : targetSideName;
    const destinationTeam = teams[destinationSide];
    const destination = getLive(state.sides[destinationSide], destinationTeam);
    if (effect.kind === "status") {
      const applied = destination.state.status === null;
      if (applied) destination.state.status = { kind: effect.status, turnsRemaining: effect.durationTurns ?? 3 };
      events.push({ type: "status", side: sideName, actorId: actor.creature.id, targetId: destination.creature.id, status: effect.status, applied });
    } else {
      const before = destination.state.stages[effect.stat];
      const after = Math.max(-2, Math.min(2, before + effect.delta));
      destination.state.stages[effect.stat] = after;
      events.push({ type: "stage", side: sideName, actorId: actor.creature.id, targetId: destination.creature.id, stat: effect.stat, before, after });
    }
  }
}

function useMove(state: HiddenBattleState, sideName: "left" | "right", teams: CombatTeamsSnapshot, events: BattleEvent[]): void {
  const targetSideName = sideName === "left" ? "right" : "left";
  const side = state.sides[sideName];
  const targetSide = state.sides[targetSideName];
  const actor = getLive(side, teams[sideName]);
  const target = getLive(targetSide, teams[targetSideName]);
  const move = actor.creature.moves[side.moveSlot];

  // The slot advances even when sleep/freeze prevents the move, matching auto cycles.
  side.moveSlot = (side.moveSlot + 1) % actor.creature.moves.length;

  if (actor.state.status?.kind === "sleep" || actor.state.status?.kind === "freeze") {
    actor.state.status.turnsRemaining -= 1;
    if (actor.state.status.turnsRemaining <= 0) actor.state.status = null;
    return;
  }
  if (actor.state.status?.kind === "confused" && mulberry32Next(state) < 0.5) {
    const selfDamage = Math.max(1, Math.floor(actor.state.maxHp / 8));
    actor.state.hp = Math.max(0, actor.state.hp - selfDamage);
    if (actor.state.status) {
      actor.state.status.turnsRemaining -= 1;
      if (actor.state.status.turnsRemaining <= 0) actor.state.status = null;
    }
    faintAndSwitch(state, sideName, teams[sideName], events);
    return;
  }

  let effectiveness = typeEffectiveness(move.type, target.creature.types);
  let damage = 0;
  if (move.split !== "status" && move.power > 0 && effectiveness > 0) {
    const attackStat: CombatStat = move.split === "physical" ? "atk" : "satk";
    const defenseStat: CombatStat = move.split === "physical" ? "def" : "sdef";
    const attackerStars = actor.creature.stats[attackStat];
    const defenderStars = target.creature.stats[defenseStat];
    const attackerIV = actor.creature.ivs[attackStat];
    const defenderIV = target.creature.ivs[defenseStat];
    // Explore's custom star-stat term: power + max(0, attack*30 - defense*30),
    // with the game's 1.1^IV factors and (1 + level*0.1) multiplier layered in.
    const statTerm = Math.max(0,
      attackerStars * 30 * Math.pow(1.1, attackerIV)
      - defenderStars * 30 * Math.pow(1.1, defenderIV));
    let raw = (move.power + statTerm) * (1 + actor.creature.level * 0.1);
    raw *= stageMultiplier(actor.state.stages[attackStat]);
    raw *= stageMultiplier(target.state.stages[defenseStat]) ** -1;
    if ((move.type === "physical" as string) === false) { /* no-op: move type is elemental */ }
    if (move.type && actor.creature.types.includes(move.type)) raw *= actor.creature.types.length === 1 ? 1.7 : 1.5;
    if (actor.state.status?.kind === "burn" && move.split === "physical") raw /= 1.5;
    if (actor.state.status?.kind === "poisoned" && move.split === "special") raw /= 1.5;
    raw *= effectiveness;
    // Seeded bounded 0.85–1.00 variation; no client RNG or submitted damage result.
    raw *= 0.85 + mulberry32Next(state) * 0.15;
    damage = Math.max(1, Math.floor(raw));
    target.state.hp = Math.max(0, target.state.hp - damage);
  }

  events.push({ type: "move", side: sideName, actorId: actor.creature.id, moveId: move.id, targetId: target.creature.id, damage, effectiveness, critical: false });
  if ((move.split === "status" || effectiveness > 0) && state.status === "active") applyMoveEffects(state, sideName, move, teams, events);

  // VS burn/poison reduce relevant offense and drain a small fraction per own action.
  if (actor.state.hp > 0 && (actor.state.status?.kind === "burn" || actor.state.status?.kind === "poisoned")) {
    actor.state.hp = Math.max(0, actor.state.hp - Math.max(1, Math.floor(actor.state.maxHp / 16)));
  }
  if (actor.state.status) {
    actor.state.status.turnsRemaining -= 1;
    if (actor.state.status.turnsRemaining <= 0) actor.state.status = null;
  }
  faintAndSwitch(state, targetSideName, teams[targetSideName], events);
  if (state.status === "active") faintAndSwitch(state, sideName, teams[sideName], events);
}

/**
 * Advance from a trusted persisted state by trusted server elapsed milliseconds.
 * Snapshot data supplies only immutable roster/move definitions; all HP, timers,
 * stages, statuses and RNG position come from/return in private hidden state.
 */
export function advanceBattle(
  hiddenState: HiddenBattleState,
  teams: CombatTeamsSnapshot,
  elapsedMs: number,
): AdvanceBattleResult {
  validateHiddenState(hiddenState, teams);
  requireValue(finite(elapsedMs) && elapsedMs >= 0 && elapsedMs <= MAX_ADVANCE_MS, "elapsedMs outside allowed range");
  const state: HiddenBattleState = structuredClone(hiddenState);
  const events: BattleEvent[] = [];
  if (state.status === "active" && elapsedMs > 0) {
    let remaining = elapsedMs;
    let actions = 0;
    while (remaining > 0 && state.status === "active") {
      requireValue(actions < MAX_ACTIONS_PER_ADVANCE, "too many actions in one advance");
      const timeToAction = Math.min(state.sides.left.timerRemainingMs, state.sides.right.timerRemainingMs);
      const step = Math.min(remaining, timeToAction);
      state.sides.left.timerRemainingMs = Math.max(0, state.sides.left.timerRemainingMs - step);
      state.sides.right.timerRemainingMs = Math.max(0, state.sides.right.timerRemainingMs - step);
      remaining -= step;
      state.elapsedMs += step;
      if (remaining < 1e-8) remaining = 0;
      // Simultaneous deadlines resolve left then right with deterministic tie-breaking.
      for (const sideName of ["left", "right"] as const) {
        if (state.status !== "active") break;
        const side = state.sides[sideName];
        if (side.timerRemainingMs <= 1e-8) {
          useMove(state, sideName, teams, events);
          actions += 1;
          if (state.status === "active") {
            const active = getLive(side, teams[sideName]);
            side.timerRemainingMs = effectiveMoveTimer(active.creature, active.creature.moves[side.moveSlot], active.state);
          }
        }
      }
      if (step === 0 && state.status === "active") requireValue(false, "battle timer made no progress");
    }
    // An incomplete final fraction is retained by the two remaining timers.
    if (remaining === 0) state.elapsedMs = hiddenState.elapsedMs + elapsedMs;
  }
  validateHiddenState(state, teams);
  return { hiddenState: state, publicSnapshot: createPublicSnapshot(state, teams), events };
}

/** Publicly safe projection. Never returns speed/attack IVs, PRNG, clocks or hidden state. */
export function createPublicSnapshot(state: HiddenBattleState, teams: CombatTeamsSnapshot): PublicBattleSnapshot {
  validateHiddenState(state, teams);
  const publicSide = (sideName: "left" | "right"): PublicSideState => ({
    teamId: teams[sideName].id,
    activeSlot: state.sides[sideName].activeSlot,
    creatures: teams[sideName].creatures.map((creature, slot) => {
      const combat = state.sides[sideName].creatures[slot];
      return {
        id: creature.id,
        speciesId: creature.speciesId,
        hp: combat.hp,
        maxHp: combat.maxHp,
        fainted: combat.hp <= 0,
        status: combat.status ? { ...combat.status } : null,
        stages: { ...combat.stages },
      };
    }),
  });
  return {
    ruleset: VS_RULESET,
    status: state.status,
    winner: state.winner,
    sides: { left: publicSide("left"), right: publicSide("right") },
  };
}

export function serializeHiddenState(state: HiddenBattleState, teams: CombatTeamsSnapshot): string {
  validateHiddenState(state, teams);
  return JSON.stringify(state);
}

export function deserializeHiddenState(serialized: string, teams: CombatTeamsSnapshot): HiddenBattleState {
  requireValue(typeof serialized === "string" && serialized.length <= 1_000_000, "serialized state size");
  let parsed: unknown;
  try { parsed = JSON.parse(serialized); } catch { throw new Error("Invalid VS battle input/state: malformed serialized JSON"); }
  requireValue(isRecord(parsed), "serialized state must be an object");
  validateHiddenState(parsed as unknown as HiddenBattleState, teams);
  return parsed as unknown as HiddenBattleState;
}
