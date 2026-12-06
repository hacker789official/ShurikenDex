-- ShurikenDex multiplayer core schema
-- Additive migration: creates new tables, policies, indexes, and functions only.
-- Currency here is in-game value only; it is not money or a cash-equivalent.

create table public.players (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null,
  display_name text not null default 'Player',
  bio text not null default '',
  avatar_url text,
  profile_visibility text not null default 'private'
    check (profile_visibility in ('private', 'public')),
  team_visibility text not null default 'private'
    check (team_visibility in ('private', 'public')),
  show_balances boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint players_handle_format check (
    handle = lower(handle) and handle ~ '^[a-z0-9_]{3,20}$'
  ),
  constraint players_display_name_length check (
    char_length(btrim(display_name)) between 1 and 32
  ),
  constraint players_bio_length check (char_length(bio) <= 280),
  constraint players_avatar_url_https check (
    avatar_url is null or (char_length(avatar_url) <= 1024 and avatar_url ~* '^https://')
  )
);

create unique index players_handle_lower_uidx on public.players (lower(handle));
create index players_public_directory_idx
  on public.players (handle)
  where profile_visibility = 'public';

create table public.player_wallets (
  player_id uuid primary key references public.players (id) on delete cascade,
  coins_balance bigint not null default 0 check (coins_balance >= 0),
  tokens_balance bigint not null default 0 check (tokens_balance >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.players (id) on delete cascade,
  slot smallint not null check (slot between 1 and 30),
  name text not null default 'Team',
  format text not null default 'standard',
  visibility text not null default 'private'
    check (visibility in ('private', 'public')),
  team_data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(team_data) = 'object'),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teams_name_length check (char_length(btrim(name)) between 1 and 40),
  constraint teams_format_length check (char_length(btrim(format)) between 1 and 48),
  constraint teams_player_slot_unique unique (player_id, slot)
);

create index teams_public_by_player_idx
  on public.teams (player_id, updated_at desc)
  where visibility = 'public';

