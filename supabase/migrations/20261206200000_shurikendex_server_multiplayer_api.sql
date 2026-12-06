-- Trusted multiplayer API boundary. Additive to the original multiplayer schema.
-- Browser roles retain participant reads but cannot mutate teams, challenges,
-- battles, hidden state, or wallet records directly.

-- Keep the existing teams_select_public_or_owner policy intact. Remove only the
-- browser write policies and privileges; the Edge Function writes as service_role.
drop policy if exists teams_insert_owner on public.teams;
drop policy if exists teams_update_owner on public.teams;
drop policy if exists teams_delete_owner on public.teams;
revoke insert, update, delete on public.teams from public, anon, authenticated;
grant select on public.teams to anon, authenticated;
grant select, insert, update, delete on public.teams to service_role;

-- Defense in depth: participant SELECT policies remain in place on battles and
-- challenges. Only the trusted server can mutate their lifecycle. Hidden state
-- has no browser grants or policies.
revoke insert, update, delete on public.battles from public, anon, authenticated;
revoke insert, update, delete on public.battle_challenges from public, anon, authenticated;
revoke all on public.battle_states from public, anon, authenticated;
grant select on public.battles, public.battle_challenges to authenticated;
grant select, insert, update, delete on public.battles, public.battle_challenges to service_role;
grant select, insert, update, delete on public.battle_states to service_role;

-- Challenge creation takes an immutable snapshot supplied by the trusted Edge
-- Function after it has verified ownership of the selected team.
create or replace function public.create_battle_challenge(
  p_challenger_id uuid,
  p_opponent_id uuid,
  p_challenger_team_snapshot jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_challenge public.battle_challenges;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_challenger_id is null or p_opponent_id is null
     or p_challenger_id = p_opponent_id
     or p_challenger_team_snapshot is null
     or jsonb_typeof(p_challenger_team_snapshot) <> 'object'
     or pg_column_size(p_challenger_team_snapshot) > 32768 then
    raise exception 'invalid challenge input' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.players p
    where p.id = p_opponent_id and p.profile_visibility = 'public'
  ) then
    raise exception 'opponent is not publicly challengeable' using errcode = '22023';
  end if;

  insert into public.battle_challenges (challenger_id, opponent_id)
  values (p_challenger_id, p_opponent_id)
  returning * into v_challenge;
  return to_jsonb(v_challenge);
end;
$$;

-- Responding locks the pending challenge. Accepting creates the battle and
-- initial server state in the same transaction, so there can be no accepted
-- challenge without its corresponding match.
create or replace function public.respond_battle_challenge(
  p_challenge_id uuid,
  p_opponent_id uuid,
  p_decision text,
  p_opponent_team_snapshot jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_challenge public.battle_challenges;
  v_battle public.battles;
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
     )) then
    raise exception 'invalid challenge response' using errcode = '22023';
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

  insert into public.battles (
    challenger_id, opponent_id, status,
    challenger_team_snapshot, opponent_team_snapshot,
    current_turn_player_id, turn_number, started_at
  ) values (
    v_challenge.challenger_id, v_challenge.opponent_id, 'in_progress',
    v_challenge.challenger_team_snapshot, p_opponent_team_snapshot,
    v_challenge.challenger_id, 0, now()
  ) returning * into v_battle;

  insert into public.battle_states (battle_id, state, revision)
  values (v_battle.id, jsonb_build_object(
    'challenger_hp', 100,
    'opponent_hp', 100,
    'challenger_guarded', false,
    'opponent_guarded', false
  ), 1);

  update public.battle_challenges
    set status = 'accepted', battle_id = v_battle.id, responded_at = now()
    where id = p_challenge_id
    returning * into v_challenge;
  return jsonb_build_object('challenge', to_jsonb(v_challenge), 'battle', to_jsonb(v_battle));
end;
$$;

