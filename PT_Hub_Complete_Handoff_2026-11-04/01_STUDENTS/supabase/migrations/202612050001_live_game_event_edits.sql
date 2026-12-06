-- Several devices can record the same Live Game. Their entries merge by id under
-- the shared row lock, a coach can edit or remove one entry with a revision check,
-- and coach-owned box score fields never come from a courtside sync.

create or replace function public.pt_hub_live_event_points(p_event jsonb)
returns integer
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case p_event->>'type' when 'TWO_M' then 2 when 'THREE_M' then 3 when 'FT_M' then 1 else 0 end
$$;

-- An entry's revision is a whole number from 0 to 1000000, the same range the edge function
-- accepts. Anything else counts as 0, so a bad stored value cannot break a merge or an edit.
create or replace function public.pt_hub_live_event_rev(p_event jsonb)
returns integer
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case
    when jsonb_typeof(p_event->'rev') = 'number'
      and (p_event->>'rev')::numeric between 0 and 1000000
      and (p_event->>'rev')::numeric = trunc((p_event->>'rev')::numeric)
    then (p_event->>'rev')::numeric::integer
    else 0
  end
$$;

create or replace function public.pt_hub_merge_live_game(p_game jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_record_id constant uuid := '00000000-0000-0000-0000-000000000001';
  v_coach_keys constant text[] := array['playerStats', 'opponentPlayerStats', 'statsImport', 'starters'];
  v_merged_keys constant text[] := array['id', 'events', 'deletedEventIds', 'opponentPlayers', 'deletedOpponentPlayerIds', 'final', 'played', 'scheduleEditedAt'];
  -- A real game stays far below this. Removal lists have no cap of their own: they only
  -- hold ids the stored game had, and the payload size limit bounds them.
  v_max_opponents constant integer := 50;
  v_payload jsonb;
  v_games jsonb;
  v_existing jsonb;
  v_game_id text;
  v_game jsonb;
  v_old_events jsonb;
  v_new_events jsonb;
  v_winners jsonb;
  v_events jsonb;
  v_old_ids text[];
  v_incoming_deleted jsonb;
  v_incoming_removed jsonb;
  v_removed_now jsonb;
  v_deleted jsonb;
  v_deleted_opponents jsonb;
  v_opponents jsonb;
  v_left_off text[];
  v_old_pt_points numeric;
  v_old_opponent_points numeric;
  v_new_pt_points numeric;
  v_new_opponent_points numeric;
  v_base_pt numeric;
  v_base_opponent numeric;
  v_last_reset integer;
  v_updated_at timestamptz;
begin
  if p_game is null
     or jsonb_typeof(p_game) <> 'object'
     or p_game->>'scheduleId' is null
     or p_game->>'id' is null then
    raise exception 'Invalid Live Game merge payload';
  end if;

  select payload into v_payload
  from public.pt_schedule_records
  where id = v_record_id
  for update;

  if not found then
    raise exception 'Shared schedule is not configured';
  end if;
  v_updated_at := clock_timestamp();

  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_payload->'schedule', '[]'::jsonb)) as item(value)
    where item.value->>'id' = p_game->>'scheduleId'
  ) then
    raise exception 'Game is not on the shared schedule';
  end if;

  v_games := coalesce(v_payload->'games', '[]'::jsonb);
  if exists (
    select 1 from jsonb_array_elements(v_games) as item(value)
    where item.value->>'id' = p_game->>'id'
      and item.value->>'scheduleId' is distinct from p_game->>'scheduleId'
  ) then
    raise exception 'Game record does not match the scheduled game';
  end if;

  -- Two devices that started the same game before either synced hold different
  -- game ids. The first id stored for a schedule entry wins and the other merges into it.
  select item.value into v_existing
  from jsonb_array_elements(v_games) with ordinality as item(value, ordinal)
  where item.value->>'scheduleId' = p_game->>'scheduleId'
  order by item.ordinal
  limit 1;
  v_game_id := coalesce(v_existing->>'id', p_game->>'id');

  v_old_events := case when jsonb_typeof(v_existing->'events') = 'array' then v_existing->'events' else '[]'::jsonb end;

  v_old_ids := array(
    select event.value->>'id' from jsonb_array_elements(v_old_events) as event(value)
    where jsonb_typeof(event.value) = 'object' and event.value->>'id' is not null);
  v_incoming_deleted := case when jsonb_typeof(p_game->'deletedEventIds') = 'array' then p_game->'deletedEventIds' else '[]'::jsonb end;
  v_incoming_removed := case when jsonb_typeof(p_game->'deletedOpponentPlayerIds') = 'array' then p_game->'deletedOpponentPlayerIds' else '[]'::jsonb end;

  -- Removals are stored only for what the stored game holds: a player on its roster or named
  -- by one of its entries. A removal of anything else still applies to this request's own
  -- roster and entries but leaves no record, so an anonymous sync cannot fill the game with
  -- removals, and no cap on stored removals can lock a device out of undo.
  select coalesce(jsonb_agg(to_jsonb(removed.id) order by removed.id), '[]'::jsonb)
  into v_deleted_opponents
  from (
    select distinct source.id
    from (
      select jsonb_array_elements_text(case when jsonb_typeof(v_existing->'deletedOpponentPlayerIds') = 'array' then v_existing->'deletedOpponentPlayerIds' else '[]'::jsonb end) as id
      union all
      select incoming.id
      from jsonb_array_elements_text(v_incoming_removed) as incoming(id)
      where exists (
        select 1
        from jsonb_array_elements(case when jsonb_typeof(v_existing->'opponentPlayers') = 'array' then v_existing->'opponentPlayers' else '[]'::jsonb end) as player(value)
        where jsonb_typeof(player.value) = 'object' and player.value->>'id' = incoming.id
      ) or exists (
        select 1 from jsonb_array_elements(v_old_events) as event(value)
        where event.value->>'team' = 'opponent' and event.value->>'playerId' = incoming.id
      )
    ) as source
    where source.id is not null
  ) as removed;
  v_removed_now := v_deleted_opponents || v_incoming_removed;

  -- Opponent roster: union by id, stored players first, minus every removed id. Past the cap,
  -- new players are left off instead of refusing the sync; removing a player makes room.
  select coalesce(jsonb_agg(ranked.player order by ranked.src, ranked.ordinal), '[]'::jsonb)
  into v_opponents
  from (
    select candidate.player, candidate.src, candidate.ordinal,
      row_number() over (order by candidate.src, candidate.ordinal) as position
    from (
      select distinct on (source.player->>'id') source.player, source.src, source.ordinal
      from (
        select item.value as player, 0 as src, item.ordinal
        from jsonb_array_elements(case when jsonb_typeof(v_existing->'opponentPlayers') = 'array' then v_existing->'opponentPlayers' else '[]'::jsonb end) with ordinality as item(value, ordinal)
        union all
        select item.value, 1, item.ordinal
        from jsonb_array_elements(case when jsonb_typeof(p_game->'opponentPlayers') = 'array' then p_game->'opponentPlayers' else '[]'::jsonb end) with ordinality as item(value, ordinal)
      ) as source
      where jsonb_typeof(source.player) = 'object'
        and source.player->>'id' is not null
        and not (v_removed_now ? (source.player->>'id'))
      order by source.player->>'id', source.src, source.ordinal
    ) as candidate
  ) as ranked
  where ranked.src = 0 or ranked.position <= v_max_opponents;

  -- New players the cap left off. Their new entries are left off too, with no tombstone, so the
  -- stored game never holds an entry for a player missing from its roster; after a removal makes
  -- room, the device's next sync adds both.
  v_left_off := array(
    select item.value->>'id'
    from jsonb_array_elements(case when jsonb_typeof(p_game->'opponentPlayers') = 'array' then p_game->'opponentPlayers' else '[]'::jsonb end) as item(value)
    where jsonb_typeof(item.value) = 'object'
      and item.value->>'id' is not null
      and not (v_removed_now ? (item.value->>'id'))
      and not exists (select 1 from jsonb_array_elements(v_opponents) as kept(value) where kept.value->>'id' = item.value->>'id'));

  -- Revision fields belong to the server. A device cannot raise its copy above a coach edit.
  select coalesce(jsonb_agg(item.value - array['rev', 'editedAt', 'original'] order by item.ordinal), '[]'::jsonb)
  into v_new_events
  from jsonb_array_elements(case when jsonb_typeof(p_game->'events') = 'array' then p_game->'events' else '[]'::jsonb end) with ordinality as item(value, ordinal)
  where jsonb_typeof(item.value) = 'object';

  -- One copy per id. The higher revision wins, and the stored copy wins a tie,
  -- so a resend can add entries but never rewrite one.
  select coalesce(jsonb_agg(candidate.event), '[]'::jsonb)
  into v_winners
  from (
    select distinct on (source.event->>'id') source.event
    from (
      select item.value as event, 0 as src, item.ordinal
      from jsonb_array_elements(v_old_events) with ordinality as item(value, ordinal)
      union all
      select item.value, 1, item.ordinal
      from jsonb_array_elements(v_new_events) with ordinality as item(value, ordinal)
    ) as source
    where jsonb_typeof(source.event) = 'object'
      and source.event->>'id' is not null
    order by source.event->>'id', public.pt_hub_live_event_rev(source.event) desc, source.src, source.ordinal desc
  ) as candidate;

  -- Tombstones: undo from any device, plus every entry of a removed opponent player, judged
  -- on the winning copy so a stale resend cannot remove an entry a coach moved to someone else.
  -- Like removed players, a tombstone is stored only for an entry the stored game holds.
  select coalesce(jsonb_agg(to_jsonb(removed.id) order by removed.id), '[]'::jsonb)
  into v_deleted
  from (
    select distinct source.id
    from (
      select jsonb_array_elements_text(case when jsonb_typeof(v_existing->'deletedEventIds') = 'array' then v_existing->'deletedEventIds' else '[]'::jsonb end) as id
      union all
      select incoming.id
      from jsonb_array_elements_text(v_incoming_deleted) as incoming(id)
      where incoming.id = any(v_old_ids)
      union all
      select winner.value->>'id'
      from jsonb_array_elements(v_winners) as winner(value)
      where winner.value->>'team' = 'opponent'
        and winner.value->>'id' = any(v_old_ids)
        and v_removed_now ? (winner.value->>'playerId')
    ) as source
    where source.id is not null
  ) as removed;

  select coalesce(jsonb_agg(winner.value order by winner.value->>'recordedAt', winner.value->>'id'), '[]'::jsonb)
  into v_events
  from jsonb_array_elements(v_winners) as winner(value)
  where not (v_deleted ? (winner.value->>'id'))
    and not (v_incoming_deleted ? (winner.value->>'id'))
    and not coalesce(winner.value->>'team' = 'opponent' and v_removed_now ? (winner.value->>'playerId'), false)
    and not coalesce(winner.value->>'team' = 'opponent'
      and not (winner.value->>'id' = any(v_old_ids))
      and winner.value->>'playerId' = any(v_left_off), false);

  if jsonb_array_length(v_events) > 2000 then
    raise exception 'Live Game has too many events';
  end if;

  select coalesce(max(item.ordinal), 0)
  into v_last_reset
  from jsonb_array_elements(v_events) with ordinality as item(value, ordinal)
  where item.value->>'type' = 'RESET_SCORE';

  select
    coalesce(sum(case when event.value->>'team' = 'pt' then public.pt_hub_live_event_points(event.value) else 0 end), 0),
    coalesce(sum(case when event.value->>'team' = 'opponent' then public.pt_hub_live_event_points(event.value) else 0 end), 0)
  into v_old_pt_points, v_old_opponent_points
  from jsonb_array_elements(v_old_events) as event(value);

  select
    coalesce(sum(case when event.value->>'team' = 'pt' then public.pt_hub_live_event_points(event.value) else 0 end), 0),
    coalesce(sum(case when event.value->>'team' = 'opponent' then public.pt_hub_live_event_points(event.value) else 0 end), 0)
  into v_new_pt_points, v_new_opponent_points
  from jsonb_array_elements(v_new_events) as event(value);

  -- The score is a base plus the points of the merged entries. The stored game
  -- fixes the base once it exists, so stale device scores cannot move it.
  if v_last_reset > 0 then
    v_base_pt := 0;
  elsif not exists (select 1 from jsonb_array_elements(v_old_events) as event(value) where event.value->>'type' = 'RESET_SCORE')
        and jsonb_typeof(v_existing->'teamScore') = 'number' then
    v_base_pt := greatest(0, (v_existing->>'teamScore')::numeric - v_old_pt_points);
  else
    v_base_pt := greatest(0, case when jsonb_typeof(p_game->'teamScore') = 'number' then (p_game->>'teamScore')::numeric else 0 end - v_new_pt_points);
  end if;
  if v_last_reset > 0 then
    v_base_opponent := 0;
  elsif not exists (select 1 from jsonb_array_elements(v_old_events) as event(value) where event.value->>'type' = 'RESET_SCORE')
        and (jsonb_typeof(v_existing->'opponentScore') = 'number' or jsonb_typeof(v_existing->'oppScore') = 'number') then
    v_base_opponent := greatest(0, coalesce(
      case when jsonb_typeof(v_existing->'opponentScore') = 'number' then (v_existing->>'opponentScore')::numeric end,
      (v_existing->>'oppScore')::numeric) - v_old_opponent_points);
  else
    v_base_opponent := greatest(0, coalesce(
      case when jsonb_typeof(p_game->'opponentScore') = 'number' then (p_game->>'opponentScore')::numeric end,
      case when jsonb_typeof(p_game->'oppScore') = 'number' then (p_game->>'oppScore')::numeric end,
      0) - v_new_opponent_points);
  end if;

  v_game := coalesce(v_existing, '{}'::jsonb)
    || (p_game - v_coach_keys - v_merged_keys)
    || jsonb_build_object(
      'id', v_game_id,
      'events', v_events,
      'deletedEventIds', v_deleted,
      'teamScore', v_base_pt + coalesce((
        select sum(public.pt_hub_live_event_points(event.value))
        from jsonb_array_elements(v_events) with ordinality as event(value, ordinal)
        where event.ordinal > v_last_reset and event.value->>'team' = 'pt'
      ), 0),
      'opponentScore', v_base_opponent + coalesce((
        select sum(public.pt_hub_live_event_points(event.value))
        from jsonb_array_elements(v_events) with ordinality as event(value, ordinal)
        where event.ordinal > v_last_reset and event.value->>'team' = 'opponent'
      ), 0),
      'updatedAt', v_updated_at
    );
  v_game := jsonb_set(v_game, '{oppScore}', v_game->'opponentScore', true);

  if jsonb_typeof(v_existing->'opponentPlayers') = 'array'
     or jsonb_typeof(p_game->'opponentPlayers') = 'array'
     or jsonb_array_length(v_deleted_opponents) > 0 then
    v_game := v_game || jsonb_build_object('opponentPlayers', v_opponents);
  end if;
  -- opponentPlayerStats belongs to the coach and is left as stored. Pages hide the rows of
  -- removed opponents when they render the box score.
  if jsonb_array_length(v_deleted_opponents) > 0 then
    v_game := v_game || jsonb_build_object('deletedOpponentPlayerIds', v_deleted_opponents);
  end if;

  -- Courtside sync can finish or start a game but never reopen one.
  if v_existing ? 'final' or p_game ? 'final' then
    v_game := v_game || jsonb_build_object('final',
      coalesce(v_existing->'final' = 'true'::jsonb, false) or coalesce(p_game->'final' = 'true'::jsonb, false));
  end if;
  if v_existing ? 'played' or p_game ? 'played' then
    v_game := v_game || jsonb_build_object('played',
      coalesce(v_existing->'played' = 'true'::jsonb, false) or coalesce(p_game->'played' = 'true'::jsonb, false));
  end if;

  if v_existing is null then
    v_games := v_games || jsonb_build_array(v_game);
  else
    select coalesce(jsonb_agg(
      case when item.value->>'id' = v_game_id then v_game else item.value end
      order by item.ordinal
    ), '[]'::jsonb)
    into v_games
    from jsonb_array_elements(v_games) with ordinality as item(value, ordinal);
  end if;

  v_payload := jsonb_set(v_payload, '{games}', v_games, true);
  if octet_length(v_payload::text) > 1000000 then
    raise exception 'Schedule is too large';
  end if;
  update public.pt_schedule_records
  set payload = v_payload, updated_at = v_updated_at
  where id = v_record_id;

  return v_game;
