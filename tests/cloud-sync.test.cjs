const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const assets = path.join(__dirname, '..', 'PT_Hub_Complete_Handoff_2026-11-04', '01_STUDENTS', 'frontend', 'assets');
const cloud = fs.readFileSync(path.join(assets, 'cloud.js'), 'utf8');
const liveEntries = fs.readFileSync(path.join(assets, 'live-game-entries.js'), 'utf8');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const PLAYER = id(1), DRILL = id(2);

function boot({page = 'shooting-drills.html', state, snapshot = {}, respond = () => ({ok:true, body:{ok:true}}), values = new Map(), postDelay = 0, storageThrows = () => false, windowExtra = {}, entries = false}) {
  const calls = [];
  const listeners = {};
  const windowListeners = {};
  const context = {
    state,
    location: {pathname: '/' + page},
    window: {addEventListener(type, fn){(windowListeners[type] ||= []).push(fn)}, ...windowExtra},
    document: {createElement: () => ({classList:{toggle(){}}, setAttribute(){}}), querySelector: () => null, getElementById: () => null, addEventListener(type, fn){(listeners[type] ||= []).push(fn)}, visibilityState: 'visible'},
    localStorage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => { if (storageThrows(key)) throw new Error('QuotaExceededError'); values.set(key, String(value)); }},
    fetch: async (url, options) => {
      const call = {url, method: options.method, headers: options.headers, body: options.body && JSON.parse(options.body)};
      calls.push(call);
      if (options.method === 'GET') return {ok:true, status:200, json: async () => ({scope:'entry', players:[], drills:[], shots:[], drillResults:[], scheduleRecords:[], gameSituations:[], gameSituationShots:[], ...snapshot})};
      if (postDelay) await wait(postDelay);
      const reply = await respond(call);
      return {ok: reply.ok, status: reply.status || (reply.ok ? 200 : 400), json: async () => reply.body};
    },
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); if (typeof t.unref === 'function') t.unref(); return t; }, clearTimeout, setInterval: () => 0, AbortController,
    save: () => { context.saves = (context.saves || 0) + 1; },
  };
  vm.createContext(context);
  if (entries) vm.runInContext(liveEntries, context);
  vm.runInContext(cloud, context);
  return {context, calls, values, listeners, windowListeners};
}

const shot = (n, extra = {}) => ({id: id(n), playerId: PLAYER, type: 'Free Throws', date: '2026-11-10', makes: 1, attempts: 1, recordedAt: '2026-11-10T12:00:00.000Z', ...extra});
const roster = {players: [{id: PLAYER, full_name: 'Test Player', jersey_number: 4, grade: '', position: ''}], drills: [{id: DRILL, name: 'Free Throws'}]};
const posts = calls => calls.filter(c => c.method === 'POST' && c.url.includes('action=shots'));
const batchIds = calls => posts(calls).flatMap(c => c.body.shots.map(s => s.id));
const accept = call => ({ok:true, body:{ok:true, saved: call.body.shots.map(s => s.id), rejected: []}});

test('a shot with an unregistered drill does not block the shots behind it', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context, calls, values} = boot({state, snapshot: roster, respond: accept});
  await wait(30);
  state.shooting.push(shot(10, {type: 'Mystery Drill'}), shot(11));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.deepEqual(batchIds(calls), [id(11)]);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), [id(10)]);
});

test('a shot the server rejects is set aside instead of retried forever', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context, calls, values} = boot({state, snapshot: roster, respond: () => ({ok:true, body:{ok:true, saved:[id(21)], rejected:[{id: id(20), error:'Invalid shooting data'}]}})});
  await wait(30);
  state.shooting.push(shot(20), shot(21));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(posts(calls).length, 1, 'both shots travel in one request');
  assert.deepEqual(batchIds(calls), [id(20), id(21)]);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), []);
  assert.equal(JSON.parse(values.get('pt_hub_rejected_v1'))[0].id, id(20));
  assert.equal(context.window.ptCloudStatus().rejected, 1);
});

