-- Presence is per browser tab/session so closing one tab does not mark another
-- active tab for the same player offline. The Edge Function owns writes; browser
-- roles cannot read or mutate the presence table directly.
create table public.player_presence (
  player_id uuid not null references public.players (id) on delete cascade,
  session_id uuid not null,
  last_seen_at timestamptz not null default now(),
  online_until timestamptz not null default (now() + interval '60 seconds'),
  primary key (player_id, session_id),
  constraint player_presence_window check (online_until >= last_seen_at)
);

create index player_presence_player_online_idx
  on public.player_presence (player_id, online_until desc);
create index player_presence_player_seen_idx
  on public.player_presence (player_id, last_seen_at);

alter table public.player_presence enable row level security;
revoke all on public.player_presence from public, anon, authenticated;
grant all on public.player_presence to service_role;

-- Only the trusted multiplayer Edge Function may renew or expire a presence
-- lease. Database time is authoritative; callers cannot choose last_seen_at.
create or replace function public.set_player_presence(
  p_player_id uuid,
  p_session_id uuid,
  p_online boolean
)
returns table (last_seen_at timestamptz, online_until timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_player_id is null or p_session_id is null or p_online is null then
    raise exception 'player, session, and online state are required' using errcode = '22023';
  end if;

  -- Remove abandoned per-tab records after 30 days while the player is active.
  delete from public.player_presence as stale
  where stale.player_id = p_player_id
    and stale.last_seen_at < now() - interval '30 days';

  return query
  insert into public.player_presence as presence (
    player_id, session_id, last_seen_at, online_until
  ) values (
    p_player_id,
    p_session_id,
    now(),
    case when p_online then now() + interval '60 seconds' else now() end
  )
  on conflict (player_id, session_id) do update
    set last_seen_at = now(),
        online_until = case when p_online then now() + interval '60 seconds' else now() end
  returning presence.last_seen_at, presence.online_until;
end;
$$;

revoke all on function public.set_player_presence(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_player_presence(uuid, uuid, boolean)
  to service_role;

-- The return shape expands to include presence; drop/recreate is required because
-- PostgreSQL cannot change a function's TABLE return type with CREATE OR REPLACE.
drop function public.get_public_players(text, integer);
create function public.get_public_players(
  p_query text default null,
  p_limit integer default 20
)
returns table (
  player_id uuid,
  handle text,
  display_name text,
  bio text,
  avatar_url text,
  online_now boolean,
  last_seen_at timestamptz,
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
    coalesce(bool_or(pp.online_until > statement_timestamp()), false),
    max(pp.last_seen_at) filter (
      where pp.last_seen_at >= statement_timestamp() - interval '30 days'
    ),
    case when p.show_balances then w.coins_balance else null end,
    case when p.show_balances then w.tokens_balance else null end
  from public.players as p
  left join public.player_wallets as w on w.player_id = p.id
  left join public.player_presence as pp on pp.player_id = p.id
  where p.profile_visibility = 'public'
    and (
      p_query is null
      or btrim(p_query) = ''
      or p.handle ilike '%' || left(btrim(p_query), 32) || '%'
      or p.display_name ilike '%' || left(btrim(p_query), 32) || '%'
    )
  group by
    p.id, p.handle, p.display_name, p.bio, p.avatar_url, p.show_balances,
    w.coins_balance, w.tokens_balance
  order by p.handle
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

revoke all on function public.get_public_players(text, integer) from public;
grant execute on function public.get_public_players(text, integer) to anon, authenticated;
