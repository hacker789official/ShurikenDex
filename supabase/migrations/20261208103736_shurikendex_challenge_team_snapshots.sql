-- Preserve the challenger's immutable selected-team snapshot outside the
-- participant-readable challenge row. The browser must never read this store.
create table public.battle_challenge_snapshots (
  challenge_id uuid primary key
    references public.battle_challenges (id) on delete cascade,
  challenger_team_snapshot jsonb not null
    check (
      jsonb_typeof(challenger_team_snapshot) = 'object'
      and pg_column_size(challenger_team_snapshot) <= 32768
    ),
  created_at timestamptz not null default now()
);

alter table public.battle_challenge_snapshots enable row level security;
revoke all on public.battle_challenge_snapshots from public, anon, authenticated;
grant all on public.battle_challenge_snapshots to service_role;

-- Challenge creation already validates the team snapshot and caller ownership
-- in the Edge Function; persist it atomically with the challenge itself.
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

  insert into public.battle_challenge_snapshots (
    challenge_id, challenger_team_snapshot
  ) values (
    v_challenge.id, p_challenger_team_snapshot
  );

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

revoke all on function public.create_battle_challenge(uuid, uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.respond_battle_challenge(uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_battle_challenge(uuid, uuid, jsonb)
  to service_role;
grant execute on function public.respond_battle_challenge(uuid, uuid, text, jsonb)
  to service_role;
