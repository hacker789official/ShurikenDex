-- Private, server-mediated social graph and direct messages.
-- Browser roles have no table privileges or policies; the trusted Edge Function
-- derives actor IDs from verified auth and invokes these RPCs with service_role.

create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.players (id) on delete cascade,
  recipient_id uuid not null references public.players (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint friend_requests_distinct_players check (requester_id <> recipient_id)
);

-- Only one active request in either direction for a pair.
create unique index friend_requests_one_pending_pair_uidx
  on public.friend_requests (least(requester_id, recipient_id), greatest(requester_id, recipient_id))
  where status = 'pending';
create index friend_requests_inbox_recent_idx
  on public.friend_requests (recipient_id, created_at desc, id desc)
  where status = 'pending';
create index friend_requests_outbox_recent_idx
  on public.friend_requests (requester_id, created_at desc, id desc)
  where status = 'pending';

create table public.friendships (
  player_low_id uuid not null references public.players (id) on delete cascade,
  player_high_id uuid not null references public.players (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint friendships_canonical_pair check (player_low_id < player_high_id),
  primary key (player_low_id, player_high_id)
);
create index friendships_high_recent_idx
  on public.friendships (player_high_id, created_at desc, player_low_id);
create index friendships_low_recent_idx
  on public.friendships (player_low_id, created_at desc, player_high_id);

create table public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.players (id) on delete cascade,
  recipient_id uuid not null references public.players (id) on delete cascade,
  message_text text not null,
  created_at timestamptz not null default now(),
  constraint direct_messages_distinct_players check (sender_id <> recipient_id),
  constraint direct_messages_text_valid check (
    char_length(btrim(message_text)) between 1 and 1000
    and message_text !~ '[[:cntrl:]]'
  )
);
create index direct_messages_conversation_recent_idx
  on public.direct_messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at desc, id desc);

alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.direct_messages enable row level security;
revoke all on public.friend_requests, public.friendships, public.direct_messages
  from public, anon, authenticated;
grant select, insert, update, delete on public.friend_requests, public.friendships, public.direct_messages
  to service_role;

create or replace function public.social_search_players(
  p_actor_id uuid,
  p_query text,
  p_limit integer default 20,
  p_before_handle text default null,
  p_before_player_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_players jsonb;
  v_next jsonb;
  v_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_query is null or char_length(btrim(p_query)) not between 2 and 32
     or p_limit is null or p_limit not between 1 and 50
     or ((p_before_handle is null) <> (p_before_player_id is null))
     or (p_before_handle is not null and char_length(p_before_handle) not between 3 and 20) then
    raise exception 'invalid social search input' using errcode = '22023';
  end if;

  with candidates as (
    select p.id as player_id, p.handle, p.display_name
    from public.players p
    where p.id <> p_actor_id
      and p.profile_visibility = 'public'
      and position(lower(btrim(p_query)) in lower(p.handle)) > 0
      and (p_before_handle is null or (lower(p.handle), p.id) > (lower(p_before_handle), p_before_player_id))
    order by lower(p.handle), p.id
    limit p_limit + 1
  ), visible as (
    select * from candidates order by lower(handle), player_id limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'player_id', player_id, 'handle', handle, 'display_name', display_name
         ) order by lower(handle), player_id), '[]'::jsonb),
         (select count(*) from candidates),
         case when (select count(*) from candidates) > p_limit then
           (select jsonb_build_object('handle', handle, 'player_id', player_id)
            from visible order by lower(handle) desc, player_id desc limit 1)
         else null end
    into v_players, v_count, v_next
  from visible;
  return jsonb_build_object('players', v_players, 'has_more', v_count > p_limit, 'next_cursor', v_next);
end;
$$;

create or replace function public.social_list_friends(
  p_actor_id uuid,
  p_limit integer default 20,
  p_before_created_at timestamptz default null,
  p_before_player_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_friends jsonb;
  v_next jsonb;
  v_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_limit is null or p_limit not between 1 and 50
     or ((p_before_created_at is null) <> (p_before_player_id is null)) then
    raise exception 'invalid friend list input' using errcode = '22023';
  end if;

  with candidates as (
    select case when f.player_low_id = p_actor_id then f.player_high_id else f.player_low_id end as player_id,
           f.created_at, p.handle, p.display_name
    from public.friendships f
    join public.players p on p.id = case when f.player_low_id = p_actor_id then f.player_high_id else f.player_low_id end
    where p_actor_id in (f.player_low_id, f.player_high_id)
      and (p_before_created_at is null or (f.created_at, case when f.player_low_id = p_actor_id then f.player_high_id else f.player_low_id end) < (p_before_created_at, p_before_player_id))
    order by f.created_at desc, player_id desc
    limit p_limit + 1
  ), visible as (
    select * from candidates order by created_at desc, player_id desc limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'player_id', player_id, 'handle', handle, 'display_name', display_name, 'created_at', created_at
         ) order by created_at desc, player_id desc), '[]'::jsonb),
         (select count(*) from candidates),
         case when (select count(*) from candidates) > p_limit then
           (select jsonb_build_object('created_at', created_at, 'player_id', player_id)
            from visible order by created_at asc, player_id asc limit 1)
         else null end
    into v_friends, v_count, v_next
  from visible;
  return jsonb_build_object('friends', v_friends, 'has_more', v_count > p_limit, 'next_cursor', v_next);