end;
$$;

-- Coach edit or removal of one Live Game entry. p_expected_rev is the revision the
-- coach was looking at; a newer edit from another device refuses the write.
create or replace function public.pt_hub_edit_live_game_event(
  p_schedule_id uuid,
  p_game_id uuid,
  p_event_id uuid,
  p_expected_rev integer,
  p_patch jsonb,
  p_delete boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_record_id constant uuid := '00000000-0000-0000-0000-000000000001';
  v_allowed_keys constant text[] := array['playerId', 'type', 'label', 'playerName', 'x', 'y', 'fastBreak', 'inPaint'];
  v_allowed_types constant text[] := array['TWO_M', 'TWO_X', 'THREE_M', 'THREE_X', 'FT_M', 'FT_X', 'DRAW_FOUL', 'OREB', 'DREB', 'AST', 'TO', 'STL', 'BLK', 'FOUL'];
  v_payload jsonb;
  v_games jsonb;
  v_game jsonb;
  v_events jsonb;
  v_old jsonb;
  v_new jsonb;
  v_patch jsonb;
  v_ordinal integer;
  v_last_reset integer;
  v_delta integer;
  v_team text;
  v_current numeric;
  v_score numeric;
  v_now timestamptz;
begin
  if p_schedule_id is null or p_game_id is null or p_event_id is null
     or p_expected_rev is null or p_expected_rev < 0 then
    raise exception 'Invalid Live Game entry edit';
  end if;

  select payload into v_payload
  from public.pt_schedule_records
  where id = v_record_id
  for update;

  if not found then
    raise exception 'Shared schedule is not configured';
  end if;
  v_now := clock_timestamp();

  v_games := coalesce(v_payload->'games', '[]'::jsonb);
  select item.value into v_game
  from jsonb_array_elements(v_games) as item(value)
  where item.value->>'id' = p_game_id::text
    and item.value->>'scheduleId' = p_schedule_id::text
  limit 1;
  if v_game is null then
    raise exception 'Game record was not found';
  end if;

  v_events := case when jsonb_typeof(v_game->'events') = 'array' then v_game->'events' else '[]'::jsonb end;
  select item.value, item.ordinal::integer into v_old, v_ordinal
  from jsonb_array_elements(v_events) with ordinality as item(value, ordinal)
  where item.value->>'id' = p_event_id::text
  order by item.ordinal
  limit 1;

  if v_old is null
     or (jsonb_typeof(v_game->'deletedEventIds') = 'array' and v_game->'deletedEventIds' ? p_event_id::text) then
    raise exception 'PTHUB_ENTRY_GONE';
  end if;
  if public.pt_hub_live_event_rev(v_old) <> p_expected_rev then
    raise exception 'PTHUB_ENTRY_CHANGED';
  end if;
  v_team := v_old->>'team';
  if v_team not in ('pt', 'opponent') or coalesce(v_old->>'type', '') like 'RESET%' then
    raise exception 'Invalid Live Game entry edit';
  end if;

  if p_delete then
    v_new := null;
    v_events := v_events - (v_ordinal - 1);
    v_game := v_game || jsonb_build_object('deletedEventIds', coalesce((
      select jsonb_agg(to_jsonb(removed.id) order by removed.id)
      from (
        select distinct source.id
        from (
          select jsonb_array_elements_text(case when jsonb_typeof(v_game->'deletedEventIds') = 'array' then v_game->'deletedEventIds' else '[]'::jsonb end) as id
          union all
          select p_event_id::text
        ) as source
      ) as removed
    ), '[]'::jsonb));
  else
    if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
      raise exception 'Invalid Live Game entry edit';
    end if;
    select coalesce(jsonb_object_agg(item.key, item.value), '{}'::jsonb)
    into v_patch
    from jsonb_each(p_patch) as item(key, value)
    where item.key = any(v_allowed_keys);
    if v_patch = '{}'::jsonb
       or (v_patch ? 'type' and not (v_patch->>'type' = any(v_allowed_types))) then
      raise exception 'Invalid Live Game entry edit';
    end if;
    -- Checked under the lock: another device may have removed the player after the page loaded.
    if v_team = 'opponent' and v_patch ? 'playerId'
       and v_patch->>'playerId' is distinct from v_old->>'playerId'
       and jsonb_typeof(v_game->'deletedOpponentPlayerIds') = 'array'
       and v_game->'deletedOpponentPlayerIds' ? (v_patch->>'playerId') then
      raise exception 'PTHUB_OPPONENT_REMOVED';
    end if;
    -- recordedAt, team, and id never change. The first pre-edit copy is kept as original.
    v_new := v_old || v_patch || jsonb_build_object(
      'rev', public.pt_hub_live_event_rev(v_old) + 1,
      'editedAt', v_now,
      'original', coalesce(v_old->'original', v_old - array['rev', 'editedAt', 'original', 'scoreBefore'])
    );
    v_events := jsonb_set(v_events, array[(v_ordinal - 1)::text], v_new);
  end if;

  -- Keep score == base + entry points, so the next merge derives the same base.
  select coalesce(max(item.ordinal), 0)
  into v_last_reset
  from jsonb_array_elements(case when jsonb_typeof(v_game->'events') = 'array' then v_game->'events' else '[]'::jsonb end) with ordinality as item(value, ordinal)
  where item.value->>'type' = 'RESET_SCORE';
  v_delta := case when v_ordinal > v_last_reset
    then coalesce(public.pt_hub_live_event_points(v_new), 0) - public.pt_hub_live_event_points(v_old)
    else 0 end;

  if v_team = 'pt' then
    v_current := case when jsonb_typeof(v_game->'teamScore') = 'number' then (v_game->>'teamScore')::numeric end;
  else
    v_current := coalesce(
      case when jsonb_typeof(v_game->'opponentScore') = 'number' then (v_game->>'opponentScore')::numeric end,
      case when jsonb_typeof(v_game->'oppScore') = 'number' then (v_game->>'oppScore')::numeric end);
  end if;
  if v_current is not null then
    v_score := greatest(0, v_current + v_delta);
  else
    select coalesce(sum(public.pt_hub_live_event_points(item.value)), 0)
    into v_score
    from jsonb_array_elements(v_events) with ordinality as item(value, ordinal)
    where item.value->>'team' = v_team
      and item.ordinal > (
        select coalesce(max(reset.ordinal), 0)
        from jsonb_array_elements(v_events) with ordinality as reset(value, ordinal)
        where reset.value->>'type' = 'RESET_SCORE');
  end if;

  v_game := v_game || jsonb_build_object('events', v_events, 'updatedAt', v_now);
  if v_team = 'pt' then
    v_game := v_game || jsonb_build_object('teamScore', v_score);
  else
    v_game := v_game || jsonb_build_object('opponentScore', v_score);
    if v_game ? 'oppScore' then
      v_game := v_game || jsonb_build_object('oppScore', v_score);
    end if;
  end if;

  select coalesce(jsonb_agg(
    case when item.value->>'id' = p_game_id::text then v_game else item.value end
    order by item.ordinal
  ), '[]'::jsonb)
  into v_games
  from jsonb_array_elements(v_games) with ordinality as item(value, ordinal);

  v_payload := jsonb_set(v_payload, '{games}', v_games, true);
  if octet_length(v_payload::text) > 1000000 then
    raise exception 'Schedule is too large';
  end if;
  update public.pt_schedule_records
  set payload = v_payload, updated_at = v_now
  where id = v_record_id;

  return v_game;
end;
$$;

-- A timestamp written by a page or by this database, or null when the text is not one.
-- Special inputs such as 'now' and 'infinity' are not timestamps here.
create or replace function public.pt_hub_try_timestamptz(p_value text)
returns timestamptz
language plpgsql
stable
set search_path = pg_catalog, public
as $$
begin
  if p_value is null or p_value !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}' then
    return null;
  end if;
  return p_value::timestamptz;