test('a backup import does not delete shared shots, and resync forgets vanished ids', async () => {
  const cloudShots = Array.from({length: 12}, (_, i) => ({id: id(100 + i), player_id: PLAYER, drill_id: DRILL, made: true, practice_date: '2026-11-10', created_at: '2026-11-10T12:00:00.000Z', notes: null}));
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context, calls} = boot({page: 'leaderboards.html', state, snapshot: {...roster, scope: 'full', shots: cloudShots}, respond: accept});
  await wait(30);
  assert.equal(state.shooting.length, 12);
  state.shooting = [];
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(calls.filter(c => c.method === 'DELETE').length, 0, 'mass disappearance must not delete from the cloud');
  state.shooting = cloudShots.slice(0, 10).map(x => ({id: x.id, playerId: PLAYER, type: 'Free Throws', date: x.practice_date, makes: 1, attempts: 1, source: 'supabase'}));
  context.window.ptCloudResync();
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(calls.filter(c => c.method === 'DELETE').length, 0, 'resync must reset tracking without deletions');
  state.shooting = state.shooting.slice(0, 8);
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(calls.filter(c => c.method === 'DELETE').length, 0, 'shots uploaded by another device need a coach to remove them');
  state.shooting.push(shot(200));
  context.window.ptCloudQueueSave();
  await wait(150);
  const upload = posts(calls).flatMap(c => c.body.shots).find(s => s.id === id(200));
  assert.match(upload.owner_token, /^[0-9a-f]{48}$/);
  state.shooting = state.shooting.filter(s => s.id !== id(200));
  context.window.ptCloudQueueSave();
  await wait(150);
  const removal = calls.find(c => c.method === 'DELETE');
  assert.ok(removal, 'a shot this device uploaded is removed when undone');
  assert.equal(removal.body.owner_token, upload.owner_token);
  assert.equal(removal.headers['X-Coach-Access-Code'], undefined);
});

test('cloud corrections refresh stale local copies, but unsent coach edits win locally', async () => {
  const stale = shot(30, {makes: 0, source: 'supabase'});
  const dirty = shot(31, {makes: 0, source: 'supabase', dirty: true});
  const state = {players: [], games: [], shooting: [stale, dirty], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const remote = [stale, dirty].map(s => ({id: s.id, player_id: PLAYER, drill_id: DRILL, made: true, practice_date: s.date, created_at: s.recordedAt, notes: null}));
  const {context, calls} = boot({page: 'leaderboards.html', state, snapshot: {...roster, scope: 'full', shots: remote}});
  await wait(60);
  assert.equal(stale.makes, 1);
  assert.equal(dirty.makes, 0);
  assert.equal(calls.filter(c => c.method === 'PATCH').length, 0, 'no coach code available, so no PATCH goes out');
  assert.ok(context.saves >= 1);
});

test('schedule merge keeps the copy of a game that holds more live events', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context} = boot({state});
  await wait(30);
  const local = [{id: 'g1', events: [{id: 'e1'}, {id: 'e2'}]}, {id: 'g2', updatedAt: '2026-11-01T00:00:00Z', opponent: 'Old'}];
  const remote = [{id: 'g1', events: []}, {id: 'g2', updatedAt: '2026-11-05T00:00:00Z', opponent: 'New'}, {id: 'g3'}];
  const merged = context.window.ptCloudMergeGames(local, remote);
  assert.equal(merged.find(g => g.id === 'g1').events.length, 2);
  assert.equal(merged.find(g => g.id === 'g2').opponent, 'New');
  assert.equal(merged.length, 3);
});

test('schedule and roster pushes wait until the shared schedule has been read', async () => {
  const state = {players: [], games: [{id: 'g1', events: []}], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context, calls} = boot({page: 'coach-review.html', state, snapshot: {...roster, scope: 'entry', scheduleRecords: undefined}});
  context.window.PTCoachAccess = {isUnlocked: () => true, cloudCredential: () => '232323'};
  await wait(30);
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(calls.filter(c => c.url.includes('action=schedule_sync')).length, 0);
});

test('shots recorded in a burst go up as one request, not one per tap', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context, calls, values} = boot({state, snapshot: roster, respond: accept});
  await wait(30);
  for (let n = 40; n < 52; n++) state.shooting.push(shot(n));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(posts(calls).length, 1);
  assert.equal(posts(calls)[0].body.shots.length, 12);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), []);
  for (let n = 40; n < 52; n++) assert.ok(context.window.ptCloudHasShot(id(n)));
});

test('a rate-limited batch stays pending and is retried with backoff', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  let attempts = 0;
  const {context, calls, values} = boot({state, snapshot: roster, respond: call => ++attempts === 1 ? {ok:false, status:429, body:{error:'Rate limit reached'}} : accept(call)});
  await wait(30);
  state.shooting.push(shot(60), shot(61));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(posts(calls).length, 1);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), [id(60), id(61)], 'a 429 keeps the shots queued');
  assert.equal(JSON.parse(values.get('pt_hub_rejected_v1') || '[]').length, 0, 'a 429 is never a rejection');
  await wait(1200);
  assert.equal(posts(calls).length, 2, 'the batch is retried without another tap');
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), []);
});

test('every request carries one stable device id that survives a reload', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const first = boot({state, snapshot: roster, respond: accept});
  await wait(30);
  state.shooting.push(shot(70));
  first.context.window.ptCloudQueueSave();
  await wait(150);
  const ids = new Set(first.calls.map(c => c.headers['X-PT-Device']));
  assert.equal(ids.size, 1);
  const device = [...ids][0];
  assert.match(device, /^[0-9a-f]{32}$/);
  assert.equal(first.values.get('pt_hub_device_v1'), device);
  const second = boot({state: {...state, shooting: []}, snapshot: roster, values: first.values});
  await wait(30);
  assert.equal(second.calls.at(-1).headers['X-PT-Device'], device);
});