end;
$$;

create or replace function public.social_list_friend_requests(
  p_actor_id uuid,
  p_direction text,
  p_limit integer default 20,
  p_before_created_at timestamptz default null,
  p_before_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_requests jsonb;
  v_next jsonb;
  v_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_direction is null or p_direction not in ('inbox', 'outbox')
     or p_limit is null or p_limit not between 1 and 50
     or ((p_before_created_at is null) <> (p_before_request_id is null)) then
    raise exception 'invalid friend request list input' using errcode = '22023';
  end if;

  with candidates as (
    select r.id as request_id, r.requester_id, r.recipient_id, r.created_at,
           case when p_direction = 'inbox' then r.requester_id else r.recipient_id end as other_player_id,
           p.handle, p.display_name
    from public.friend_requests r
    join public.players p on p.id = case when p_direction = 'inbox' then r.requester_id else r.recipient_id end
    where r.status = 'pending'
      and ((p_direction = 'inbox' and r.recipient_id = p_actor_id)
        or (p_direction = 'outbox' and r.requester_id = p_actor_id))
      and (p_before_created_at is null or (r.created_at, r.id) < (p_before_created_at, p_before_request_id))
    order by r.created_at desc, r.id desc
    limit p_limit + 1
  ), visible as (
    select * from candidates order by created_at desc, request_id desc limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'request_id', request_id, 'requester_id', requester_id,
           'recipient_id', recipient_id, 'other_player_id', other_player_id,
           'handle', handle, 'display_name', display_name, 'created_at', created_at
         ) order by created_at desc, request_id desc), '[]'::jsonb),
         (select count(*) from candidates),
         case when (select count(*) from candidates) > p_limit then
           (select jsonb_build_object('created_at', created_at, 'request_id', request_id)
            from visible order by created_at asc, request_id asc limit 1)
         else null end
    into v_requests, v_count, v_next
  from visible;
  return jsonb_build_object('requests', v_requests, 'has_more', v_count > p_limit, 'next_cursor', v_next);
end;
$$;

create or replace function public.social_create_friend_request(
  p_actor_id uuid,
  p_target_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.friend_requests;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_target_id is null or p_actor_id = p_target_id then
    raise exception 'invalid friend request input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.players p where p.id = p_target_id and p.profile_visibility = 'public') then
    raise exception 'target player is not available' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.friendships f
    where f.player_low_id = least(p_actor_id, p_target_id)
      and f.player_high_id = greatest(p_actor_id, p_target_id)
  ) then
    raise exception 'players are already friends' using errcode = '23505';
  end if;
  insert into public.friend_requests (requester_id, recipient_id)
  values (p_actor_id, p_target_id)
  returning * into v_request;
  return jsonb_build_object(
    'request_id', v_request.id, 'requester_id', v_request.requester_id,
    'recipient_id', v_request.recipient_id, 'status', v_request.status,
    'created_at', v_request.created_at
  );
end;
$$;