create table public.battles (
  id uuid primary key default gen_random_uuid(),
  challenger_id uuid not null references public.players (id) on delete restrict,
  opponent_id uuid not null references public.players (id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending', 'ready', 'in_progress', 'completed', 'cancelled', 'expired')),
  challenger_team_snapshot jsonb not null
    check (jsonb_typeof(challenger_team_snapshot) = 'object'),
  opponent_team_snapshot jsonb not null
    check (jsonb_typeof(opponent_team_snapshot) = 'object'),
  current_turn_player_id uuid references public.players (id) on delete restrict,
  turn_number integer not null default 0 check (turn_number >= 0),
  winner_id uuid references public.players (id) on delete restrict,
  result jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint battles_distinct_players check (challenger_id <> opponent_id),
  constraint battles_turn_owner check (
    current_turn_player_id is null
    or current_turn_player_id in (challenger_id, opponent_id)
  ),
  constraint battles_winner_is_participant check (
    winner_id is null or winner_id in (challenger_id, opponent_id)
  ),
  constraint battles_result_object check (
    result is null or jsonb_typeof(result) = 'object'
  ),
  constraint battles_completion_time check (
    status <> 'completed' or completed_at is not null
  )
);

create index battles_challenger_recent_idx
  on public.battles (challenger_id, created_at desc);
create index battles_opponent_recent_idx
  on public.battles (opponent_id, created_at desc);

create table public.battle_challenges (
  id uuid primary key default gen_random_uuid(),
  challenger_id uuid not null references public.players (id) on delete cascade,
  opponent_id uuid not null references public.players (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  battle_id uuid references public.battles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  responded_at timestamptz,
  constraint battle_challenges_distinct_players check (challenger_id <> opponent_id),
  constraint battle_challenges_acceptance_has_battle check (
    status <> 'accepted' or battle_id is not null
  ),
  constraint battle_challenges_expiry check (expires_at > created_at)
);

create index battle_challenges_inbox_idx
  on public.battle_challenges (opponent_id, created_at desc)
  where status = 'pending';
create unique index battle_challenges_one_pending_pair_uidx
  on public.battle_challenges (challenger_id, opponent_id)
  where status = 'pending';

-- This table is deliberately inaccessible to browser roles. It can contain
-- hidden moves, random seeds, and other server-owned battle information.
create table public.battle_states (
  battle_id uuid primary key references public.battles (id) on delete cascade,
  state jsonb not null default '{}'::jsonb
    check (jsonb_typeof(state) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);

create table public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.players (id) on delete restrict,
  currency_code text not null check (currency_code in ('coins', 'tokens')),
  amount bigint not null check (amount <> 0),
  reason text not null check (char_length(btrim(reason)) between 1 and 80),
  battle_id uuid references public.battles (id) on delete restrict,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  created_at timestamptz not null default now(),
  constraint wallet_ledger_idempotency_unique
    unique (player_id, currency_code, idempotency_key)
);

create index wallet_ledger_player_recent_idx
  on public.wallet_ledger (player_id, created_at desc);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger players_touch_updated_at
before update on public.players
for each row execute function public.touch_updated_at();

create trigger player_wallets_touch_updated_at
before update on public.player_wallets
for each row execute function public.touch_updated_at();

create or replace function public.bump_team_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision = old.revision + 1;
  return new;
end;
$$;

create trigger teams_bump_revision
before update on public.teams
for each row execute function public.bump_team_revision();

create trigger teams_touch_updated_at
before update on public.teams
for each row execute function public.touch_updated_at();

create trigger battles_touch_updated_at
before update on public.battles
for each row execute function public.touch_updated_at();

create trigger battle_states_touch_updated_at
before update on public.battle_states
for each row execute function public.touch_updated_at();

create or replace function public.handle_new_player()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.players (id, handle, display_name)
  values (
    new.id,
    'player_' || substring(replace(new.id::text, '-', '') from 1 for 8),
    'Player'
  )
  on conflict (id) do nothing;

  insert into public.player_wallets (player_id)
  values (new.id)
  on conflict (player_id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_player() from public, anon, authenticated;

create trigger on_auth_user_created_create_player
  after insert on auth.users
  for each row execute function public.handle_new_player();

-- Public directory function returns only opted-in public profiles and never
-- exposes a private wallet balance. Direct wallet-table reads remain owner-only.
create or replace function public.get_public_players(
  p_query text default null,
  p_limit integer default 20
)
returns table (
  player_id uuid,
  handle text,
  display_name text,
  bio text,
  avatar_url text,
  coins_balance bigint,
  tokens_balance bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    p.handle,
    p.display_name,
    p.bio,
    p.avatar_url,
    case when p.show_balances then w.coins_balance else null end,
    case when p.show_balances then w.tokens_balance else null end
  from public.players as p
  left join public.player_wallets as w on w.player_id = p.id
  where p.profile_visibility = 'public'
    and (
      p_query is null
      or btrim(p_query) = ''
      or p.handle ilike '%' || left(btrim(p_query), 32) || '%'
      or p.display_name ilike '%' || left(btrim(p_query), 32) || '%'
    )
  order by p.handle
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

revoke all on function public.get_public_players(text, integer) from public;
grant execute on function public.get_public_players(text, integer) to anon, authenticated;

-- Private-by-default profile rows. Only profile-safe columns exist here;
-- account email, auth metadata, and credentials remain in Supabase Auth.
alter table public.players enable row level security;
create policy players_select_public_or_owner
  on public.players for select to anon, authenticated
  using (profile_visibility = 'public' or id = (select auth.uid()));
create policy players_insert_owner
  on public.players for insert to authenticated
  with check (id = (select auth.uid()));
create policy players_update_owner
  on public.players for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

revoke all on public.players from anon, authenticated;
grant select on public.players to anon, authenticated;
grant insert (id, handle, display_name, bio, avatar_url, profile_visibility, team_visibility, show_balances)
  on public.players to authenticated;
grant update (handle, display_name, bio, avatar_url, profile_visibility, team_visibility, show_balances)
  on public.players to authenticated;

alter table public.player_wallets enable row level security;
create policy player_wallets_select_owner
  on public.player_wallets for select to authenticated
  using (player_id = (select auth.uid()));
revoke all on public.player_wallets from anon, authenticated;
grant select on public.player_wallets to authenticated;

alter table public.teams enable row level security;
create policy teams_select_public_or_owner
  on public.teams for select to anon, authenticated
  using (
    player_id = (select auth.uid())
    or (
      visibility = 'public'
      and exists (
        select 1
        from public.players as owner_profile
        where owner_profile.id = teams.player_id
          and owner_profile.profile_visibility = 'public'
          and owner_profile.team_visibility = 'public'
      )
    )
  );
create policy teams_insert_owner
  on public.teams for insert to authenticated
  with check (player_id = (select auth.uid()));
create policy teams_update_owner
  on public.teams for update to authenticated
  using (player_id = (select auth.uid()))
  with check (player_id = (select auth.uid()));
create policy teams_delete_owner
  on public.teams for delete to authenticated
  using (player_id = (select auth.uid()));
revoke all on public.teams from anon, authenticated;
grant select on public.teams to anon, authenticated;
grant insert (player_id, slot, name, format, visibility, team_data)
  on public.teams to authenticated;
grant update (name, format, visibility, team_data)
  on public.teams to authenticated;
grant delete on public.teams to authenticated;

-- Authenticated players can read only their own battle/challenge records.
-- No browser role can create, update, or finalize them; a trusted server must.
alter table public.battles enable row level security;
create policy battles_select_participant
  on public.battles for select to authenticated
  using (challenger_id = (select auth.uid()) or opponent_id = (select auth.uid()));
revoke all on public.battles from anon, authenticated;
grant select on public.battles to authenticated;

alter table public.battle_challenges enable row level security;
create policy battle_challenges_select_participant
  on public.battle_challenges for select to authenticated
  using (challenger_id = (select auth.uid()) or opponent_id = (select auth.uid()));
revoke all on public.battle_challenges from anon, authenticated;
grant select on public.battle_challenges to authenticated;

-- RLS enabled with no browser policies or grants: only the trusted service role
-- may access battle state. Never put the service-role secret in the web client.
alter table public.battle_states enable row level security;
revoke all on public.battle_states from public, anon, authenticated;

alter table public.wallet_ledger enable row level security;
create policy wallet_ledger_select_owner
  on public.wallet_ledger for select to authenticated
  using (player_id = (select auth.uid()));
revoke all on public.wallet_ledger from anon, authenticated;
grant select on public.wallet_ledger to authenticated;

create or replace function public.reject_wallet_ledger_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'wallet_ledger is append-only' using errcode = '55000';
end;
$$;

create trigger wallet_ledger_append_only
before update or delete on public.wallet_ledger
for each row execute function public.reject_wallet_ledger_mutation();


-- Atomic, idempotent wallet settlement for a trusted backend only. This keeps
-- wallet rows and the append-only ledger consistent under concurrent requests.
create or replace function public.apply_wallet_transaction(
  p_player_id uuid,
  p_currency_code text,
  p_amount bigint,
  p_reason text,
  p_idempotency_key text,
  p_battle_id uuid default null
)
returns table (balance bigint, applied boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance bigint;
  v_new_balance bigint;
  v_existing_amount bigint;
  v_existing_reason text;
  v_existing_battle_id uuid;
  v_ledger_id uuid;
begin
  p_reason := btrim(p_reason);
  p_idempotency_key := btrim(p_idempotency_key);

  if p_player_id is null
     or p_currency_code is null
     or p_currency_code not in ('coins', 'tokens')
     or p_amount is null
     or p_amount = 0
     or p_reason is null
     or char_length(p_reason) not between 1 and 80
     or p_idempotency_key is null
     or char_length(p_idempotency_key) not between 1 and 128 then
    raise exception 'Invalid wallet transaction input' using errcode = '22023';
  end if;

  select case
      when p_currency_code = 'coins' then w.coins_balance
      else w.tokens_balance
    end
    into v_balance
  from public.player_wallets as w
  where w.player_id = p_player_id
  for update;

  if not found then
    raise exception 'Wallet not found' using errcode = 'P0002';
  end if;

  select l.amount, l.reason, l.battle_id
    into v_existing_amount, v_existing_reason, v_existing_battle_id
  from public.wallet_ledger as l
  where l.player_id = p_player_id
    and l.currency_code = p_currency_code
    and l.idempotency_key = p_idempotency_key;

  if found then
    if v_existing_amount is distinct from p_amount
       or v_existing_reason is distinct from p_reason
       or v_existing_battle_id is distinct from p_battle_id then
      raise exception 'Idempotency key reused with different transaction data'
        using errcode = '22023';
    end if;
    return query select v_balance, false;
    return;
  end if;

  v_new_balance := v_balance + p_amount;
  if v_new_balance < 0 then
    raise exception 'Insufficient balance' using errcode = '23514';
  end if;

  insert into public.wallet_ledger (
    player_id, currency_code, amount, reason, battle_id, idempotency_key
  ) values (
    p_player_id, p_currency_code, p_amount, btrim(p_reason), p_battle_id, p_idempotency_key
  )
  on conflict (player_id, currency_code, idempotency_key) do nothing
  returning id into v_ledger_id;

  if v_ledger_id is null then
    -- A duplicate concurrent request did not insert a second ledger row.
    select l.amount, l.reason, l.battle_id
      into v_existing_amount, v_existing_reason, v_existing_battle_id
    from public.wallet_ledger as l
    where l.player_id = p_player_id
      and l.currency_code = p_currency_code
      and l.idempotency_key = p_idempotency_key;

    if not found
       or v_existing_amount is distinct from p_amount
       or v_existing_reason is distinct from btrim(p_reason)
       or v_existing_battle_id is distinct from p_battle_id then
      raise exception 'Idempotency key collision' using errcode = '22023';
    end if;
    return query select v_balance, false;
    return;
  end if;

  update public.player_wallets as w
  set coins_balance = case when p_currency_code = 'coins' then v_new_balance else w.coins_balance end,
      tokens_balance = case when p_currency_code = 'tokens' then v_new_balance else w.tokens_balance end
  where w.player_id = p_player_id;

  return query select v_new_balance, true;
end;
$$;

revoke all on function public.apply_wallet_transaction(uuid, text, bigint, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.apply_wallet_transaction(uuid, text, bigint, text, text, uuid)
  to service_role;
