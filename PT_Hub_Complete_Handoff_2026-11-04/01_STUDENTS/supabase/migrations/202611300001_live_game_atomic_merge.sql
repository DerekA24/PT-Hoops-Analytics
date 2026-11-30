-- Merge concurrently submitted Live Game events under a row lock. This prevents
-- simultaneous devices from replacing each other's whole-game snapshots.
create or replace function public.pt_hub_merge_live_game(p_game jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_record_id constant uuid := '00000000-0000-0000-0000-000000000001';
  v_payload jsonb;
  v_games jsonb;
  v_schedule jsonb;
  v_existing jsonb;
  v_game jsonb;
  v_old_events jsonb;
  v_new_events jsonb;
  v_events jsonb;
  v_deleted jsonb;
  v_old_pt_points numeric;
  v_old_opponent_points numeric;
  v_new_pt_points numeric;
  v_new_opponent_points numeric;
  v_base_pt numeric;
  v_base_opponent numeric;
  v_last_reset integer;
  v_updated_at timestamptz;
begin
  if jsonb_typeof(p_game) <> 'object'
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

  v_schedule := coalesce(v_payload->'schedule', '[]'::jsonb);
  if not exists (
    select 1 from jsonb_array_elements(v_schedule) as item(value)
    where item.value->>'id' = p_game->>'scheduleId'
  ) then
    raise exception 'Game is not on the shared schedule';
  end if;

  v_games := coalesce(v_payload->'games', '[]'::jsonb);
  select item.value into v_existing
  from jsonb_array_elements(v_games) as item(value)
  where item.value->>'scheduleId' = p_game->>'scheduleId'
  limit 1;

  if v_existing is not null and v_existing->>'id' <> p_game->>'id' then
    raise exception 'Game record does not match the scheduled game';
  end if;

  v_old_events := coalesce(v_existing->'events', '[]'::jsonb);
  v_new_events := coalesce(p_game->'events', '[]'::jsonb);

  select coalesce(jsonb_agg(to_jsonb(id) order by id), '[]'::jsonb)
  into v_deleted
  from (
    select distinct deleted_id as id
    from (
      select jsonb_array_elements_text(coalesce(v_existing->'deletedEventIds', '[]'::jsonb)) as deleted_id
      union all
      select jsonb_array_elements_text(coalesce(p_game->'deletedEventIds', '[]'::jsonb)) as deleted_id
    ) as all_deleted
  ) as unique_deleted;

  select coalesce(jsonb_agg(candidate.event order by candidate.event->>'recordedAt', candidate.event->>'id'), '[]'::jsonb)
  into v_events
  from (
    select distinct on (source.event->>'id') source.event
    from jsonb_array_elements(v_old_events || v_new_events)
      with ordinality as source(event, ordinal)
    where jsonb_typeof(source.event) = 'object'
      and not exists (
        select 1 from jsonb_array_elements_text(v_deleted) as deleted(id)
        where deleted.id = source.event->>'id'
      )
    order by source.event->>'id', source.ordinal desc
  ) as candidate;

  if jsonb_array_length(v_events) > 2000 then
    raise exception 'Live Game has too many events';
  end if;

  select coalesce(max(item.ordinal), 0)
  into v_last_reset
  from jsonb_array_elements(v_events) with ordinality as item(value, ordinal)
  where item.value->>'type' = 'RESET_SCORE';

  select
    coalesce(sum(case when event.value->>'team' = 'pt' then
      case event.value->>'type' when 'TWO_M' then 2 when 'THREE_M' then 3 when 'FT_M' then 1 else 0 end
      else 0 end), 0),
    coalesce(sum(case when event.value->>'team' = 'opponent' then
      case event.value->>'type' when 'TWO_M' then 2 when 'THREE_M' then 3 when 'FT_M' then 1 else 0 end
      else 0 end), 0)
  into v_old_pt_points, v_old_opponent_points
  from jsonb_array_elements(v_old_events) as event(value);

  select
    coalesce(sum(case when event.value->>'team' = 'pt' then
      case event.value->>'type' when 'TWO_M' then 2 when 'THREE_M' then 3 when 'FT_M' then 1 else 0 end
      else 0 end), 0),
    coalesce(sum(case when event.value->>'team' = 'opponent' then
      case event.value->>'type' when 'TWO_M' then 2 when 'THREE_M' then 3 when 'FT_M' then 1 else 0 end
      else 0 end), 0)
  into v_new_pt_points, v_new_opponent_points
  from jsonb_array_elements(v_new_events) as event(value);

  if v_last_reset > 0 then
    v_base_pt := 0;
  elsif not exists (select 1 from jsonb_array_elements(v_old_events) as event(value) where event.value->>'type' = 'RESET_SCORE')
        and jsonb_typeof(v_existing->'teamScore') = 'number' then
    v_base_pt := greatest(0, (v_existing->>'teamScore')::numeric - v_old_pt_points);
  else
    v_base_pt := greatest(0, coalesce((p_game->>'teamScore')::numeric, 0) - v_new_pt_points);
  end if;
  if v_last_reset > 0 then
    v_base_opponent := 0;
  elsif not exists (select 1 from jsonb_array_elements(v_old_events) as event(value) where event.value->>'type' = 'RESET_SCORE')
        and (jsonb_typeof(v_existing->'opponentScore') = 'number' or jsonb_typeof(v_existing->'oppScore') = 'number') then
    v_base_opponent := greatest(0, coalesce((v_existing->>'opponentScore')::numeric, (v_existing->>'oppScore')::numeric) - v_old_opponent_points);
  else
    v_base_opponent := greatest(0, coalesce((p_game->>'opponentScore')::numeric, (p_game->>'oppScore')::numeric, 0) - v_new_opponent_points);
  end if;

  v_game := coalesce(v_existing, '{}'::jsonb) || p_game || jsonb_build_object(
    'events', v_events,
    'deletedEventIds', v_deleted,
    'teamScore', v_base_pt + coalesce((
      select sum(case event.value->>'type' when 'TWO_M' then 2 when 'THREE_M' then 3 when 'FT_M' then 1 else 0 end)
      from jsonb_array_elements(v_events) with ordinality as event(value, ordinal)
      where event.ordinal > v_last_reset and event.value->>'team' = 'pt'
    ), 0),
    'opponentScore', v_base_opponent + coalesce((
      select sum(case event.value->>'type' when 'TWO_M' then 2 when 'THREE_M' then 3 when 'FT_M' then 1 else 0 end)
      from jsonb_array_elements(v_events) with ordinality as event(value, ordinal)
      where event.ordinal > v_last_reset and event.value->>'team' = 'opponent'
    ), 0),
    'updatedAt', v_updated_at
  );
  v_game := jsonb_set(v_game, '{oppScore}', v_game->'opponentScore', true);

  select coalesce(jsonb_agg(
    case when item.value->>'scheduleId' = p_game->>'scheduleId' then v_game else item.value end
    order by item.ordinal
  ), '[]'::jsonb)
  into v_games
  from jsonb_array_elements(v_games) with ordinality as item(value, ordinal);

  if v_existing is null then
    v_games := v_games || jsonb_build_array(v_game);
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

revoke all on function public.pt_hub_merge_live_game(jsonb) from public, anon, authenticated;
grant execute on function public.pt_hub_merge_live_game(jsonb) to service_role;
