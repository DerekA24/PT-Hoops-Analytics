-- Coaches can also correct the shooting splits for one player's Live Game so they
-- match Hudl. Made shots cannot exceed attempts and threes cannot exceed field goals;
-- the check runs on the merged overrides, so a partial edit cannot leave them inconsistent.
create or replace function public.pt_hub_patch_live_game_player_stats(
  p_schedule_id uuid,
  p_game_id uuid,
  p_player_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_record_id constant uuid := '00000000-0000-0000-0000-000000000001';
  v_payload jsonb;
  v_games jsonb;
  v_game jsonb;
  v_updated_game jsonb;
  v_stats jsonb;
  v_other_stats jsonb;
  v_existing_player jsonb;
  v_player jsonb;
  v_overrides jsonb;
  v_override_times jsonb;
  v_key text;
  v_value jsonb;
  v_updated_at timestamptz;
begin
  if p_schedule_id is null or p_game_id is null or p_player_id is null
     or p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'Invalid player game stats patch';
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
    where item.value->>'id' = p_schedule_id::text
  ) then
    raise exception 'Game is not on the shared schedule';
  end if;

  v_games := coalesce(v_payload->'games', '[]'::jsonb);
  select item.value into v_game
  from jsonb_array_elements(v_games) as item(value)
  where item.value->>'id' = p_game_id::text
    and item.value->>'scheduleId' = p_schedule_id::text
  limit 1;

  if v_game is null then
    raise exception 'Game record was not found';
  end if;
  if v_game->>'testOnly' = 'true' or v_game->>'statsCategory' = 'game-situation' then
    raise exception 'This game does not use Live Game player stats';
  end if;

  for v_key, v_value in select key, value from jsonb_each(p_patch) loop
    if v_key not in ('pf','pts','orb','drb','ast','to','stl','blk','pitp','fbp',
                     'fgMade','fgAttempts','threeMade','threeAttempts','ftMade','ftAttempts') then
      raise exception 'Unsupported player stat: %', v_key;
    end if;
    if jsonb_typeof(v_value) <> 'null'
       and (jsonb_typeof(v_value) <> 'number' or (v_value #>> '{}')::numeric < 0
            or (v_value #>> '{}')::numeric > 999
            or trunc((v_value #>> '{}')::numeric) <> (v_value #>> '{}')::numeric) then
      raise exception 'Player stats must be whole numbers from 0 to 999';
    end if;
  end loop;

  v_stats := coalesce(v_game->'playerStats', '[]'::jsonb);
  select item.value into v_existing_player
  from jsonb_array_elements(v_stats) as item(value)
  where item.value->>'playerId' = p_player_id::text
  limit 1;

  v_overrides := coalesce(v_existing_player->'manualOverrides', '{}'::jsonb);
  if jsonb_typeof(v_overrides) <> 'object' then v_overrides := '{}'::jsonb; end if;
  v_override_times := coalesce(v_existing_player->'manualOverrideAt', '{}'::jsonb);
  if jsonb_typeof(v_override_times) <> 'object' then v_override_times := '{}'::jsonb; end if;
  for v_key, v_value in select key, value from jsonb_each(p_patch) loop
    if jsonb_typeof(v_value) = 'null' then
      v_overrides := v_overrides - v_key;
      v_override_times := v_override_times - v_key;
    else
      v_overrides := jsonb_set(v_overrides, array[v_key], v_value, true);
      v_override_times := jsonb_set(v_override_times, array[v_key], to_jsonb(v_updated_at), true);
    end if;
  end loop;

  if exists (
    select 1
    from (values ('fgMade', 'fgAttempts'), ('threeMade', 'threeAttempts'), ('ftMade', 'ftAttempts'),
                 ('threeMade', 'fgMade'), ('threeAttempts', 'fgAttempts')) as pair(smaller, larger)
    where jsonb_typeof(v_overrides->pair.smaller) = 'number'
      and jsonb_typeof(v_overrides->pair.larger) = 'number'
      and (v_overrides->>pair.smaller)::numeric > (v_overrides->>pair.larger)::numeric
  ) then
    raise exception 'PTHUB_INVALID_SPLITS';
  end if;

  v_player := coalesce(v_existing_player, jsonb_build_object('playerId', p_player_id::text))
    || jsonb_build_object('manualOverrides', v_overrides, 'manualOverrideAt', v_override_times);
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_other_stats
  from jsonb_array_elements(v_stats) with ordinality as item(value, ordinal)
  where item.value->>'playerId' is distinct from p_player_id::text;
  v_stats := v_other_stats || jsonb_build_array(v_player);

  v_updated_game := jsonb_set(v_game, '{playerStats}', v_stats, true)
    || jsonb_build_object('updatedAt', v_updated_at);
  select coalesce(jsonb_agg(
    case when item.value->>'id' = p_game_id::text then v_updated_game else item.value end
    order by item.ordinal
  ), '[]'::jsonb)
  into v_games
  from jsonb_array_elements(v_games) with ordinality as item(value, ordinal);

  v_payload := jsonb_set(v_payload, '{games}', v_games, true);
  if octet_length(v_payload::text) > 1000000 then
    raise exception 'Schedule is too large';
  end if;
  update public.pt_schedule_records
  set payload = v_payload, updated_at = v_updated_at
  where id = v_record_id;

  return v_updated_game;
end;
$$;

revoke all on function public.pt_hub_patch_live_game_player_stats(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.pt_hub_patch_live_game_player_stats(uuid, uuid, uuid, jsonb) to service_role;