create or replace function public.social_respond_friend_request(
  p_actor_id uuid,
  p_request_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.friend_requests;
  v_low uuid;
  v_high uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_request_id is null or p_decision is null or p_decision not in ('accept', 'decline') then
    raise exception 'invalid friend request response' using errcode = '22023';
  end if;
  select * into v_request from public.friend_requests where id = p_request_id for update;
  if not found then
    raise exception 'friend request not found' using errcode = 'P0002';
  end if;
  if v_request.recipient_id <> p_actor_id then
    raise exception 'only the recipient may respond' using errcode = '42501';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'friend request is no longer pending' using errcode = '55000';
  end if;
  if p_decision = 'accept' then
    v_low := least(v_request.requester_id, v_request.recipient_id);
    v_high := greatest(v_request.requester_id, v_request.recipient_id);
    insert into public.friendships (player_low_id, player_high_id)
    values (v_low, v_high)
    on conflict (player_low_id, player_high_id) do nothing;
    update public.friend_requests set status = 'accepted', responded_at = now()
    where id = p_request_id returning * into v_request;
  else
    update public.friend_requests set status = 'declined', responded_at = now()
    where id = p_request_id returning * into v_request;
  end if;
  return jsonb_build_object(
    'request_id', v_request.id, 'requester_id', v_request.requester_id,
    'recipient_id', v_request.recipient_id, 'status', v_request.status,
    'responded_at', v_request.responded_at,
    'friendship', case when p_decision = 'accept' then jsonb_build_object(
      'player_low_id', v_low, 'player_high_id', v_high
    ) else null end
  );
end;
$$;

create or replace function public.social_remove_friend(
  p_actor_id uuid,
  p_other_player_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_friends integer;
  v_deleted_requests integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_other_player_id is null or p_actor_id = p_other_player_id then
    raise exception 'invalid remove input' using errcode = '22023';
  end if;
  delete from public.friendships
  where player_low_id = least(p_actor_id, p_other_player_id)
    and player_high_id = greatest(p_actor_id, p_other_player_id);
  get diagnostics v_deleted_friends = row_count;
  delete from public.friend_requests
  where status = 'pending'
    and ((requester_id = p_actor_id and recipient_id = p_other_player_id)
      or (requester_id = p_other_player_id and recipient_id = p_actor_id));
  get diagnostics v_deleted_requests = row_count;
  return jsonb_build_object(
    'removed_friendship', v_deleted_friends > 0,
    'removed_pending_requests', v_deleted_requests
  );
end;
$$;

create or replace function public.social_send_direct_message(
  p_actor_id uuid,
  p_recipient_id uuid,
  p_message_text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.direct_messages;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_recipient_id is null or p_actor_id = p_recipient_id
     or p_message_text is null or char_length(btrim(p_message_text)) not between 1 and 1000
     or p_message_text ~ '[[:cntrl:]]' then
    raise exception 'invalid message text or recipient' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.player_low_id = least(p_actor_id, p_recipient_id)
      and f.player_high_id = greatest(p_actor_id, p_recipient_id)
  ) then
    raise exception 'messages require an accepted friendship' using errcode = '42501';
  end if;
  insert into public.direct_messages (sender_id, recipient_id, message_text)
  values (p_actor_id, p_recipient_id, btrim(p_message_text))
  returning * into v_message;
  return jsonb_build_object(
    'message_id', v_message.id, 'sender_id', v_message.sender_id,
    'recipient_id', v_message.recipient_id, 'text', v_message.message_text,
    'created_at', v_message.created_at
  );
end;
$$;

create or replace function public.social_list_direct_messages(
  p_actor_id uuid,
  p_other_player_id uuid,
  p_limit integer default 30,
  p_before_created_at timestamptz default null,
  p_before_message_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_messages jsonb;
  v_next jsonb;
  v_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_actor_id is null or p_other_player_id is null or p_actor_id = p_other_player_id
     or p_limit is null or p_limit not between 1 and 50
     or ((p_before_created_at is null) <> (p_before_message_id is null)) then
    raise exception 'invalid message list input' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.friendships f
    where f.player_low_id = least(p_actor_id, p_other_player_id)
      and f.player_high_id = greatest(p_actor_id, p_other_player_id)
  ) then
    raise exception 'messages require an accepted friendship' using errcode = '42501';
  end if;

  with candidates as (
    select m.id as message_id, m.sender_id, m.recipient_id, m.message_text as text, m.created_at
    from public.direct_messages m
    where ((m.sender_id = p_actor_id and m.recipient_id = p_other_player_id)
        or (m.sender_id = p_other_player_id and m.recipient_id = p_actor_id))
      and (p_before_created_at is null or (m.created_at, m.id) < (p_before_created_at, p_before_message_id))
    order by m.created_at desc, m.id desc
    limit p_limit + 1
  ), visible as (
    select * from candidates order by created_at desc, message_id desc limit p_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'message_id', message_id, 'sender_id', sender_id,
           'recipient_id', recipient_id, 'text', text, 'created_at', created_at
         ) order by created_at desc, message_id desc), '[]'::jsonb),
         (select count(*) from candidates),
         case when (select count(*) from candidates) > p_limit then
           (select jsonb_build_object('created_at', created_at, 'message_id', message_id)
            from visible order by created_at asc, message_id asc limit 1)
         else null end
    into v_messages, v_count, v_next
  from visible;
  return jsonb_build_object('messages', v_messages, 'has_more', v_count > p_limit, 'next_cursor', v_next);
end;
$$;

revoke all on function public.social_search_players(uuid, text, integer, text, uuid) from public, anon, authenticated;
revoke all on function public.social_list_friends(uuid, integer, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.social_list_friend_requests(uuid, text, integer, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.social_create_friend_request(uuid, uuid) from public, anon, authenticated;
revoke all on function public.social_respond_friend_request(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.social_remove_friend(uuid, uuid) from public, anon, authenticated;
revoke all on function public.social_send_direct_message(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.social_list_direct_messages(uuid, uuid, integer, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.social_search_players(uuid, text, integer, text, uuid) to service_role;
grant execute on function public.social_list_friends(uuid, integer, timestamptz, uuid) to service_role;
grant execute on function public.social_list_friend_requests(uuid, text, integer, timestamptz, uuid) to service_role;
grant execute on function public.social_create_friend_request(uuid, uuid) to service_role;
grant execute on function public.social_respond_friend_request(uuid, uuid, text) to service_role;
grant execute on function public.social_remove_friend(uuid, uuid) to service_role;
grant execute on function public.social_send_direct_message(uuid, uuid, text) to service_role;
grant execute on function public.social_list_direct_messages(uuid, uuid, integer, timestamptz, uuid) to service_role;
