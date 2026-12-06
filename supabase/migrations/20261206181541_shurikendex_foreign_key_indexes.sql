-- Cover foreign-key lookups identified by Supabase's performance advisor.
create index if not exists battle_challenges_battle_id_idx
  on public.battle_challenges (battle_id);

create index if not exists battles_current_turn_player_id_idx
  on public.battles (current_turn_player_id);

create index if not exists battles_winner_id_idx
  on public.battles (winner_id);

create index if not exists wallet_ledger_battle_id_idx
  on public.wallet_ledger (battle_id);
