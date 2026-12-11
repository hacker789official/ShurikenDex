-- Server-authoritative VS-inspired auto-battles. The browser sees only a sanitized
-- public projection; timers, RNG, HP, statuses, and stages remain in hidden_state.
alter table public.battle_states
  add column if not exists hidden_state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(hidden_state) = 'object'),
  add column if not exists last_advanced_at timestamptz not null default now();

-- Participant SELECT would expose the full immutable team builds saved on battles
-- (including unrevealed moves and IVs). All battle reads already pass through the
-- authenticated Edge Function, which returns a public-only projection.
revoke select on public.battles from public, anon, authenticated;

create or replace function public.respond_battle_challenge_vs(
  p_challenge_id uuid,
  p_opponent_id uuid,
  p_decision text,
  p_opponent_team_snapshot jsonb default null,
  p_initial_public_state jsonb default null,
  p_initial_hidden_state jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_challenge public.battle_challenges;
  v_battle public.battles;
  v_challenger_team_snapshot jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_challenge_id is null or p_opponent_id is null
     or p_decision is null or p_decision not in ('accept', 'decline')
     or (p_decision = 'accept' and (
       p_opponent_team_snapshot is null
       or jsonb_typeof(p_opponent_team_snapshot) <> 'object'
       or pg_column_size(p_opponent_team_snapshot) > 32768
       or p_initial_public_state is null
       or jsonb_typeof(p_initial_public_state) <> 'object'
       or pg_column_size(p_initial_public_state) > 32768
       or p_initial_hidden_state is null
       or jsonb_typeof(p_initial_hidden_state) <> 'object'
       or pg_column_size(p_initial_hidden_state) > 65536
     )) then
    raise exception 'invalid VS challenge response' using errcode = '22023';
  end if;

  select * into v_challenge
  from public.battle_challenges
  where id = p_challenge_id
  for update;
  if not found then
    raise exception 'challenge not found' using errcode = 'P0002';
  end if;
  if v_challenge.opponent_id <> p_opponent_id then
    raise exception 'only the challenged player may respond' using errcode = '42501';
  end if;
  if v_challenge.status <> 'pending' then
    raise exception 'challenge is no longer pending' using errcode = '55000';
  end if;
  if v_challenge.expires_at <= now() then
    update public.battle_challenges
      set status = 'expired', responded_at = now()
      where id = p_challenge_id
      returning * into v_challenge;
    return jsonb_build_object('challenge', to_jsonb(v_challenge), 'battle', null);
  end if;

  if p_decision = 'decline' then
    update public.battle_challenges
      set status = 'declined', responded_at = now()
      where id = p_challenge_id
      returning * into v_challenge;
    return jsonb_build_object('challenge', to_jsonb(v_challenge), 'battle', null);
  end if;

  select challenger_team_snapshot into v_challenger_team_snapshot
  from public.battle_challenge_snapshots
  where challenge_id = p_challenge_id;
  if not found then
    raise exception 'This invitation has no saved team snapshot. Ask the sender to send a new challenge.'
      using errcode = '22023';
  end if;

  insert into public.battles (
    challenger_id, opponent_id, status,
    challenger_team_snapshot, opponent_team_snapshot,
    current_turn_player_id, turn_number, started_at
  ) values (
    v_challenge.challenger_id, v_challenge.opponent_id, 'in_progress',
    v_challenger_team_snapshot, p_opponent_team_snapshot,
    null, 0, now()
  ) returning * into v_battle;

  insert into public.battle_states (battle_id, state, hidden_state, revision, last_advanced_at)
  values (v_battle.id, p_initial_public_state, p_initial_hidden_state, 1, clock_timestamp());

  update public.battle_challenges
    set status = 'accepted', battle_id = v_battle.id, responded_at = now()
    where id = p_challenge_id
    returning * into v_challenge;
  return jsonb_build_object(
    'challenge', jsonb_build_object(
      'id', v_challenge.id,
      'status', v_challenge.status,
      'battle_id', v_challenge.battle_id
    ),
    'battle', jsonb_build_object(
      'id', v_battle.id,
      'status', v_battle.status,
      'turn_number', v_battle.turn_number
    )
  );
end;
$$;

-- The caller is the authenticated Edge Function. It advances only from the
-- persisted private state and commits using a battle-state revision CAS.
create or replace function public.advance_vs_battle(
  p_battle_id uuid,
  p_actor_id uuid,
  p_expected_revision bigint,
  p_elapsed_ms integer,
  p_public_state jsonb,
  p_hidden_state jsonb,
  p_action_count integer,
  p_winner_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.battles;
  v_state public.battle_states;
  v_next_revision bigint;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_battle_id is null or p_actor_id is null
     or p_expected_revision is null or p_expected_revision < 1
     or p_elapsed_ms is null or p_elapsed_ms not between 1 and 3600000
     or p_action_count is null or p_action_count not between 0 and 100000
     or p_public_state is null or jsonb_typeof(p_public_state) <> 'object'
     or pg_column_size(p_public_state) > 32768
     or p_hidden_state is null or jsonb_typeof(p_hidden_state) <> 'object'
     or pg_column_size(p_hidden_state) > 65536
     then
    raise exception 'invalid VS battle advance' using errcode = '22023';
  end if;

  select * into v_battle from public.battles
  where id = p_battle_id for update;
  if not found then
    raise exception 'battle not found' using errcode = 'P0002';
  end if;
  if v_battle.status <> 'in_progress' then
    raise exception 'battle is not in progress' using errcode = '55000';
  end if;
  if p_actor_id not in (v_battle.challenger_id, v_battle.opponent_id) then
    raise exception 'actor is not a participant' using errcode = '42501';
  end if;
  if p_winner_id is not null and p_winner_id not in (v_battle.challenger_id, v_battle.opponent_id) then
    raise exception 'winner must be a participant' using errcode = '22023';
  end if;
  if p_public_state ->> 'ruleset' <> 'shurikendex-vs-fixed-v1'
     or p_hidden_state ->> 'ruleset' <> 'shurikendex-vs-fixed-v1'
     or (p_winner_id is null and p_public_state ->> 'status' <> 'active')
     or (p_winner_id is not null and p_public_state ->> 'status' <> 'complete') then
    raise exception 'battle state does not match the VS ruleset' using errcode = '22023';
  end if;

  select * into v_state from public.battle_states
  where battle_id = p_battle_id for update;
  if not found then
    raise exception 'battle state not found' using errcode = 'P0002';
  end if;
  if v_state.revision <> p_expected_revision then
    raise exception 'stale battle revision' using errcode = '40001';
  end if;

  v_next_revision := v_state.revision + 1;
  update public.battle_states
    set state = p_public_state,
        hidden_state = p_hidden_state,
        revision = v_next_revision,
        last_advanced_at = last_advanced_at + p_elapsed_ms * interval '1 millisecond'
    where battle_id = p_battle_id and revision = p_expected_revision;
  if not found then
    raise exception 'stale battle revision' using errcode = '40001';
  end if;

  if p_winner_id is not null then
    update public.battles
      set status = 'completed', winner_id = p_winner_id,
          result = jsonb_build_object(
            'winner_id', p_winner_id,
            'loser_id', case when p_winner_id = challenger_id then opponent_id else challenger_id end,
            'rule_set', 'shurikendex-vs-fixed-v1',
            'completed_actions', turn_number + p_action_count
          ),
          current_turn_player_id = null,
          turn_number = turn_number + p_action_count,
          completed_at = now()
      where id = p_battle_id;
  else
    update public.battles
      set turn_number = turn_number + p_action_count
      where id = p_battle_id;
  end if;

  return jsonb_build_object(
    'battle_id', p_battle_id,
    'status', case when p_winner_id is null then 'in_progress' else 'completed' end,
    'winner_id', p_winner_id,
    'revision', v_next_revision,
    'turn_number', v_battle.turn_number + p_action_count
  );
end;
$$;

revoke all on function public.respond_battle_challenge_vs(uuid, uuid, text, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.advance_vs_battle(uuid, uuid, bigint, integer, jsonb, jsonb, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.respond_battle_challenge_vs(uuid, uuid, text, jsonb, jsonb, jsonb)
  to service_role;
grant execute on function public.advance_vs_battle(uuid, uuid, bigint, integer, jsonb, jsonb, integer, uuid)
  to service_role;