test('drill results upload as one batch and rejected rows are set aside', async () => {
  const results = [1, 2, 3].map(n => ({id: id(80 + n), batchId: id(80), playerId: PLAYER, date: '2026-11-10', result: n === 2 ? 'loss' : 'win', recordedAt: '2026-11-10T12:00:00.000Z'}));
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: results, gameSituations: [], gameSituationShots: []};
  const {context, calls, values} = boot({state, snapshot: roster, respond: call => ({ok:true, body:{ok:true, saved:[id(81), id(83)], rejected:[{id: id(82), error:'Invalid drill result'}]}})});
  await wait(30);
  context.window.ptCloudQueueSave();
  await wait(150);
  const batches = calls.filter(c => c.url.includes('action=drill_results'));
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].body.results.map(r => r.id), [id(81), id(82), id(83)]);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_drill_results_v1')), []);
  assert.equal(JSON.parse(values.get('pt_hub_rejected_v1'))[0].id, id(82));
  assert.equal(calls.filter(c => c.url.includes('action=drill_result&')).length, 0, 'no per-row requests');
});

test('a screen wake right after a refresh does not fetch the snapshot again', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {calls, listeners} = boot({state, snapshot: roster});
  await wait(30);
  const gets = () => calls.filter(c => c.method === 'GET').length;
  assert.equal(gets(), 1);
  for (const fn of listeners.visibilitychange || []) fn();
  for (const fn of listeners.visibilitychange || []) fn();
  await wait(30);
  assert.equal(gets(), 1, 'unlocking a phone seconds after a refresh must not cost another snapshot');
});

test('a failure of the whole batch request keeps every shot queued', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  let attempts = 0;
  const {context, calls, values} = boot({state, snapshot: roster, respond: call => ++attempts === 1 ? {ok:false, status:404, body:{error:'Unknown operation'}} : accept(call)});
  await wait(30);
  state.shooting.push(shot(90), shot(91));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), [id(90), id(91)], 'an old function answering 404 must not discard the queue');
  assert.equal(JSON.parse(values.get('pt_hub_rejected_v1') || '[]').length, 0);
  await wait(1200);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), []);
  assert.equal(posts(calls).length, 2);
});

test('a partial batch reply leaves the rest queued and retries without a tap', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  let attempts = 0;
  const {context, calls, values} = boot({state, snapshot: roster, respond: call => ++attempts === 1 ? {ok:true, body:{ok:true, saved:[id(95)], rejected:[]}} : accept(call)});
  await wait(30);
  state.shooting.push(shot(95), shot(96));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), [id(96)]);
  await wait(1200);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), []);
  assert.deepEqual(batchIds(calls).slice(-1), [id(96)]);
});

test('an undo while the upload is in flight still removes the shot from the cloud', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context, calls} = boot({state, snapshot: roster, respond: call => call.method === 'DELETE' ? {ok:true, body:{ok:true}} : accept(call), postDelay: 120});
  await wait(30);
  state.shooting.push(shot(300));
  context.window.ptCloudQueueSave();
  await wait(100);
  assert.equal(posts(calls).length, 1, 'upload is in flight');
  state.shooting = [];
  context.window.ptCloudQueueSave();
  await wait(400);
  const removal = calls.find(c => c.method === 'DELETE');
  assert.ok(removal, 'the shot that was undone mid-flight must be deleted once the upload lands');
  assert.equal(removal.body.id, id(300));
  assert.ok(removal.body.owner_token);
  assert.equal(context.window.ptCloudHasShot(id(300)), false);
});

test('a drill result queued during a shot upload goes up without another tap', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context, calls} = boot({state, snapshot: roster, respond: call => call.url.includes('action=shots') ? accept(call) : ({ok:true, body:{ok:true, saved: call.body.results.map(r => r.id), rejected: []}}), postDelay: 120});
  await wait(30);
  state.shooting.push(shot(310));
  context.window.ptCloudQueueSave();
  await wait(40);
  state.drillResults.push({id: id(311), batchId: id(312), playerId: PLAYER, date: '2026-11-10', result: 'win', recordedAt: '2026-11-10T12:00:00.000Z'});
  context.window.ptCloudQueueSave();
  await wait(500);
  assert.equal(calls.filter(c => c.url.includes('action=drill_results')).length, 1);
});