exception when others then
  return null;
end;
$$;

-- Player rows from a new Hudl import, with every stored coach correction made after that
-- import laid back on top. A correction older than the import stays only if the page
-- chose to keep it, in which case the import already carries it.
create or replace function public.pt_hub_keep_newer_overrides(p_incoming jsonb, p_stored jsonb, p_since timestamptz)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_rows jsonb := case when jsonb_typeof(p_incoming) = 'array' then p_incoming else '[]'::jsonb end;
  v_stored_row jsonb;
  v_row jsonb;
  v_index integer;
  v_key text;
  v_at timestamptz;
  v_overrides jsonb;
  v_times jsonb;
begin
  for v_stored_row in
    select item.value from jsonb_array_elements(case when jsonb_typeof(p_stored) = 'array' then p_stored else '[]'::jsonb end) as item(value)
    where jsonb_typeof(item.value) = 'object' and jsonb_typeof(item.value->'manualOverrides') = 'object'
  loop
    select item.value, item.ordinal::integer - 1 into v_row, v_index
    from jsonb_array_elements(v_rows) with ordinality as item(value, ordinal)
    where jsonb_typeof(item.value) = 'object' and item.value->>'playerId' = v_stored_row->>'playerId'
    limit 1;
    if v_row is null then
      v_row := jsonb_build_object('playerId', v_stored_row->'playerId');
      v_index := null;
    end if;
    v_overrides := case when jsonb_typeof(v_row->'manualOverrides') = 'object' then v_row->'manualOverrides' else '{}'::jsonb end;
    v_times := case when jsonb_typeof(v_row->'manualOverrideAt') = 'object' then v_row->'manualOverrideAt' else '{}'::jsonb end;
    for v_key in select jsonb_object_keys(v_stored_row->'manualOverrides') loop
      v_at := public.pt_hub_try_timestamptz(v_stored_row->'manualOverrideAt'->>v_key);
      if v_at is not null and (p_since is null or v_at > p_since)
         and (public.pt_hub_try_timestamptz(v_times->>v_key) is null or public.pt_hub_try_timestamptz(v_times->>v_key) < v_at) then
        v_overrides := jsonb_set(v_overrides, array[v_key], v_stored_row->'manualOverrides'->v_key, true);
        v_times := jsonb_set(v_times, array[v_key], v_stored_row->'manualOverrideAt'->v_key, true);
      end if;
    end loop;
    if v_overrides <> '{}'::jsonb then
      v_row := v_row || jsonb_build_object('manualOverrides', v_overrides, 'manualOverrideAt', v_times);
      if v_index is null then
        v_rows := v_rows || jsonb_build_array(v_row);
      else
        v_rows := jsonb_set(v_rows, array[v_index::text], v_row);
      end if;
    end if;
    v_row := null;
  end loop;
  return v_rows;