-- Authoritative, deterministic minimal combat resolver. The caller supplies
-- only an action and observed state revision—not HP, winner, result, or reward.
-- strike deals 20 damage, reduced to 10 against a prepared guard; brace sets a
-- one-use guard. A row lock plus revision predicate provides serializable turn
-- advancement for concurrent requests.
create or replace function public.apply_battle_action(
  p_battle_id uuid,
  p_actor_id uuid,
  p_expected_revision bigint,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.battles;
  v_state public.battle_states;
  v_actor_is_challenger boolean;
  v_challenger_hp integer;
  v_opponent_hp integer;
  v_challenger_guarded boolean;
  v_opponent_guarded boolean;
  v_damage integer;
  v_target_id uuid;
  v_winner_id uuid;
  v_next_state jsonb;
  v_result jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_battle_id is null or p_actor_id is null
     or p_expected_revision is null or p_expected_revision < 1
     or p_action is null or p_action not in ('strike', 'brace') then
    raise exception 'invalid battle action' using errcode = '22023';
  end if;

  select * into v_battle from public.battles
  where id = p_battle_id for update;
  if not found then
    raise exception 'battle not found' using errcode = 'P0002';
  end if;
  if v_battle.status <> 'in_progress' then
    raise exception 'battle is not in progress' using errcode = '55000';
  end if;
  if v_battle.current_turn_player_id <> p_actor_id then
    raise exception 'not this player''s turn' using errcode = '42501';
  end if;
  if p_actor_id not in (v_battle.challenger_id, v_battle.opponent_id) then
    raise exception 'actor is not a participant' using errcode = '42501';
  end if;

  select * into v_state from public.battle_states
  where battle_id = p_battle_id for update;
  if not found then
    raise exception 'battle state not found' using errcode = 'P0002';
  end if;
  if v_state.revision <> p_expected_revision then
    raise exception 'stale battle revision' using errcode = '40001';
  end if;

  v_actor_is_challenger := p_actor_id = v_battle.challenger_id;
  v_challenger_hp := (v_state.state ->> 'challenger_hp')::integer;
  v_opponent_hp := (v_state.state ->> 'opponent_hp')::integer;
  v_challenger_guarded := coalesce((v_state.state ->> 'challenger_guarded')::boolean, false);
  v_opponent_guarded := coalesce((v_state.state ->> 'opponent_guarded')::boolean, false);
  v_target_id := case when v_actor_is_challenger then v_battle.opponent_id else v_battle.challenger_id end;

  if p_action = 'brace' then
    if v_actor_is_challenger then
      v_challenger_guarded := true;
    else
      v_opponent_guarded := true;
    end if;
  else
    if v_actor_is_challenger then
      v_damage := case when v_opponent_guarded then 10 else 20 end;
      v_opponent_guarded := false;
      v_opponent_hp := greatest(0, v_opponent_hp - v_damage);
      if v_opponent_hp = 0 then v_winner_id := p_actor_id; end if;
    else
      v_damage := case when v_challenger_guarded then 10 else 20 end;
      v_challenger_guarded := false;
      v_challenger_hp := greatest(0, v_challenger_hp - v_damage);
      if v_challenger_hp = 0 then v_winner_id := p_actor_id; end if;
    end if;
  end if;

  v_next_state := jsonb_build_object(
    'challenger_hp', v_challenger_hp,
    'opponent_hp', v_opponent_hp,
    'challenger_guarded', v_challenger_guarded,
    'opponent_guarded', v_opponent_guarded
  );
  update public.battle_states
    set state = v_next_state, revision = revision + 1
    where battle_id = p_battle_id and revision = p_expected_revision;
  if not found then
    raise exception 'stale battle revision' using errcode = '40001';
  end if;

  if v_winner_id is not null then
    v_result := jsonb_build_object(
      'winner_id', v_winner_id,
      'loser_id', v_target_id,
      'turns', v_battle.turn_number + 1,
      'rule_set', 'minimal-v1'
    );
    update public.battles
      set status = 'completed', winner_id = v_winner_id, result = v_result,
          completed_at = now(), current_turn_player_id = null,
          turn_number = turn_number + 1
      where id = p_battle_id;
  else
    update public.battles
      set current_turn_player_id = v_target_id, turn_number = turn_number + 1
      where id = p_battle_id;
  end if;

  return jsonb_build_object(
    'battle_id', p_battle_id,
    'status', case when v_winner_id is null then 'in_progress' else 'completed' end,
    'turn_number', v_battle.turn_number + 1,
    'current_turn_player_id', case when v_winner_id is null then v_target_id else null end,
    'winner_id', v_winner_id,
    'result', v_result,
    'revision', p_expected_revision + 1,
    'state', v_next_state
  );
end;
$$;

revoke all on function public.create_battle_challenge(uuid, uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.respond_battle_challenge(uuid, uuid, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.apply_battle_action(uuid, uuid, bigint, text)
  from public, anon, authenticated;
grant execute on function public.create_battle_challenge(uuid, uuid, jsonb) to service_role;
grant execute on function public.respond_battle_challenge(uuid, uuid, text, jsonb) to service_role;
grant execute on function public.apply_battle_action(uuid, uuid, bigint, text) to service_role;