test('uploaded drill results are remembered across reloads instead of re-sent', async () => {
  const results = [{id: id(320), batchId: id(321), playerId: PLAYER, date: '2026-11-10', result: 'win', recordedAt: '2026-11-10T12:00:00.000Z'}];
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: results, gameSituations: [], gameSituationShots: []};
  const first = boot({state, snapshot: roster, respond: call => ({ok:true, body:{ok:true, saved: call.body.results.map(r => r.id), rejected: []}})});
  await wait(30);
  first.context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(first.calls.filter(c => c.url.includes('action=drill_results')).length, 1);
  const second = boot({state: {...state, drillResults: [...results]}, snapshot: roster, values: first.values});
  await wait(30);
  second.context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(second.calls.filter(c => c.url.includes('action=drill_results')).length, 0, 'a reload must not re-upload the season');
});

test('an unknown-player rejection keeps the shot queued until the roster catches up', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  let attempts = 0;
  const {context, calls, values} = boot({state, snapshot: roster, respond: call => ++attempts === 1 ? {ok:true, body:{ok:true, saved:[], rejected:[{id: id(330), error:'Unknown player or drill'}]}} : accept(call)});
  await wait(30);
  state.shooting.push(shot(330));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), [id(330)], 'a roster race is not a permanent rejection');
  assert.equal(JSON.parse(values.get('pt_hub_rejected_v1') || '[]').length, 0);
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.deepEqual(JSON.parse(values.get('pt_hub_pending_v1')), []);
  assert.ok(context.window.ptCloudHasShot(id(330)));
});

test('a second tab never erases the first tab\'s pending shots', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const a = boot({state, snapshot: roster, respond: () => ({ok:false, status:503, body:{error:'down'}})});
  await wait(30);
  state.shooting.push(shot(340));
  a.context.window.ptCloudQueueSave();
  await wait(150);
  assert.deepEqual(JSON.parse(a.values.get('pt_hub_pending_v1')), [id(340)]);
  const b = boot({state: {...state, shooting: []}, snapshot: roster, values: a.values, respond: accept});
  await wait(30);
  b.context.window.ptCloudQueueSave();
  await wait(150);
  assert.deepEqual(JSON.parse(a.values.get('pt_hub_pending_v1')), [id(340)], 'tab B does not know this shot and must leave it queued for tab A');
});

test('a failed queue write is reported instead of swallowed', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {context} = boot({state, snapshot: roster, respond: () => ({ok:false, status:503, body:{error:'down'}}), storageThrows: key => key === 'pt_hub_pending_v1'});
  await wait(30);
  state.shooting.push(shot(350));
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.match(context.window.ptCloudStatus().error, /could not (save|record)/i);
});

test('a clean URL without .html still gets the full snapshot on leaderboard pages', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {calls} = boot({page: 'leaderboards', state, snapshot: {...roster, scope: 'full'}});
  await wait(30);
  const first = calls.find(c => c.method === 'GET');
  assert.match(first.url, /scope=full/, 'Vercel serves /leaderboards for leaderboards.html; the scope must not fall back to entry');
});

test('the site root resolves to the entry page scope', async () => {
  const state = {players: [], games: [], shooting: [], court: [], schedule: [], drillResults: [], gameSituations: [], gameSituationShots: []};
  const {calls} = boot({page: '', state, snapshot: roster});
  await wait(30);
  assert.match(calls.find(c => c.method === 'GET').url, /scope=entry/);
});

// ---------- Live Game sync (multi-device) ----------
const SCHED = id(500), GAME = id(501), OTHER_GAME = id(502);
const liveEvent = (n, extra = {}) => ({id: id(n), playerId: PLAYER, team: 'pt', type: 'DREB', label: 'DRB', x: 250, y: 300, recordedAt: `2026-12-04T19:${String(n % 60).padStart(2, '0')}:00.000Z`, source: 'live-game', ...extra});
const liveState = (games = []) => ({players: [], games, shooting: [], court: [], schedule: [{id: SCHED, date: '2026-12-04', opponent: 'Herron', time: '19:30', location: 'Away'}], drillResults: [], gameSituations: [], gameSituationShots: []});
const liveGame = (extra = {}) => ({id: GAME, scheduleId: SCHED, date: '2026-12-04', opponent: 'Herron', events: [], updatedAt: '2026-12-04T19:00:00.000Z', ...extra});
const syncs = calls => calls.filter(c => c.url.includes('action=live_game_sync'));
const plain = value => JSON.parse(JSON.stringify(value));
const echo = call => ({ok:true, body:{ok:true, game: {...call.body.game, updatedAt: new Date().toISOString()}}});