end;
$$;

-- One coach page's copy of a stored game, saved without undoing anything newer.
--   Courtside fields (entries, removals, opponent roster) always stay as stored.
--   Player totals change only with a newer Hudl import; corrections made after it stay.
--   Opponent box scores and starters stay as stored once the game has them.
--   Score, played and final follow the page when it carries a newer explicit edit
--   (scheduleEditedAt). A page whose edit is older than the stored one, or that has none
--   while the stored game does, keeps the stored result. Otherwise the page's result
--   applies when its copy is the stored version (same updatedAt, which pt_hub_save_schedule
--   advances whenever a save changes the game), or when the game has no entries.
--   A stale copy of a game with entries keeps the stored score, and can finish the game but not reopen it.
--   Everything else (date, opponent, time, location, Hudl link) comes from the page.
create or replace function public.pt_hub_merge_schedule_game(p_incoming jsonb, p_stored jsonb)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_live_keys constant text[] := array['events', 'deletedEventIds', 'opponentPlayers', 'deletedOpponentPlayerIds'];
  v_result_keys constant text[] := array['teamScore', 'opponentScore', 'oppScore', 'played', 'final'];
  v_import_keys constant text[] := array['playerStats', 'statsImport'];
  v_held_keys constant text[] := array['opponentPlayerStats', 'starters'];
  v_server_keys constant text[] := array['id', 'updatedAt', 'scheduleEditedAt'];
  v_game jsonb;
  v_key text;
  v_incoming_edit timestamptz := public.pt_hub_try_timestamptz(p_incoming->>'scheduleEditedAt');
  v_stored_edit timestamptz := public.pt_hub_try_timestamptz(p_stored->>'scheduleEditedAt');
  v_stored_version timestamptz := public.pt_hub_try_timestamptz(p_stored->>'updatedAt');
  v_incoming_import timestamptz := public.pt_hub_try_timestamptz(p_incoming->'statsImport'->>'importedAt');
  v_stored_import timestamptz := public.pt_hub_try_timestamptz(p_stored->'statsImport'->>'importedAt');
  v_has_entries boolean := jsonb_typeof(p_stored->'events') = 'array' and jsonb_array_length(p_stored->'events') > 0;
  v_take_result boolean;
