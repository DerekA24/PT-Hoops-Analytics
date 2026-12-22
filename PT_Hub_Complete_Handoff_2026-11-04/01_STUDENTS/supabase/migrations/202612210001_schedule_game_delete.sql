-- Remove one scheduled game and its linked Live Game record atomically.
-- The call is made only by the coach-authenticated pt-hub Edge Function.
create or replace function public.pt_hub_delete_schedule_game(
  p_schedule_id uuid,
  p_game_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_record_id constant uuid := '00000000-0000-0000-0000-000000000001';
  v_payload jsonb;
  v_schedule jsonb;
  v_games jsonb;
  v_schedule_before integer;
  v_games_before integer;
  v_schedule_after integer;
  v_games_after integer;
begin
  if p_schedule_id is null and p_game_id is null then
    raise exception 'A schedule or game id is required';
  end if;

  select payload into v_payload
  from public.pt_schedule_records
  where id = v_record_id
  for update;

  if not found then
    return jsonb_build_object('scheduleRemoved', false, 'gameRemoved', false);
  end if;

  v_schedule_before := case when jsonb_typeof(v_payload->'schedule') = 'array' then jsonb_array_length(v_payload->'schedule') else 0 end;
  v_games_before := case when jsonb_typeof(v_payload->'games') = 'array' then jsonb_array_length(v_payload->'games') else 0 end;

  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_schedule
  from jsonb_array_elements(case when jsonb_typeof(v_payload->'schedule') = 'array' then v_payload->'schedule' else '[]'::jsonb end)
    with ordinality as item(value, ordinal)
  where p_schedule_id is null or item.value->>'id' is distinct from p_schedule_id::text;

  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_games
  from jsonb_array_elements(case when jsonb_typeof(v_payload->'games') = 'array' then v_payload->'games' else '[]'::jsonb end)
    with ordinality as item(value, ordinal)
  where not (
    p_game_id is not null and item.value->>'id' = p_game_id::text
    or p_schedule_id is not null and (
      item.value->>'scheduleId' = p_schedule_id::text
      or item.value->>'id' = p_schedule_id::text
    )
  );

  v_schedule_after := jsonb_array_length(v_schedule);
  v_games_after := jsonb_array_length(v_games);
  update public.pt_schedule_records
  set payload = jsonb_set(jsonb_set(v_payload, '{schedule}', v_schedule, true), '{games}', v_games, true),
      updated_at = clock_timestamp()
  where id = v_record_id;

  return jsonb_build_object(
    'scheduleRemoved', v_schedule_after < v_schedule_before,
    'gameRemoved', v_games_after < v_games_before
  );
end;
$$;

revoke all on function public.pt_hub_delete_schedule_game(uuid, uuid) from public, anon, authenticated;
grant execute on function public.pt_hub_delete_schedule_game(uuid, uuid) to service_role;