test('a seeded Live Game stays local until its schedule row is shared', async () => {
  const game = liveGame({scheduleId: 'pt-2026-12-12', date: '2026-12-12', opponent: 'ISMHS', events: [liveEvent(30)]});
  const state = liveState([game]);
  state.schedule = [{id: game.scheduleId, date: game.date, opponent: game.opponent}];
  const values = new Map([['pt-live-pending-sync-v1', JSON.stringify([game.id])]]);
  const {context, calls} = boot({page: 'live-game.html', state, values, respond: echo});
  await wait(200);
  context.window.ptCloudQueueLiveGameSave(game);
  await wait(200);
  assert.equal(syncs(calls).length, 0);
  assert.deepEqual(JSON.parse(values.get('pt-live-pending-sync-v1')), []);
  assert.equal(state.games[0].events[0].id, id(30));
});

test('a shared schedule row adopts and uploads entries from the seeded Live Game', async () => {
  const game = liveGame({scheduleId: 'pt-2026-12-12', date: '2026-12-12', opponent: 'ISMHS', events: [liveEvent(31)]});
  const state = liveState([game]);
  state.schedule = [{id: game.scheduleId, date: game.date, opponent: game.opponent}];
  const shared = {id: SCHED, date: game.date, opponent: game.opponent, time: '19:30', location: 'Away'};
  const {calls} = boot({page: 'live-game.html', state, snapshot: {scope: 'schedule', scheduleRecords: [{payload: {schedule: [shared], games: []}}]}, respond: echo});
  await wait(350);
  assert.equal(state.games[0].scheduleId, SCHED);
  assert.ok(syncs(calls).some(call => call.body.game.events.some(event => event.id === id(31))));
});

test('a shared game keeps the seeded device entries when it has a different game id', async () => {
  const game = liveGame({scheduleId: 'pt-2026-12-12', date: '2026-12-12', opponent: 'ISMHS', events: [liveEvent(32)]});
  const state = liveState([game]);
  state.schedule = [{id: game.scheduleId, date: game.date, opponent: game.opponent}];
  const shared = {id: SCHED, date: game.date, opponent: game.opponent, time: '19:30', location: 'Away'};
  const remoteGame = {...game, id: OTHER_GAME, scheduleId: SCHED, events: [liveEvent(33)]};
  const {calls} = boot({page: 'live-game.html', state, snapshot: {scope: 'schedule', scheduleRecords: [{payload: {schedule: [shared], games: [remoteGame]}}]}, respond: echo});
  await wait(350);
  assert.equal(state.games.length, 1);
  assert.equal(state.games[0].id, OTHER_GAME);
  assert.deepEqual(new Set(state.games[0].events.map(event => event.id)), new Set([id(32), id(33)]));
  assert.ok(syncs(calls).some(call => call.body.game.events.some(event => event.id === id(32))));
});

test('an entry recorded while a live sync is in flight is sent without another tap', async () => {
  const state = liveState();
  const {context, calls} = boot({page: 'live-game.html', state, respond: echo, postDelay: 400});
  await wait(30);
  const game = liveGame({events: [liveEvent(1)]});
  context.window.ptCloudQueueLiveGameSave(game);
  await wait(150);
  assert.equal(syncs(calls).length, 1, 'first sync is in flight');
  // The second save's timer fires while the first request is still out.
  context.window.ptCloudQueueLiveGameSave({...game, events: [liveEvent(1), liveEvent(2)]});
  await wait(1200);
  assert.equal(syncs(calls).length, 2, 'the second tap goes up once the first sync lands');
  assert.deepEqual(syncs(calls)[1].body.game.events.map(e => e.id), [id(1), id(2)]);
});

test('a refused live sync is reported and not retried, while an outage is retried', async () => {
  const refused = boot({page: 'live-game.html', state: liveState(), respond: () => ({ok:false, status:400, body:{error:'Unknown opponent player'}})});
  await wait(30);
  refused.context.window.ptCloudQueueLiveGameSave(liveGame({events: [liveEvent(3)]}));
  await wait(1500);
  assert.equal(syncs(refused.calls).length, 1, 'a 400 is never retried on a timer');
  assert.match(refused.context.window.ptCloudStatus().error, /: Unknown opponent player\. They stay on this device\./, 'the server reason ends its sentence before the next one starts');
  const dotted = boot({page: 'live-game.html', state: liveState(), respond: () => ({ok:false, status:400, body:{error:'Too many events. '}})});
  await wait(30);
  dotted.context.window.ptCloudQueueLiveGameSave(liveGame({events: [liveEvent(6)]}));
  await wait(1500);
  assert.match(dotted.context.window.ptCloudStatus().error, /: Too many events\. They stay on this device\./);
  assert.ok(!/\.\./.test(dotted.context.window.ptCloudStatus().error), 'a reason that already ends in a period gets no second one');
  let attempts = 0;
  const outage = boot({page: 'live-game.html', state: liveState(), respond: call => ++attempts === 1 ? {ok:false, status:503, body:{error:'down'}} : echo(call)});
  await wait(30);
  outage.context.window.ptCloudQueueLiveGameSave(liveGame({events: [liveEvent(4)]}));
  await wait(1500);
  assert.equal(syncs(outage.calls).length, 2, 'a 503 is retried with backoff');
  assert.equal(outage.context.window.ptCloudStatus().error, '');
});