begin
  v_game := p_incoming - v_live_keys - v_result_keys - v_import_keys - v_held_keys - v_server_keys;

  for v_key in select unnest(v_live_keys) loop
    if p_stored ? v_key then v_game := v_game || jsonb_build_object(v_key, p_stored->v_key); end if;
  end loop;

  if v_incoming_import is not null and (v_stored_import is null or v_incoming_import > v_stored_import) then
    v_game := v_game || jsonb_build_object('statsImport', p_incoming->'statsImport',
      'playerStats', public.pt_hub_keep_newer_overrides(p_incoming->'playerStats', p_stored->'playerStats', v_incoming_import));
  else
    for v_key in select unnest(v_import_keys) loop
      if p_stored ? v_key then v_game := v_game || jsonb_build_object(v_key, p_stored->v_key);
      elsif p_incoming ? v_key then v_game := v_game || jsonb_build_object(v_key, p_incoming->v_key);
      end if;
    end loop;
  end if;

  for v_key in select unnest(v_held_keys) loop
    if p_stored ? v_key then v_game := v_game || jsonb_build_object(v_key, p_stored->v_key);
    elsif p_incoming ? v_key then v_game := v_game || jsonb_build_object(v_key, p_incoming->v_key);
    end if;
  end loop;

  -- A newer stored edit is checked before the version, so a page that loaded the game before
  -- another coach page's edit cannot undo that edit.
  if v_incoming_edit is not null and (v_stored_edit is null or v_incoming_edit > v_stored_edit) then
    v_take_result := true;
  elsif v_stored_edit is not null and (v_incoming_edit is null or v_incoming_edit < v_stored_edit) then
    v_take_result := false;
  elsif v_stored_version is null
     or public.pt_hub_try_timestamptz(p_incoming->>'updatedAt') = v_stored_version then
    v_take_result := true;
  else
    v_take_result := not v_has_entries;
  end if;

  if v_take_result then
    for v_key in select unnest(v_result_keys) loop
      if p_incoming ? v_key then v_game := v_game || jsonb_build_object(v_key, p_incoming->v_key); end if;
    end loop;
  else
    for v_key in select unnest(array['teamScore', 'opponentScore', 'oppScore']) loop
      if p_stored ? v_key then v_game := v_game || jsonb_build_object(v_key, p_stored->v_key); end if;
    end loop;
    if v_stored_edit is not null and (v_incoming_edit is null or v_incoming_edit < v_stored_edit) then
      for v_key in select unnest(array['played', 'final']) loop
        if p_stored ? v_key then v_game := v_game || jsonb_build_object(v_key, p_stored->v_key); end if;
      end loop;
    else
      for v_key in select unnest(array['played', 'final']) loop
        if p_stored ? v_key or p_incoming ? v_key then
          v_game := v_game || jsonb_build_object(v_key,
            coalesce(p_stored->v_key = 'true'::jsonb, false) or coalesce(p_incoming->v_key = 'true'::jsonb, false));
        end if;
      end loop;
    end if;
  end if;

  v_game := v_game || jsonb_build_object('id', p_stored->'id');
  if p_stored ? 'updatedAt' then v_game := v_game || jsonb_build_object('updatedAt', p_stored->'updatedAt'); end if;
  if v_incoming_edit is not null and (v_stored_edit is null or v_incoming_edit > v_stored_edit) then
    v_game := v_game || jsonb_build_object('scheduleEditedAt', p_incoming->'scheduleEditedAt');
  elsif p_stored ? 'scheduleEditedAt' then
    v_game := v_game || jsonb_build_object('scheduleEditedAt', p_stored->'scheduleEditedAt');
  end if;
  return v_game;
