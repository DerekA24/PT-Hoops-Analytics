// Live Game merge, entry edit, and schedule save functions, run against a real Postgres.
// Set PT_HUB_TEST_PG to a docker container name running Postgres (psql runs inside it)
// or to a postgres:// URL (needs psql on PATH). Each run creates and drops its own database.
// Without PT_HUB_TEST_PG every test is skipped.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');

const TARGET = process.env.PT_HUB_TEST_PG || '';
const MIGRATIONS = path.join(__dirname, '..', 'PT_Hub_Complete_Handoff_2026-11-04', '01_STUDENTS', 'supabase', 'migrations');
const BASE_MIGRATION = '202611050001_rebuild_pt_hub.sql';
const DB = 'pthub_merge_test_' + process.pid;
const isUrl = /^postgres(ql)?:\/\//i.test(TARGET);
const remote = /supabase\.(co|com)|pooler\./i.test(TARGET);
const skip = !TARGET ? 'PT_HUB_TEST_PG is not set' : remote ? 'PT_HUB_TEST_PG points at a hosted project; use a throwaway database' : false;

const RECORD = '00000000-0000-0000-0000-000000000001';
const S1 = 'aaaaaaaa-0000-4000-8000-000000000001', S2 = 'aaaaaaaa-0000-4000-8000-000000000002';
const G1 = 'bbbbbbbb-0000-4000-8000-000000000001', G2 = 'bbbbbbbb-0000-4000-8000-000000000002', G3 = 'bbbbbbbb-0000-4000-8000-000000000003';
const P = n => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const OPP = n => `opponent-22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const E = (device, n) => `${device.repeat(4)}${String(n).padStart(4, '0')}-0000-4000-8000-000000000000`;
const POINTS = {TWO_M: 2, THREE_M: 3, FT_M: 1};

function dbUrl(name) { const url = new URL(TARGET); url.pathname = '/' + name; return url.toString(); }
const PSQL_ARGS = ['-X', '-q', '-At'];
const psqlCommand = database => isUrl ? ['psql', [dbUrl(database), ...PSQL_ARGS]] : ['docker', ['exec', '-i', TARGET, 'psql', '-U', 'postgres', '-d', database, ...PSQL_ARGS]];
const adminDb = () => isUrl ? new URL(TARGET).pathname.slice(1) || 'postgres' : 'postgres';
function adminSql(text) {
  const [cmd, args] = psqlCommand(adminDb()), r = spawnSync(cmd, [...args, '-v', 'ON_ERROR_STOP=1'], {input: text, encoding: 'utf8'});
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr);
}
// One psql process for the whole file. Each statement is followed by markers on stdout and stderr,
// so the reply and any error for that statement can be cut out of the two streams.
let session = null;
function openSession(database) {
  const [cmd, args] = psqlCommand(database), proc = spawn(cmd, args, {stdio: ['pipe', 'pipe', 'pipe']});
  const state = {proc, out: '', err: '', pending: null, count: 0, chain: Promise.resolve()};
  const pump = () => {
    const p = state.pending; if (!p) return;
    const i = state.out.indexOf(p.marker + '\n'), j = state.err.indexOf(p.marker + '\n');
    if (i < 0 || j < 0) return;
    const out = state.out.slice(0, i).trim(), err = state.err.slice(0, j).trim();
    state.out = state.out.slice(i + p.marker.length + 1); state.err = state.err.slice(j + p.marker.length + 1); state.pending = null;
    p.resolve({ok: !/^(ERROR|FATAL)/m.test(err), out, err});
  };
  proc.stdout.setEncoding('utf8'); proc.stderr.setEncoding('utf8');
  proc.stdout.on('data', d => { state.out += d; pump(); });
  proc.stderr.on('data', d => { state.err += d; pump(); });
  state.run = text => {
    const next = state.chain.then(() => new Promise(resolve => {
      const marker = `__pthub_done_${++state.count}__`;
      state.pending = {marker, resolve};
      proc.stdin.write(`${text}\n;\n\\echo ${marker}\n\\warn ${marker}\n`);
    }));
    state.chain = next.catch(() => {});
    return next;
  };
  return state;
}
const psql = text => session.run(text);
async function sql(text) { const r = await psql(text); if (!r.ok) throw new Error(r.err); return r.out; }
async function sqlError(text) { const r = await psql(text); assert.equal(r.ok, false, 'expected the statement to fail'); return r.err; }
const lit = value => `$pthub$${typeof value === 'string' ? value : JSON.stringify(value)}$pthub$`;
const json = text => JSON.parse(text);

const merge = async game => json(await sql(`select public.pt_hub_merge_live_game(${lit(game)}::jsonb)`));
const edit = async (eventId, rev, patch, remove = false, gameId = G1, scheduleId = S1) => json(await sql(`select public.pt_hub_edit_live_game_event('${scheduleId}','${gameId}','${eventId}',${rev},${lit(patch)}::jsonb,${remove})`));
const editError = (eventId, rev, patch, remove = false) => sqlError(`select public.pt_hub_edit_live_game_event('${S1}','${G1}','${eventId}',${rev},${lit(patch)}::jsonb,${remove})`);
const patchStats = async (playerId, patch, gameId = G1) => json(await sql(`select public.pt_hub_patch_live_game_player_stats('${S1}','${gameId}','${playerId}',${lit(patch)}::jsonb)`));
const saveSchedule = async payload => json(await sql(`select public.pt_hub_save_schedule(${lit(payload)}::jsonb)`));
const stored = async () => json(await sql(`select payload from public.pt_schedule_records where id='${RECORD}'`));
const storedGame = async (scheduleId = S1) => (await stored()).games.find(game => game.scheduleId === scheduleId);
const ev = (id, playerNumber, type, second, team = 'pt', extra = {}) => ({id, playerId: team === 'pt' ? P(playerNumber) : OPP(playerNumber), playerName: 'Player ' + playerNumber, team, type, label: type, x: 250, y: 200, recordedAt: `2026-12-05T19:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}.000Z`, source: 'live-game', fastBreak: false, inPaint: false, ...extra});
const game = (events, extra = {}) => ({id: G1, scheduleId: S1, date: '2026-12-05', opponent: 'Rivals', played: true, final: false, events, deletedEventIds: [], ...extra});
const teamPoints = (g, team) => g.events.filter(e => e.team === team).reduce((n, e) => n + (POINTS[e.type] || 0), 0);
const ids = g => g.events.map(e => e.id).sort();
const overrideRow = (g, playerId) => (g.playerStats || []).find(r => r.playerId === playerId) || {};
const schedulePayload = async games => ({schedule: (await stored()).schedule, games});

async function reset(games = []) {
  const payload = {schedule: [{id: S1, date: '2026-12-05', opponent: 'Rivals', time: '7:00 PM', location: 'Home'}, {id: S2, date: '2026-12-06', opponent: 'Others', time: '7:00 PM', location: 'Away'}], games};
  await sql(`delete from public.pt_schedule_records; insert into public.pt_schedule_records (id, payload) values ('${RECORD}', ${lit(payload)}::jsonb);`);
}

test.before(async () => {
  if (skip) return;
  adminSql(`drop database if exists ${DB}; create database ${DB};`);
  session = openSession(DB);
  await sql(`do $$begin create role anon nologin; exception when duplicate_object then null; end$$;
    do $$begin create role authenticated nologin; exception when duplicate_object then null; end$$;
    do $$begin create role service_role nologin bypassrls; exception when duplicate_object then null; end$$;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid());
    create or replace function auth.uid() returns uuid language sql stable as 'select null::uuid';`);
  // The base schema comes first; data-only migrations that expect production rows are allowed to fail.
  const files = [BASE_MIGRATION, ...fs.readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql') && f !== BASE_MIGRATION).sort()];
  for (const file of files) {
    const text = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'), r = await psql(text);
    if (!r.ok && /\bcreate\s/i.test(text)) throw new Error(`${file}: ${r.err}`);
  }
});
test.after(() => {
  if (skip) return;
  session?.proc.stdin.end();
  adminSql(`drop database if exists ${DB} with (force);`);
});

test('entries from two devices that never saw each other merge into one game', {skip}, async () => {
  await reset();
  let g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2, opponentScore: 0}));
  assert.equal(g.teamScore, 2);
  g = await merge(game([ev(E('b', 1), 2, 'THREE_M', 2)], {teamScore: 3, opponentScore: 0}));
  assert.deepEqual(ids(g), [E('a', 1), E('b', 1)]);
  assert.equal(g.teamScore, 5);
  g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'FT_M', 3)], {teamScore: 3}));
  assert.deepEqual(ids(g), [E('a', 1), E('a', 2), E('b', 1)]);
  assert.equal(g.teamScore, 6);
});

test('an undo tombstone survives a stale resend of the undone entry', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'TWO_M', 2)], {teamScore: 4}));
  await merge(game([ev(E('b', 1), 2, 'THREE_M', 3)], {teamScore: 7}));
  let g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {deletedEventIds: [E('a', 2)], teamScore: 2}));
  assert.deepEqual(ids(g), [E('a', 1), E('b', 1)]);
  assert.equal(g.teamScore, 5);
  g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'TWO_M', 2), ev(E('b', 1), 2, 'THREE_M', 3)], {teamScore: 7}));
  assert.deepEqual(ids(g), [E('a', 1), E('b', 1)]);
  assert.equal(g.teamScore, 5);
  assert.ok(g.deletedEventIds.includes(E('a', 2)));
});

test('a coach edit survives a stale resend and a forged revision', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('b', 1), 2, 'THREE_M', 2)], {teamScore: 5}));
  let g = await edit(E('a', 1), 0, {type: 'TWO_X', label: '2pt Miss', playerId: P(3), playerName: 'Player 3'});
  let entry = g.events.find(e => e.id === E('a', 1));
  assert.equal(entry.type, 'TWO_X');
  assert.equal(entry.playerId, P(3));
  assert.equal(entry.rev, 1);
  assert.equal(entry.original.type, 'TWO_M');
  assert.equal(entry.recordedAt, ev(E('a', 1), 1, 'TWO_M', 1).recordedAt);
  assert.equal(g.teamScore, 3);
  g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('b', 1), 2, 'THREE_M', 2)], {teamScore: 5}));
  assert.equal(g.events.find(e => e.id === E('a', 1)).type, 'TWO_X');
  assert.equal(g.teamScore, 3);
  g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1, 'pt', {rev: 99, editedAt: '2030-01-01T00:00:00Z', original: {}})], {teamScore: 99}));
  entry = g.events.find(e => e.id === E('a', 1));
  assert.equal(entry.type, 'TWO_X');
  assert.equal(entry.rev, 1);
  assert.equal(entry.original.type, 'TWO_M');
  assert.equal(g.teamScore, 3);
  g = await edit(E('a', 1), 1, {type: 'TWO_M', label: '2pt Make'});
  entry = g.events.find(e => e.id === E('a', 1));
  assert.equal(entry.rev, 2);
  assert.equal(entry.original.type, 'TWO_M', 'the first pre-edit copy stays as original');
  assert.equal(entry.original.playerId, P(1));
  assert.equal(g.teamScore, 5);
});

test('an edit made from an old revision is refused', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2}));
  await edit(E('a', 1), 0, {type: 'THREE_M', label: '3pt Make'});
  assert.match(await editError(E('a', 1), 0, {type: 'TWO_X', label: '2pt Miss'}), /PTHUB_ENTRY_CHANGED/);
  assert.equal((await storedGame()).events[0].type, 'THREE_M');
  assert.equal((await storedGame()).teamScore, 3);
  assert.match(await editError(E('a', 9), 0, {type: 'TWO_X'}), /PTHUB_ENTRY_GONE/);
  assert.match(await editError(E('a', 1), 1, {team: 'opponent', recordedAt: '2020-01-01T00:00:00Z'}), /Invalid Live Game entry edit/);
  assert.match(await editError(E('a', 1), 1, {type: 'RESET_SCORE'}), /Invalid Live Game entry edit/);
});

test('removing an entry through the edit dialog adjusts the score and stays removed', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('b', 1), 2, 'THREE_M', 2), ev(E('c', 5), 1, 'FT_M', 3, 'opponent')], {teamScore: 5, opponentScore: 1, opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}]}));
  let g = await edit(E('b', 1), 0, {}, true);
  assert.deepEqual(ids(g), [E('a', 1), E('c', 5)]);
  assert.equal(g.teamScore, 2);
  assert.ok(g.deletedEventIds.includes(E('b', 1)));
  g = await edit(E('c', 5), 0, {}, true);
  assert.equal(g.opponentScore, 0);
  assert.equal(g.oppScore, 0);
  g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('b', 1), 2, 'THREE_M', 2), ev(E('c', 5), 1, 'FT_M', 3, 'opponent')], {teamScore: 5, opponentScore: 1}));
  assert.deepEqual(ids(g), [E('a', 1)]);
  assert.equal(g.teamScore, 2);
  assert.equal(g.opponentScore, 0);
  assert.match(await editError(E('b', 1), 0, {type: 'TWO_M'}), /PTHUB_ENTRY_GONE/);
});

test('score stays base plus entry points through any mix of edits, removals, undos, and stale syncs', {skip}, async () => {
  await reset();
  // The game was joined at 10 to 4, so the base is 10 and 4.
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 12, opponentScore: 4, opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}]}));
  const types = ['TWO_M', 'TWO_X', 'THREE_M', 'THREE_X', 'FT_M', 'FT_X', 'OREB', 'AST'];
  let seed = 7;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const views = {a: await storedGame(), b: await storedGame()};
  let counter = {a: 1, b: 0};
  for (let step = 0; step < 60; step++) {
    const device = rand(2) ? 'a' : 'b', view = views[device], action = rand(6);
    const current = await storedGame();
    if (action <= 2) {
      counter[device] += 1;
      const team = rand(4) === 0 ? 'opponent' : 'pt';
      view.events = [...view.events, ev(E(device, counter[device]), 1 + rand(3), types[rand(types.length)], 10 + step, team)];
      views[device] = await merge({...view, teamScore: rand(50), opponentScore: rand(50)});
    } else if (action === 3 && view.events.length) {
      const undone = view.events[view.events.length - 1];
      view.deletedEventIds = [...(view.deletedEventIds || []), undone.id];
      view.events = view.events.slice(0, -1);
      views[device] = await merge({...view, teamScore: rand(50)});
    } else if (action === 4 && current.events.length) {
      const target = current.events[rand(current.events.length)];
      await edit(target.id, target.rev || 0, {type: types[rand(types.length)]});
    } else if (action === 5 && current.events.length > 2) {
      const target = current.events[rand(current.events.length)];
      await edit(target.id, target.rev || 0, {}, true);
    }
    const g = await storedGame();
    assert.equal(g.teamScore, 10 + teamPoints(g, 'pt'), `pt score at step ${step}`);
    assert.equal(g.opponentScore, 4 + teamPoints(g, 'opponent'), `opponent score at step ${step}`);
    assert.equal(g.oppScore, g.opponentScore);
    assert.equal(new Set(ids(g)).size, g.events.length, 'one copy per entry');
    assert.ok(!g.events.some(e => g.deletedEventIds.includes(e.id)), 'no tombstoned entry is present');
  }
});

test('a coach override survives a sync that read the game before it', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2}));
  const staleCopy = await storedGame();
  await patchStats(P(1), {ast: 3, pts: 4});
  await sql(`update public.pt_schedule_records set payload = jsonb_set(payload, '{games,0,starters}', '["${P(1)}"]'::jsonb) || '{}'::jsonb where id = '${RECORD}'`);
  const g = await merge({...staleCopy, playerStats: [], starters: [], statsImport: {importedAt: '2030-01-01T00:00:00Z'}, opponentPlayerStats: [{playerId: OPP(9)}], events: [...staleCopy.events, ev(E('a', 2), 1, 'AST', 2)]});
  const row = g.playerStats.find(r => r.playerId === P(1));
  assert.deepEqual(row.manualOverrides, {ast: 3, pts: 4});
  assert.deepEqual(g.starters, [P(1)]);
  assert.equal(g.statsImport, undefined);
  assert.equal(g.opponentPlayerStats, undefined);
  assert.equal(g.events.length, 2);
});

test('a new game cannot carry coach-owned fields in from a courtside sync', {skip}, async () => {
  await reset();
  const g = await merge(game([], {playerStats: [{playerId: P(1), pts: 40}], starters: [P(1)], statsImport: {source: 'x'}}));
  assert.equal(g.playerStats, undefined);
  assert.equal(g.starters, undefined);
  assert.equal(g.statsImport, undefined);
});

test('opponent rosters from two devices union, and a removal holds against a stale roster', {skip}, async () => {
  await reset();
  await merge(game([], {opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}]}));
  let g = await merge(game([], {opponentPlayers: [{id: OPP(2), name: 'Opp Two', number: '2'}]}));
  assert.deepEqual(g.opponentPlayers.map(p => p.id), [OPP(1), OPP(2)]);
  g = await merge(game([ev(E('a', 1), 1, 'THREE_M', 1, 'opponent'), ev(E('a', 2), 2, 'FT_M', 2, 'opponent')], {opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}, {id: OPP(2), name: 'Opp Two', number: '2'}], opponentScore: 4}));
  assert.equal(g.opponentScore, 4);
  await sql(`update public.pt_schedule_records set payload = jsonb_set(payload, '{games,0,opponentPlayerStats}', '[{"playerId":"${OPP(1)}","pts":3},{"playerId":"${OPP(2)}","pts":1}]'::jsonb) where id = '${RECORD}'`);
  // Device A removes Opp One and its entries.
  g = await merge(game([ev(E('a', 2), 2, 'FT_M', 2, 'opponent')], {opponentPlayers: [{id: OPP(2), name: 'Opp Two', number: '2'}], deletedOpponentPlayerIds: [OPP(1)], deletedEventIds: [E('a', 1)], opponentScore: 1}));
  assert.deepEqual(g.opponentPlayers.map(p => p.id), [OPP(2)]);
  assert.equal(g.opponentScore, 1);
  // Box score rows belong to the coach; an anonymous roster removal hides the player but keeps the row.
  assert.deepEqual(g.opponentPlayerStats.map(r => r.playerId), [OPP(1), OPP(2)]);
  // Device B still lists Opp One and records one more entry for him before it hears about the removal.
  g = await merge(game([ev(E('a', 1), 1, 'THREE_M', 1, 'opponent'), ev(E('b', 1), 1, 'TWO_M', 3, 'opponent')], {opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}, {id: OPP(2), name: 'Opp Two', number: '2'}, {id: OPP(3), name: 'Opp Three', number: '3'}], opponentScore: 6}));
  assert.deepEqual(g.opponentPlayers.map(p => p.id), [OPP(2), OPP(3)]);
  assert.deepEqual(ids(g), [E('a', 2)]);
  assert.equal(g.opponentScore, 1);
  assert.deepEqual(g.deletedOpponentPlayerIds, [OPP(1)]);
  // The server never stored B's new entry, so it is dropped without a tombstone, and every resend is dropped the same way.
  assert.equal(g.deletedEventIds.includes(E('b', 1)), false);
  g = await merge(game([ev(E('b', 1), 1, 'TWO_M', 3, 'opponent')], {opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}], opponentScore: 3}));
  assert.deepEqual(ids(g), [E('a', 2)]);
  assert.equal(g.opponentScore, 1);
});

test('a courtside sync can finish a game but cannot reopen it', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2, final: true}));
  let g = await merge(game([ev(E('b', 1), 1, 'TWO_M', 2)], {teamScore: 2, final: false, played: false}));
  assert.equal(g.final, true);
  assert.equal(g.played, true);
  assert.equal(g.events.length, 2);
  g = await saveSchedule({schedule: (await stored()).schedule, games: [{...(await storedGame()), final: false}]});
  assert.equal(g.games[0].final, false, 'a coach schedule save can reopen the game');
});

test('two game ids for one schedule entry merge into the first stored game', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2}));
  const g = await merge(game([ev(E('b', 1), 2, 'THREE_M', 2)], {id: G2, teamScore: 3}));
  assert.equal(g.id, G1);
  assert.deepEqual(ids(g), [E('a', 1), E('b', 1)]);
  assert.equal(g.teamScore, 5);
  assert.equal((await stored()).games.filter(item => item.scheduleId === S1).length, 1);
  assert.match(await sqlError(`select public.pt_hub_merge_live_game(${lit(game([], {id: G1, scheduleId: S2}))}::jsonb)`), /does not match the scheduled game/);
});

test('a coach schedule save keeps the live fields of stored games', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'TWO_M', 2)], {teamScore: 4, opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}]}));
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {deletedEventIds: [E('a', 2)], teamScore: 2}));
  await merge(game([ev(E('b', 1), 2, 'THREE_M', 3)], {teamScore: 5}));
  const live = await storedGame();
  // A second stored game the coach page never loaded, plus an empty one.
  await sql(`update public.pt_schedule_records set payload = jsonb_set(payload, '{games}', payload->'games' || ${lit([{id: G3, scheduleId: S2, events: [ev(E('c', 1), 1, 'FT_M', 1)], teamScore: 1}, {id: 'cccccccc-0000-4000-8000-000000000009', scheduleId: null, events: []}])}::jsonb) where id = '${RECORD}'`);
  // The coach page loaded the game before the last two syncs.
  const coachCopy = {...live, updatedAt: '2026-01-01T00:00:00.000Z', events: [ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'TWO_M', 2)], deletedEventIds: [], teamScore: 0, opponentScore: 0, oppScore: 0, opponentPlayers: [], final: true, playerStats: [{playerId: P(1), pts: 2}], hudlUrl: 'https://example.com/game'};
  const saved = await saveSchedule({schedule: [...(await stored()).schedule, {id: 'aaaaaaaa-0000-4000-8000-000000000003', date: '2026-12-07', opponent: 'New'}], games: [coachCopy, {id: 'dddddddd-0000-4000-8000-000000000001', scheduleId: 'aaaaaaaa-0000-4000-8000-000000000003', events: []}]});
  const g = saved.games.find(item => item.id === G1);
  assert.deepEqual(ids(g), [E('a', 1), E('b', 1)]);
  assert.deepEqual(g.deletedEventIds, [E('a', 2)]);
  assert.equal(g.teamScore, 5);
  assert.deepEqual(g.opponentPlayers.map(p => p.id), [OPP(1)]);
  assert.equal(g.final, true);
  assert.deepEqual(g.playerStats, [{playerId: P(1), pts: 2}]);
  assert.equal(g.hudlUrl, 'https://example.com/game');
  assert.ok(saved.games.some(item => item.id === G3), 'a stored game with entries is kept');
  assert.ok(!saved.games.some(item => item.id === 'cccccccc-0000-4000-8000-000000000009'), 'a stored empty game the coach dropped is gone');
  assert.ok(saved.games.some(item => item.id === 'dddddddd-0000-4000-8000-000000000001'));
  assert.equal(saved.schedule.length, 3);
  assert.deepEqual(await stored(), saved);
  // A coach page holding another id for the same schedule entry keeps the stored id.
  const resaved = await saveSchedule({schedule: saved.schedule, games: [{...coachCopy, id: G2, opponent: 'Renamed'}]});
  const forS1 = resaved.games.filter(item => item.scheduleId === S1);
  assert.equal(forS1.length, 1);
  assert.equal(forS1[0].id, G1);
  assert.equal(forS1[0].opponent, 'Renamed');
  assert.deepEqual(ids(forS1[0]), [E('a', 1), E('b', 1)]);
});

test('shooting split overrides must be consistent after the merge', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2}));
  let g = await patchStats(P(1), {fgMade: 5, fgAttempts: 9, threeMade: 2, threeAttempts: 4, ftMade: 3, ftAttempts: 4});
  assert.deepEqual(g.playerStats[0].manualOverrides, {fgMade: 5, fgAttempts: 9, threeMade: 2, threeAttempts: 4, ftMade: 3, ftAttempts: 4});
  const failing = [{fgMade: 10}, {fgAttempts: 4}, {threeMade: 6}, {threeAttempts: 10}, {ftMade: 5}, {threeMade: 3, threeAttempts: 3, fgMade: 2}];
  for (const patch of failing) assert.match(await sqlError(`select public.pt_hub_patch_live_game_player_stats('${S1}','${G1}','${P(1)}',${lit(patch)}::jsonb)`), /PTHUB_INVALID_SPLITS/, JSON.stringify(patch));
  g = await patchStats(P(1), {fgMade: 9, threeAttempts: null});
  assert.deepEqual(g.playerStats[0].manualOverrides, {fgMade: 9, fgAttempts: 9, threeMade: 2, ftMade: 3, ftAttempts: 4});
  assert.match(await sqlError(`select public.pt_hub_patch_live_game_player_stats('${S1}','${G1}','${P(1)}','{"fgMade":-1}'::jsonb)`), /whole numbers/);
});

test('only the service role can call the Live Game functions', {skip}, async () => {
  const rows = (await sql(`select p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ':' || has_function_privilege('authenticated', p.oid, 'execute') || ':' || has_function_privilege('service_role', p.oid, 'execute') || ':' || p.prosecdef
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('pt_hub_merge_live_game','pt_hub_edit_live_game_event','pt_hub_save_schedule','pt_hub_patch_live_game_player_stats') order by 1`)).split('\n');
  assert.deepEqual(rows, ['pt_hub_edit_live_game_event:false:false:true:true', 'pt_hub_merge_live_game:false:false:true:true', 'pt_hub_patch_live_game_player_stats:false:false:true:true', 'pt_hub_save_schedule:false:false:true:true']);
});

test('a stale coach page cannot revert a coach correction or reopen a finished game', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2}));
  const snapshot = await storedGame();
  await patchStats(P(1), {fgMade: 6, fgAttempts: 12});
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'TWO_M', 2)], {teamScore: 4, final: true}));
  const before = await storedGame();
  const saved = await saveSchedule(await schedulePayload([{...snapshot, final: false, played: false, playerStats: [{playerId: P(1), pts: 2}], hudlUrl: 'https://www.hudl.com/video/1'}]));
  const g = saved.games[0];
  assert.deepEqual(overrideRow(g, P(1)).manualOverrides, {fgMade: 6, fgAttempts: 12});
  assert.equal(g.final, true);
  assert.equal(g.played, true);
  assert.equal(g.teamScore, 4);
  assert.equal(g.events.length, 2);
  assert.equal(overrideRow(g, P(1)).pts, undefined, 'player totals change only with a newer import');
  assert.equal(g.hudlUrl, 'https://www.hudl.com/video/1', 'schedule details still come from the coach page');
  assert.ok(Date.parse(g.updatedAt) > Date.parse(before.updatedAt), 'a schedule save that changes the game moves the server version');
});

test('a stale coach page that never saw a game with stats keeps it', {skip}, async () => {
  await reset();
  await saveSchedule(await schedulePayload([{id: G1, scheduleId: S1, played: true, final: true, events: [], statsImport: {importedAt: '2020-01-01T00:00:00Z'}, playerStats: [{playerId: P(1), pts: 9}]}, {id: G2, scheduleId: S2, played: true, final: true, events: [], teamScore: 50, opponentScore: 40}]));
  const saved = await saveSchedule(await schedulePayload([]));
  assert.deepEqual(saved.games.map(g => g.id).sort(), [G1, G2]);
});

test('a Hudl import replaces player totals but keeps corrections made after it', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2}));
  let copy = await storedGame();
  await saveSchedule(await schedulePayload([{...copy, statsImport: {importedAt: '2020-01-01T00:00:00Z', source: 'hudl-csv'}, playerStats: [{playerId: P(1), pts: 10}, {playerId: P(2), pts: 4}]}]));
  await patchStats(P(1), {ast: 3});
  // An older import from a stale page changes nothing.
  let g = (await saveSchedule(await schedulePayload([{...copy, statsImport: {importedAt: '2019-01-01T00:00:00Z'}, playerStats: [{playerId: P(1), pts: 1}]}]))).games[0];
  assert.equal(overrideRow(g, P(1)).pts, 10);
  assert.deepEqual(overrideRow(g, P(1)).manualOverrides, {ast: 3});
  assert.equal(g.statsImport.importedAt, '2020-01-01T00:00:00Z');
  // A newer import made before the correction: new totals, and the correction stays on top.
  g = (await saveSchedule(await schedulePayload([{...copy, statsImport: {importedAt: '2021-01-01T00:00:00Z'}, playerStats: [{playerId: P(1), pts: 12}]}]))).games[0];
  assert.equal(overrideRow(g, P(1)).pts, 12);
  assert.deepEqual(overrideRow(g, P(1)).manualOverrides, {ast: 3});
  assert.equal(g.playerStats.some(r => r.playerId === P(2)), false);
  // An import newer than the correction, sent without it, replaces it.
  g = (await saveSchedule(await schedulePayload([{...copy, statsImport: {importedAt: '2099-01-01T00:00:00Z'}, playerStats: [{playerId: P(1), pts: 14}]}]))).games[0];
  assert.deepEqual(g.playerStats, [{playerId: P(1), pts: 14}]);
});

test('an explicit schedule edit can reopen a finished game once', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2, final: true}));
  const stale = await storedGame();
  await merge(game([ev(E('b', 1), 1, 'TWO_M', 2)], {teamScore: 4}));
  let g = (await saveSchedule(await schedulePayload([{...stale, final: false, scheduleEditedAt: '2026-12-05T21:00:00.000Z'}]))).games[0];
  assert.equal(g.final, false, 'a newer explicit edit reopens the game');
  assert.equal(g.scheduleEditedAt, '2026-12-05T21:00:00.000Z');
  await merge(game([ev(E('b', 1), 1, 'TWO_M', 2)], {final: true}));
  g = (await saveSchedule(await schedulePayload([{...stale, final: false, scheduleEditedAt: '2026-12-05T21:00:00.000Z'}]))).games[0];
  assert.equal(g.final, true, 'the same edit sent again does not reopen it twice');
  g = (await saveSchedule(await schedulePayload([{...stale, final: false}]))).games[0];
  assert.equal(g.final, true);
  // A current copy is the coach's own view of the stored game, so its choice stands.
  const current = await storedGame();
  g = (await saveSchedule(await schedulePayload([{...current, final: false}]))).games[0];
  assert.equal(g.final, false);
});

test('schedule page scores apply to a game without entries', {skip}, async () => {
  await reset();
  const hand = {id: G1, scheduleId: S1, date: '2026-12-05', opponent: 'Rivals', events: []};
  let g = (await saveSchedule(await schedulePayload([{...hand, played: true, final: true, teamScore: 50, opponentScore: 40, oppScore: 40}]))).games[0];
  assert.equal(g.teamScore, 50);
  g = (await saveSchedule(await schedulePayload([{...hand, played: true, final: true, teamScore: 55, opponentScore: 41, oppScore: 41}]))).games[0];
  assert.deepEqual([g.teamScore, g.opponentScore, g.oppScore], [55, 41, 41]);
  // A stats correction moves the server version; the page copy is now stale but the score is still the coach's.
  await patchStats(P(1), {pts: 4});
  g = (await saveSchedule(await schedulePayload([{...hand, played: true, final: true, teamScore: 61, opponentScore: 58, oppScore: 58}]))).games[0];
  assert.deepEqual([g.teamScore, g.opponentScore], [61, 58]);
  assert.deepEqual(overrideRow(g, P(1)).manualOverrides, {pts: 4});
  g = (await saveSchedule(await schedulePayload([{...hand, played: false, final: false}]))).games[0];
  assert.equal(g.played, false);
  assert.equal(g.final, false);
  assert.equal(g.teamScore, undefined);
  assert.equal(g.opponentScore, undefined);
  assert.equal(g.oppScore, undefined);
});

test('a coach score correction on a tracked game holds and later entries add to it', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2, opponentScore: 0}));
  const copy = await storedGame();
  let g = (await saveSchedule(await schedulePayload([{...copy, teamScore: 20, opponentScore: 15, oppScore: 15}]))).games[0];
  assert.deepEqual([g.teamScore, g.opponentScore], [20, 15]);
  g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'TWO_M', 2)], {teamScore: 4, opponentScore: 0}));
  assert.deepEqual([g.teamScore, g.opponentScore], [22, 15]);
  // The copy is stale now, so its unchanged old score cannot roll the game back.
  g = (await saveSchedule(await schedulePayload([{...copy, teamScore: 20, opponentScore: 15, oppScore: 15}]))).games[0];
  assert.deepEqual([g.teamScore, g.opponentScore], [22, 15]);
  // An explicit edit from that page still applies.
  g = (await saveSchedule(await schedulePayload([{...copy, teamScore: 30, opponentScore: 16, oppScore: 16, scheduleEditedAt: '2026-12-05T22:00:00Z'}]))).games[0];
  assert.deepEqual([g.teamScore, g.opponentScore, g.oppScore], [30, 16, 16]);
  g = await merge(game([ev(E('a', 3), 1, 'THREE_M', 3)], {teamScore: 0}));
  assert.equal(g.teamScore, 33);
});

test('live sync stores only removals of players and entries the stored game holds', {skip}, async () => {
  await reset();
  let g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2, opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}], deletedOpponentPlayerIds: [OPP(50), OPP(51)], deletedEventIds: [E('z', 1), E('z', 2)]}));
  assert.equal(g.deletedOpponentPlayerIds, undefined);
  assert.deepEqual(g.deletedEventIds, []);
  assert.deepEqual(g.opponentPlayers.map(p => p.id), [OPP(1)]);
  g = await merge(game([], {deletedOpponentPlayerIds: [OPP(1), OPP(52)], deletedEventIds: [E('a', 1)], opponentPlayers: []}));
  assert.deepEqual(g.deletedOpponentPlayerIds, [OPP(1)]);
  assert.deepEqual(g.deletedEventIds, [E('a', 1)]);
  assert.deepEqual(g.opponentPlayers, []);
  // A player added and removed in the same request never reaches the roster, and the removal is not stored.
  g = await merge(game([], {opponentPlayers: [{id: OPP(2), name: 'Opp Two', number: '2'}], deletedOpponentPlayerIds: [OPP(2)]}));
  assert.deepEqual(g.deletedOpponentPlayerIds, [OPP(1)]);
  assert.deepEqual(g.opponentPlayers, []);
  // The same holds for an entry recorded and undone before it ever reached the server.
  g = await merge(game([ev(E('a', 6), 1, 'TWO_M', 6)], {deletedEventIds: [E('a', 6)]}));
  assert.deepEqual(ids(g), []);
  assert.deepEqual(g.deletedEventIds, [E('a', 1)]);
  assert.equal(g.teamScore, 0);
});

test('a stale resend of an entry a coach moved off a removed opponent keeps the moved entry', {skip}, async () => {
  await reset();
  const one = {id: OPP(1), name: 'Opp One', number: '1'}, two = {id: OPP(2), name: 'Opp Two', number: '2'};
  // Device B records a basket for Opp One and syncs.
  await merge(game([ev(E('b', 1), 1, 'TWO_M', 1, 'opponent')], {opponentPlayers: [one, two], opponentScore: 2}));
  // A coach moves it to Opp Two, then device A removes Opp One.
  await edit(E('b', 1), 0, {playerId: OPP(2), playerName: 'Opp Two'});
  let g = await merge(game([], {opponentPlayers: [two], deletedOpponentPlayerIds: [OPP(1)]}));
  assert.deepEqual(ids(g), [E('b', 1)]);
  assert.equal(g.opponentScore, 2);
  // Device B comes back with its old copy under Opp One and a new rebound.
  g = await merge(game([ev(E('b', 1), 1, 'TWO_M', 1, 'opponent'), ev(E('b', 2), 2, 'DREB', 2, 'opponent')], {opponentPlayers: [one, two], opponentScore: 2}));
  assert.deepEqual(ids(g), [E('b', 1), E('b', 2)]);
  const moved = g.events.find(e => e.id === E('b', 1));
  assert.equal(moved.playerId, OPP(2));
  assert.equal(moved.rev, 1);
  assert.equal(g.deletedEventIds.includes(E('b', 1)), false);
  assert.equal(g.opponentScore, 2);
  assert.equal(teamPoints(g, 'opponent'), 2);
});

test('removals of entries and players the server never stored are dropped, so a sync cannot fill the game with them', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2}));
  // One anonymous request sends 2000 throwaway entries and removes all of them, plus a padded roster it removes too.
  const junk = Array.from({length: 2000}, (_, i) => ev(`dddddddd-0000-4000-8000-${String(i).padStart(12, '0')}`, 1, 'TWO_M', 10));
  const junkRoster = Array.from({length: 50}, (_, i) => ({id: OPP(500 + i), name: 'Junk ' + i, number: ''}));
  let g = await merge(game(junk, {deletedEventIds: junk.map(e => e.id), opponentPlayers: junkRoster, deletedOpponentPlayerIds: junkRoster.map(p => p.id), teamScore: 2}));
  assert.deepEqual(ids(g), [E('a', 1)]);
  assert.deepEqual(g.deletedEventIds, []);
  assert.equal(g.deletedOpponentPlayerIds, undefined);
  assert.deepEqual(g.opponentPlayers, []);
  assert.equal(g.teamScore, 2);
  // A resend of the same junk without the removals would add it, which is the same as recording it.
  // A real device then records and undoes entries as usual.
  g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'THREE_M', 2)], {teamScore: 5}));
  g = await merge(game([ev(E('a', 3), 1, 'FT_M', 3)], {deletedEventIds: [E('a', 2)], teamScore: 3}));
  assert.deepEqual(ids(g), [E('a', 1), E('a', 3)]);
  assert.deepEqual(g.deletedEventIds, [E('a', 2)]);
  assert.equal(g.teamScore, 3);
});

test('stored removal lists of any length never block an undo or a roster change', {skip}, async () => {
  await reset();
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1), ev(E('a', 2), 1, 'TWO_M', 2)], {teamScore: 4, opponentPlayers: [{id: OPP(1), name: 'Opp One', number: '1'}]}));
  await sql(`update public.pt_schedule_records set payload = jsonb_set(jsonb_set(payload, '{games,0,deletedOpponentPlayerIds}', (select jsonb_agg('opponent-' || gen_random_uuid()::text) from generate_series(1, 300))), '{games,0,deletedEventIds}', (select jsonb_agg(gen_random_uuid()::text) from generate_series(1, 5000))) where id = '${RECORD}'`);
  let g = await merge(game([ev(E('a', 3), 1, 'FT_M', 3)], {deletedEventIds: [E('a', 2)], deletedOpponentPlayerIds: [OPP(1)], opponentPlayers: [{id: OPP(2), name: 'Opp Two', number: '2'}], teamScore: 3}));
  assert.deepEqual(ids(g), [E('a', 1), E('a', 3)]);
  assert.equal(g.teamScore, 3);
  assert.equal(g.deletedEventIds.length, 5001);
  assert.equal(g.deletedOpponentPlayerIds.length, 301);
  assert.deepEqual(g.opponentPlayers.map(p => p.id), [OPP(2)]);
});

test('a full opponent roster keeps the stored players and drops extra new ones without refusing the sync', {skip}, async () => {
  await reset();
  const roster = (from, count) => Array.from({length: count}, (_, i) => ({id: OPP(from + i), name: 'Opp ' + (from + i), number: ''}));
  await merge(game([], {opponentPlayers: roster(100, 50)}));
  let g = await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {opponentPlayers: roster(200, 3), teamScore: 2}));
  assert.deepEqual(ids(g), [E('a', 1)]);
  assert.deepEqual(g.opponentPlayers.map(p => p.id), roster(100, 50).map(p => p.id));
  // Removing two stored players makes room, and the next sync adds the new ones in order.
  g = await merge(game([], {deletedOpponentPlayerIds: [OPP(100), OPP(101)]}));
  assert.equal(g.opponentPlayers.length, 48);
  g = await merge(game([], {opponentPlayers: roster(200, 3)}));
  assert.equal(g.opponentPlayers.length, 50);
  assert.deepEqual(g.opponentPlayers.slice(-2).map(p => p.id), [OPP(200), OPP(201)]);
});

test('a stale coach page cannot undo a newer coach result, with or without entries', {skip}, async () => {
  for (const withEntries of [true, false]) {
    await reset();
    if (withEntries) await merge(game([ev(E('a', 1), 1, 'TWO_M', 1)], {teamScore: 2, opponentScore: 0, final: false}));
    else await saveSchedule(await schedulePayload([{id: G1, scheduleId: S1, date: '2026-12-05', opponent: 'Rivals', events: [], played: false, final: false}]));
    // Two coach pages load the same copy of the game.
    const loaded = await storedGame();
    const pageOne = {...loaded, played: true, final: true, teamScore: 61, opponentScore: 58, oppScore: 58, scheduleEditedAt: '2026-12-05T21:00:00.000Z'};
    let g = (await saveSchedule(await schedulePayload([pageOne]))).games[0];
    assert.deepEqual([g.teamScore, g.opponentScore, g.final, g.played], [61, 58, true, true]);
    assert.ok(Date.parse(g.updatedAt) > Date.parse(loaded.updatedAt || 0), 'a result change moves the server version');
    // Page two still holds the old copy. Saving it, even with other edits, keeps page one's result.
    g = (await saveSchedule(await schedulePayload([{...loaded, hudlUrl: 'https://www.hudl.com/video/2'}]))).games[0];
    assert.deepEqual([g.teamScore, g.opponentScore, g.oppScore, g.final, g.played], [61, 58, 58, true, true], `stale resend, entries: ${withEntries}`);
    assert.equal(g.hudlUrl, 'https://www.hudl.com/video/2');
    g = (await saveSchedule(await schedulePayload([{...loaded, hudlUrl: 'https://www.hudl.com/video/2', played: false, final: false, teamScore: 2, opponentScore: 0, oppScore: 0}]))).games[0];
    assert.deepEqual([g.teamScore, g.opponentScore, g.final, g.played], [61, 58, true, true], `stale reopen, entries: ${withEntries}`);
    assert.equal(g.scheduleEditedAt, '2026-12-05T21:00:00.000Z');
    // Page one keeps its own stale updatedAt after saving; resending its copy changes nothing.
    const version = g.updatedAt;
    g = (await saveSchedule(await schedulePayload([{...pageOne, hudlUrl: 'https://www.hudl.com/video/2'}]))).games[0];
    assert.deepEqual([g.teamScore, g.opponentScore, g.final], [61, 58, true]);
    assert.equal(g.updatedAt, version, 'a save that changes nothing keeps the server version');
    // An explicit edit made after page one's still applies from page two.
    g = (await saveSchedule(await schedulePayload([{...loaded, played: false, final: false, scheduleEditedAt: '2026-12-05T22:00:00.000Z'}]))).games[0];
    assert.deepEqual([g.final, g.played], [false, false]);
  }
});

test('out-of-range entry revisions never break a merge and are dropped from schedule saves', {skip}, async () => {
  await reset();
  for (const rev of ['1e20', '-3', '2.5', '"7"', '2147483648']) assert.equal(await sql(`select public.pt_hub_live_event_rev('{"rev": ${rev}}'::jsonb)`), '0', rev);
  assert.equal(await sql(`select public.pt_hub_live_event_rev('{"rev": 1000000}'::jsonb)`), '1000000');
  const bad = [ev(E('a', 1), 1, 'TWO_M', 1, 'pt', {rev: 1e20}), ev(E('a', 2), 1, 'TWO_M', 2, 'pt', {rev: -4}), ev(E('a', 3), 1, 'TWO_M', 3, 'pt', {rev: 1.5}), ev(E('a', 4), 1, 'TWO_M', 4, 'pt', {rev: 3})];
  let saved = await saveSchedule(await schedulePayload([game(bad, {teamScore: 8, opponentScore: 0, updatedAt: '2099-01-01T00:00:00.000Z'})]));
  const revs = saved.games[0].events.map(e => e.rev);
  assert.deepEqual(revs, [undefined, undefined, undefined, 3]);
  assert.ok(Date.parse(saved.games[0].updatedAt) < Date.parse('2099-01-01T00:00:00.000Z'), 'the server sets the version of a new game');
  // A revision written straight into storage still cannot break later merges or edits.
  await sql(`update public.pt_schedule_records set payload = jsonb_set(payload, '{games,0,events,0,rev}', '1e20'::jsonb) where id = '${RECORD}'`);
  let g = await merge(game([ev(E('b', 1), 1, 'FT_M', 5)], {teamScore: 9}));
  assert.equal(g.events.length, 5);
  g = await edit(E('a', 1), 0, {type: 'TWO_X'});
  assert.equal(g.events.find(e => e.id === E('a', 1)).rev, 1);
  assert.equal(g.teamScore, 7);
});

test('entries naming an opponent the full roster left off are left off too', {skip}, async () => {
  await reset();
  const roster = (from, count) => Array.from({length: count}, (_, i) => ({id: OPP(from + i), name: 'Opp ' + (from + i), number: ''}));
  await merge(game([ev(E('a', 1), 100, 'TWO_M', 1, 'opponent')], {opponentPlayers: roster(100, 50), opponentScore: 2}));
  let g = await merge(game([ev(E('a', 1), 100, 'TWO_M', 1, 'opponent'), ev(E('b', 1), 200, 'THREE_M', 2, 'opponent'), ev(E('b', 2), 101, 'TWO_M', 3, 'opponent'), ev(E('b', 3), 1, 'TWO_M', 4)], {opponentPlayers: [...roster(100, 50), ...roster(200, 1)], opponentScore: 7, teamScore: 2}));
  assert.deepEqual(ids(g), [E('a', 1), E('b', 2), E('b', 3)]);
  assert.equal(g.opponentPlayers.some(p => p.id === OPP(200)), false);
  assert.deepEqual(g.deletedEventIds, [], 'a left-off entry is not stored as a removal');
  assert.equal(g.opponentScore, 4);
  assert.equal(teamPoints(g, 'opponent'), 4);
  // Once a stored player is removed there is room, and the same entry is kept on the next sync.
  g = await merge(game([], {deletedOpponentPlayerIds: [OPP(149)]}));
  g = await merge(game([ev(E('b', 1), 200, 'THREE_M', 2, 'opponent')], {opponentPlayers: roster(200, 1), opponentScore: 7}));
  assert.deepEqual(ids(g), [E('a', 1), E('b', 1), E('b', 2), E('b', 3)]);
  assert.equal(g.opponentScore, 7);
});

test('a coach cannot move an entry onto an opponent removed on another device', {skip}, async () => {
  await reset();
  const one = {id: OPP(1), name: 'Opp One', number: '1'}, two = {id: OPP(2), name: 'Opp Two', number: '2'};
  await merge(game([ev(E('a', 1), 1, 'TWO_M', 1, 'opponent')], {opponentPlayers: [one, two], opponentScore: 2}));
  await merge(game([], {deletedOpponentPlayerIds: [OPP(2)]}));
  assert.match(await editError(E('a', 1), 0, {playerId: OPP(2), playerName: 'Opp Two'}), /PTHUB_OPPONENT_REMOVED/);
  const g = await storedGame();
  assert.equal(g.events[0].playerId, OPP(1));
  assert.equal(g.events[0].rev, undefined);
});