test('unsent live changes survive a reload and are sent by the next page load', async () => {
  const game = liveGame({events: [liveEvent(5)]});
  const first = boot({page: 'live-game.html', state: liveState([game]), respond: () => ({ok:false, status:503, body:{error:'down'}})});
  await wait(30);
  first.context.window.ptCloudQueueLiveGameSave(game);
  await wait(200);
  assert.deepEqual(JSON.parse(first.values.get('pt-live-pending-sync-v1')), [GAME]);
  const second = boot({page: 'live-game.html', state: liveState([JSON.parse(JSON.stringify(game))]), values: first.values, respond: echo});
  await wait(300);
  assert.ok(syncs(second.calls).some(c => c.body.game.events.some(e => e.id === id(5))), 'the reloaded page re-sends the waiting entry');
  assert.deepEqual(JSON.parse(second.values.get('pt-live-pending-sync-v1')), []);
});

test('a snapshot missing this device\'s entries or undos triggers a send whatever the clocks say', async () => {
  const shared = liveGame({events: [liveEvent(6)], updatedAt: '2030-01-01T00:00:00.000Z'});
  const local = liveGame({events: [liveEvent(6), liveEvent(7)], deletedEventIds: [id(8)], updatedAt: '2026-12-04T19:00:00.000Z'});
  const {calls} = boot({page: 'live-game.html', state: liveState([local]), snapshot: {scope: 'schedule', scheduleRecords: [{payload: {schedule: liveState().schedule, games: [shared]}}]}, respond: echo});
  await wait(300);
  const sent = syncs(calls).at(-1);
  assert.ok(sent, 'the newer server clock must not hide the unsent entry');
  assert.ok(sent.body.game.events.some(e => e.id === id(7)));
  assert.ok(sent.body.game.deletedEventIds.includes(id(8)));
});

test('a reply naming another game id for the same scheduled game re-keys the local game and its own entries', async () => {
  const values = new Map([['pt-live-own-events-v1', JSON.stringify({[OTHER_GAME]: [id(9)]})]]);
  const local = liveGame({id: OTHER_GAME, events: [liveEvent(9)]});
  const state = liveState([local]);
  const {context, calls} = boot({page: 'live-game.html', state, values, entries: true, respond: call => ({ok:true, body:{ok:true, game: {...call.body.game, id: GAME, events: [liveEvent(10), ...call.body.game.events], updatedAt: new Date().toISOString()}}})});
  await wait(30);
  context.window.ptCloudQueueLiveGameSave(local);
  await wait(400);
  assert.equal(syncs(calls)[0].body.game.id, OTHER_GAME);
  assert.deepEqual(plain(state.games.map(g => g.id)), [GAME], 'one game, under the shared id');
  assert.deepEqual(plain(state.games[0].events.map(e => e.id).sort()), [id(9), id(10)]);
  assert.deepEqual(JSON.parse(values.get('pt-live-own-events-v1')), {[GAME]: [id(9)]});
});

test('the merge keeps the edited copy of an entry and unions opponent rosters minus removals', async () => {
  const {context} = boot({state: liveState()});
  await wait(30);
  const opp = n => ({id: `opponent-${id(n)}`, name: 'Opp ' + n, number: String(n % 99)});
  const edited = liveEvent(11, {type: 'THREE_M', rev: 2, editedAt: '2026-12-04T19:30:00Z'});
  const local = [liveGame({events: [edited, liveEvent(12, {team: 'opponent', playerId: opp(21).id})], opponentPlayers: [opp(20), opp(21)], deletedOpponentPlayerIds: []})];
  const remote = [liveGame({events: [liveEvent(11)], opponentPlayers: [opp(20), opp(22)], deletedOpponentPlayerIds: [opp(21).id]})];
  const [merged] = context.window.ptCloudMergeGames(local, remote);
  assert.equal(merged.events.find(e => e.id === id(11)).rev, 2, 'a stale copy never undoes a coach edit');
  assert.deepEqual(plain(merged.opponentPlayers.map(p => p.id)), [opp(20).id, opp(22).id]);
  assert.ok(!merged.events.some(e => e.id === id(12)), 'entries of a removed opponent player go with the player');
  assert.ok(!merged.deletedEventIds.includes(id(12)), 'the server tombstones a removed player\'s entries from its own copy, so the device never sends one');
  // A coach moved entry 23 from opponent 21 to opponent 22. A stale copy still under 21 must not take it away with 21.
  const [moved] = context.window.ptCloudMergeGames([liveGame({events: [liveEvent(23, {team: 'opponent', playerId: opp(21).id})], deletedOpponentPlayerIds: [opp(21).id]})], [liveGame({events: [liveEvent(23, {team: 'opponent', playerId: opp(22).id, rev: 1})], opponentPlayers: [opp(21), opp(22)]})]);
  assert.deepEqual(plain(moved.events.map(e => [e.id, e.playerId])), [[id(23), opp(22).id]]);
  assert.deepEqual(plain(moved.deletedEventIds), []);
});