end;
$$;

-- Coach schedule saves replace the schedule. Each game the database already holds is merged
-- by pt_hub_merge_schedule_game, so a coach page cannot undo courtside entries, corrections,
-- or a finished game it has not seen yet. updatedAt belongs to the server: a save moves it for
-- every game it changes, so a page that loaded an older copy no longer counts as current.
create or replace function public.pt_hub_save_schedule(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_record_id constant uuid := '00000000-0000-0000-0000-000000000001';
  v_payload jsonb;
  v_stored_games jsonb;
  v_incoming_ids text[];
  v_used_ids text[] := array[]::text[];
  v_games jsonb := '[]'::jsonb;
  v_item jsonb;
  v_match jsonb;
  v_merged jsonb;
  v_now timestamptz;
begin
  if p_payload is null
     or jsonb_typeof(p_payload) <> 'object'
     or jsonb_typeof(p_payload->'schedule') <> 'array'
     or jsonb_typeof(p_payload->'games') <> 'array' then
    raise exception 'Invalid schedule payload';
  end if;

  insert into public.pt_schedule_records (id, payload)
  values (v_record_id, jsonb_build_object('schedule', '[]'::jsonb, 'games', '[]'::jsonb))
  on conflict (id) do nothing;

  select payload into v_payload
  from public.pt_schedule_records
  where id = v_record_id
  for update;
  v_now := clock_timestamp();

  v_stored_games := case when jsonb_typeof(v_payload->'games') = 'array' then v_payload->'games' else '[]'::jsonb end;
  select coalesce(array_agg(item.value->>'id'), array[]::text[])
  into v_incoming_ids
  from jsonb_array_elements(p_payload->'games') as item(value)
  where item.value->>'id' is not null;

  for v_item in
    select item.value
    from jsonb_array_elements(p_payload->'games') with ordinality as item(value, ordinal)
    where jsonb_typeof(item.value) = 'object'
    order by item.ordinal
  loop
    if v_item->>'id' is not null and v_item->>'id' = any(v_used_ids) then
      continue;
    end if;
    v_match := null;
    select stored.value into v_match
    from jsonb_array_elements(v_stored_games) as stored(value)
    where stored.value->>'id' = v_item->>'id'
    limit 1;
    -- A coach page may hold a different id for a game a device already started; keep the stored id.
    if v_match is null and coalesce(v_item->>'scheduleId', '') <> '' then
      select stored.value into v_match
      from jsonb_array_elements(v_stored_games) with ordinality as stored(value, ordinal)
      where stored.value->>'scheduleId' = v_item->>'scheduleId'
        and not (stored.value->>'id' = any(v_used_ids))
        and not (stored.value->>'id' = any(v_incoming_ids))
      order by stored.ordinal
      limit 1;
    end if;
    if v_match is null then
      -- A game new to the server: its version is the server's, and an entry revision outside
      -- the accepted range is dropped so the entry starts over at revision 0.
      if jsonb_typeof(v_item->'events') = 'array' then
        v_item := v_item || jsonb_build_object('events', (
          select coalesce(jsonb_agg(
            case when jsonb_typeof(event.value) = 'object' and event.value ? 'rev'
                   and (jsonb_typeof(event.value->'rev') <> 'number'
                     or (event.value->>'rev')::numeric <> public.pt_hub_live_event_rev(event.value))
              then event.value - 'rev'
              else event.value end
            order by event.ordinal), '[]'::jsonb)
          from jsonb_array_elements(v_item->'events') with ordinality as event(value, ordinal)));
      end if;
      v_games := v_games || jsonb_build_array(v_item || jsonb_build_object('updatedAt', v_now));
    else
      v_merged := public.pt_hub_merge_schedule_game(v_item, v_match);
      if (v_merged - 'updatedAt') is distinct from (v_match - 'updatedAt') then
        v_merged := v_merged || jsonb_build_object('updatedAt', v_now);
      end if;
      v_games := v_games || jsonb_build_array(v_merged);
    end if;
    if coalesce(v_match->>'id', v_item->>'id') is not null then
      v_used_ids := v_used_ids || coalesce(v_match->>'id', v_item->>'id');
    end if;
  end loop;

  -- Pages never delete games, so a stored game the coach page has not seen is kept when it
  -- holds anything worth keeping: entries, imported or corrected stats, or a result.
  v_games := v_games || coalesce((
    select jsonb_agg(stored.value order by stored.ordinal)
    from jsonb_array_elements(v_stored_games) with ordinality as stored(value, ordinal)
    where jsonb_typeof(stored.value) = 'object'
      and not (coalesce(stored.value->>'id', '') = any(v_used_ids))
      and ((jsonb_typeof(stored.value->'events') = 'array' and jsonb_array_length(stored.value->'events') > 0)
        or (jsonb_typeof(stored.value->'playerStats') = 'array' and jsonb_array_length(stored.value->'playerStats') > 0)
        or jsonb_typeof(stored.value->'statsImport') = 'object'
        or stored.value->'played' = 'true'::jsonb
        or stored.value->'final' = 'true'::jsonb)
  ), '[]'::jsonb);

  v_payload := coalesce(v_payload, '{}'::jsonb) || jsonb_build_object('schedule', p_payload->'schedule', 'games', v_games);
  if octet_length(v_payload::text) > 1000000 then
    raise exception 'Schedule is too large';
  end if;
  update public.pt_schedule_records
  set payload = v_payload, updated_at = v_now
  where id = v_record_id;

  return v_payload;
end;
$$;

revoke all on function public.pt_hub_live_event_points(jsonb) from public, anon, authenticated;
revoke all on function public.pt_hub_live_event_rev(jsonb) from public, anon, authenticated;
revoke all on function public.pt_hub_merge_live_game(jsonb) from public, anon, authenticated;
revoke all on function public.pt_hub_edit_live_game_event(uuid, uuid, uuid, integer, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.pt_hub_save_schedule(jsonb) from public, anon, authenticated;
revoke all on function public.pt_hub_try_timestamptz(text) from public, anon, authenticated;
revoke all on function public.pt_hub_keep_newer_overrides(jsonb, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.pt_hub_merge_schedule_game(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.pt_hub_live_event_points(jsonb) to service_role;
grant execute on function public.pt_hub_live_event_rev(jsonb) to service_role;
grant execute on function public.pt_hub_merge_live_game(jsonb) to service_role;
grant execute on function public.pt_hub_edit_live_game_event(uuid, uuid, uuid, integer, jsonb, boolean) to service_role;
grant execute on function public.pt_hub_save_schedule(jsonb) to service_role;
grant execute on function public.pt_hub_try_timestamptz(text) to service_role;
grant execute on function public.pt_hub_keep_newer_overrides(jsonb, jsonb, timestamptz) to service_role;
grant execute on function public.pt_hub_merge_schedule_game(jsonb, jsonb) to service_role;