test('an open coach page does not push the schedule when only key order or lineup fields differ', async () => {
  const shared = {id: GAME, scheduleId: SCHED, opponent: 'Herron', date: '2026-12-04', events: [liveEvent(13)], teamScore: 0};
  const local = {teamScore: 0, events: [liveEvent(13)], date: '2026-12-04', opponent: 'Herron', scheduleId: SCHED, id: GAME, liveLineups: {pt: ['', '', '', '', ''], opponent: ['', '', '', '', '']}, liveActive: null};
  const state = liveState([local]);
  const coach = {PTCoachAccess: {isUnlocked: () => true, cloudCredential: () => '232323'}};
  const {context, calls} = boot({page: 'coach-review.html', state, windowExtra: coach, snapshot: {scope: 'coach', scheduleRecords: [{payload: {schedule: state.schedule, games: [shared]}}]}});
  await wait(60);
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(calls.filter(c => c.url.includes('action=schedule_sync')).length, 0);
  state.games[0].hudlUrl = 'https://www.hudl.com/video/1';
  context.window.ptCloudQueueSave();
  await wait(150);
  assert.equal(calls.filter(c => c.url.includes('action=schedule_sync')).length, 1, 'a real coach change still goes up');
});

test('a coach entry edit sends the code and expected rev, then merges the returned game', async () => {
  const state = liveState([liveGame({events: [liveEvent(14), liveEvent(15)], teamScore: 0})]);
  const {context, calls} = boot({page: 'live-game.html', state, entries: true, respond: call => call.url.includes('live_game_event_edit') ? {ok:true, body:{ok:true, game: liveGame({events: [liveEvent(14, {type: 'TWO_M', rev: 1})], deletedEventIds: [id(15)], teamScore: 2})}} : echo(call)});
  await wait(30);
  const game = await context.window.ptCloudEditLiveGameEvent({scheduleId: SCHED, gameId: GAME, eventId: id(14), expectedRev: 0, patch: {type: 'TWO_M'}, coachCode: '232323'});
  const call = calls.find(c => c.url.includes('action=live_game_event_edit'));
  assert.equal(call.headers['X-Coach-Access-Code'], '232323');
  assert.deepEqual(call.body, {scheduleId: SCHED, gameId: GAME, eventId: id(14), expectedRev: 0, patch: {type: 'TWO_M'}});
  assert.equal(game.teamScore, 2);
  assert.deepEqual(plain(state.games[0].events.map(e => [e.id, e.type, e.rev])), [[id(14), 'TWO_M', 1]]);
  const refused = boot({page: 'live-game.html', state: liveState([liveGame()]), respond: call => call.url.includes('live_game_event_edit') ? {ok:false, status:409, body:{error:'This entry changed on another device. Reload the entries and try again.'}} : echo(call)});
  await wait(30);
  await assert.rejects(refused.context.window.ptCloudEditLiveGameEvent({scheduleId: SCHED, gameId: GAME, eventId: id(14), expectedRev: 0, remove: true, coachCode: 'x'}), error => error.status === 409 && /changed on another device/.test(error.message));
});

test('a coach edit goes to the shared game id when a flush moves the game there after the dialog opened', async () => {
  const local = liveGame({id: OTHER_GAME, events: [liveEvent(24)]});
  const state = liveState([local]);
  const {context, calls} = boot({page: 'live-game.html', state, entries: true, respond: call => {
    if (call.url.includes('live_game_sync')) return {ok:true, body:{ok:true, game: {...call.body.game, id: GAME, updatedAt: new Date().toISOString()}}};
    return call.body.gameId === GAME ? {ok:true, body:{ok:true, game: liveGame({events: [liveEvent(24, {type: 'OREB', rev: 1})]})}} : {ok:false, status:404, body:{error:'Game record was not found'}};
  }});
  await wait(30);
  context.window.ptCloudQueueLiveGameSave(local);
  await context.window.ptCloudEditLiveGameEvent({scheduleId: SCHED, gameId: OTHER_GAME, eventId: id(24), expectedRev: 0, patch: {type: 'OREB'}, coachCode: '232323'});
  assert.deepEqual(calls.filter(c => c.url.includes('live_game_event_edit')).map(c => c.body.gameId), [GAME], 'the edit names the id the flush moved the game to');
  assert.deepEqual(plain(state.games.map(g => [g.id, g.events[0].type])), [[GAME, 'OREB']]);
});

test('a coach edit refused with 404 under an offline game id refreshes once and is sent under the shared id', async () => {
  const snapshot = {scope: 'schedule', scheduleRecords: [{payload: {schedule: liveState().schedule, games: []}}]};
  const state = liveState([{id: OTHER_GAME, scheduleId: SCHED, date: '2026-12-04', opponent: 'Herron', events: []}]);
  const {context, calls} = boot({page: 'live-game.html', state, snapshot, entries: true, respond: call => call.body.gameId === GAME ? {ok:true, body:{ok:true, game: liveGame({events: [liveEvent(25, {type: 'OREB', rev: 1})]})}} : {ok:false, status:404, body:{error:'Game record was not found'}}});
  await wait(30);
  snapshot.scheduleRecords = [{payload: {schedule: liveState().schedule, games: [liveGame({events: [liveEvent(25)]})]}}];
  await context.window.ptCloudEditLiveGameEvent({scheduleId: SCHED, gameId: OTHER_GAME, eventId: id(25), expectedRev: 0, patch: {type: 'OREB'}, coachCode: '232323'});
  assert.deepEqual(calls.filter(c => c.url.includes('live_game_event_edit')).map(c => c.body.gameId), [OTHER_GAME, GAME]);
  assert.deepEqual(plain(state.games.map(g => g.id)), [GAME]);
  const missing = boot({page: 'live-game.html', state: liveState([liveGame()]), respond: call => call.url.includes('live_game_event_edit') ? {ok:false, status:404, body:{error:'Game record was not found'}} : echo(call)});
  await wait(30);
  await assert.rejects(missing.context.window.ptCloudEditLiveGameEvent({scheduleId: SCHED, gameId: GAME, eventId: id(25), expectedRev: 0, remove: true, coachCode: 'x'}), error => error.status === 404);
  assert.equal(missing.calls.filter(c => c.url.includes('live_game_event_edit')).length, 1, 'no second try when the refresh finds the same id');
});

test('an undo or opponent removal the server never saw does not resend the game on every refresh', async () => {
  const opponent = `opponent-${id(26)}`;
  const shared = liveGame({events: [liveEvent(27)], updatedAt: '2026-12-04T19:10:00.000Z'});
  const quiet = liveGame({events: [liveEvent(27)], deletedEventIds: [id(28)], deletedOpponentPlayerIds: [opponent]});
  const idle = boot({page: 'live-game.html', state: liveState([quiet]), snapshot: {scope: 'schedule', scheduleRecords: [{payload: {schedule: liveState().schedule, games: [shared]}}]}, respond: echo});
  await wait(60);
  for (let n = 0; n < 3; n++) { for (const fn of idle.windowListeners['pt-coach-unlocked'] || []) await fn(); await wait(200); }
  assert.equal(syncs(idle.calls).length, 0, 'nothing on this device is missing from the server copy');
  const undo = boot({page: 'live-game.html', state: liveState([liveGame({events: [], deletedEventIds: [id(27)]})]), snapshot: {scope: 'schedule', scheduleRecords: [{payload: {schedule: liveState().schedule, games: [shared]}}]}, respond: echo});
  await wait(300);
  assert.equal(syncs(undo.calls).length, 1, 'an undo of an entry the server holds is still sent');
  const sharedRoster = liveGame({events: [liveEvent(27)], opponentPlayers: [{id: opponent, name: 'Opp', number: '3'}], updatedAt: '2026-12-04T19:10:00.000Z'});
  const removal = boot({page: 'live-game.html', state: liveState([liveGame({events: [liveEvent(27)], opponentPlayers: [], deletedOpponentPlayerIds: [opponent]})]), snapshot: {scope: 'schedule', scheduleRecords: [{payload: {schedule: liveState().schedule, games: [sharedRoster]}}]}, respond: echo});
  await wait(300);
  assert.equal(syncs(removal.calls).length, 1, 'a removal of an opponent the server lists is still sent');
});

test('a live sync never carries the final flag or coach-owned box score fields', async () => {
  const {context, calls} = boot({page: 'live-game.html', state: liveState(), respond: echo});
  await wait(30);
  context.window.ptCloudQueueLiveGameSave(liveGame({events: [liveEvent(29)], played: true, final: true, playerStats: [{playerId: PLAYER, pts: 9}], opponentPlayerStats: [], statsImport: {source: 'hudl'}, starters: [PLAYER]}));
  await wait(300);
  const body = syncs(calls)[0].body.game;
  for (const key of ['final', 'playerStats', 'opponentPlayerStats', 'statsImport', 'starters']) assert.equal(key in body, false, key);
  assert.equal(body.played, true);
  assert.deepEqual(body.events.map(e => e.id), [id(29)]);
});
