const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const frontend = path.join(__dirname, '..', 'PT_Hub_Complete_Handoff_2026-11-04', '01_STUDENTS', 'frontend', 'assets');
const load = () => { const context = {}; vm.runInNewContext(fs.readFileSync(path.join(frontend, 'live-game-entries.js'), 'utf8'), context); return context.PTLiveGameEntries; };
const profiles = () => { const context = {state: {players: [], games: []}, document: {body: {dataset: {}}, getElementById: () => null}, dateInRange: () => true}; context.window = context; vm.runInNewContext(fs.readFileSync(path.join(frontend, 'profiles.js'), 'utf8') + '\nglobalThis.court={zoneAt:courtZoneAt,matchesZone:courtShotTypeMatchesZone};', context); return context.court; };
const plain = value => JSON.parse(JSON.stringify(value));
const storage = (values = new Map()) => ({values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value))});
const event = (id, extra = {}) => ({id, playerId: 'p1', team: 'pt', type: 'TWO_M', x: 250, y: 40, recordedAt: '2026-12-04T19:00:00.000Z', ...extra});

test('Undo targets the newest entry this device recorded, never a newer entry from another device', () => {
  const api = load();
  let own = api.addOwn({}, 'g1', 'a1');
  own = api.addOwn(own, 'g1', 'a2');
  const events = [event('a1'), event('a2'), event('b1')];
  assert.equal(api.undoTarget(events, api.ownIds(own, 'g1')).id, 'a2', 'b1 came from the other device');
  assert.equal(api.undoTarget(events.filter(e => e.id !== 'a2'), api.ownIds(own, 'g1')).id, 'a1', 'an entry already undone or deleted is skipped');
  assert.equal(api.undoTarget([event('b1')], api.ownIds(own, 'g1')), null, 'nothing of ours left means Undo stays off');
  assert.equal(api.undoTarget(events, api.ownIds(own, 'other-game')), null);
});

test('own-entry lists persist, stay capped, and move with a re-keyed game', () => {
  const api = load(), store = storage();
  for (let n = 0; n < api.OWN_CAP + 20; n++) api.remember(store, 'old', 'e' + n);
  const saved = JSON.parse(store.values.get(api.OWN_KEY));
  assert.equal(saved.old.length, api.OWN_CAP);
  assert.equal(saved.old.at(-1), 'e' + (api.OWN_CAP + 19));
  const small = storage();
  api.remember(small, 'old', 'o1'); api.remember(small, 'old', 'o2'); api.remember(small, 'new', 'n1');
  const moved = api.rekey(small, 'old', 'new');
  assert.equal(moved.old, undefined);
  assert.deepEqual(plain(moved.new), ['n1', 'o1', 'o2'], 'the moved ids keep their order after the ids already there');
  assert.deepEqual(JSON.parse(small.values.get(api.OWN_KEY)), {new: ['n1', 'o1', 'o2']});
  assert.deepEqual(plain(api.readOwn(storage(new Map([[api.OWN_KEY, '{broken']])))), {}, 'corrupt storage reads as empty');
});

test('points delta follows the entry\'s own team for edits and deletes', () => {
  const api = load();
  assert.deepEqual(plain(api.pointsDelta(event('a', {type: 'TWO_M'}), {type: 'THREE_M'})), {pt: 1, opponent: 0});
  assert.deepEqual(plain(api.pointsDelta(event('a', {team: 'opponent', type: 'THREE_M'}), {type: 'THREE_X'})), {pt: 0, opponent: -3});
  assert.deepEqual(plain(api.pointsDelta(event('a', {type: 'FT_M'}), null, true)), {pt: -1, opponent: 0});
  assert.deepEqual(plain(api.pointsDelta(event('a', {type: 'DREB'}), {playerId: 'p2'})), {pt: 0, opponent: 0});
});

test('buildPatch sends only what changed and keeps shot flags in step with type and spot', () => {
  const api = load(), court = profiles();
  const rim = event('a', {type: 'TWO_M', x: 250, y: 40, inPaint: true});
  assert.deepEqual(plain(api.buildPatch(rim, {playerId: 'p2', type: 'TWO_M', x: 250, y: 40}, court)), {patch: {playerId: 'p2'}});
  assert.deepEqual(plain(api.buildPatch(rim, {playerId: 'p1', type: 'TWO_X', x: 250, y: 40}, court)), {patch: {type: 'TWO_X', inPaint: false, fastBreak: false}});
  assert.deepEqual(plain(api.buildPatch(rim, {playerId: 'p1', type: 'TWO_M', fastBreak: true, x: 250, y: 40}, court)), {patch: {fastBreak: true}});
  const three = api.buildPatch(rim, {playerId: 'p1', type: 'THREE_M', fastBreak: true, x: 250, y: 440}, court);
  assert.deepEqual(plain(three), {patch: {type: 'THREE_M', x: 250, y: 440, fastBreak: true, inPaint: false}}, 'the server needs both coordinates whenever the spot moves');
  assert.deepEqual(plain(api.buildPatch(rim, {playerId: 'p1', type: 'TWO_M', x: 255, y: 40}, court)), {patch: {x: 255, y: 40, fastBreak: false, inPaint: true}}, 'a one-axis nudge still sends x and y');
  assert.deepEqual(plain(api.buildPatch(event('d', {type: 'TWO_X', x: 250, y: 230}), {playerId: 'p1', type: 'TWO_X', x: 250, y: 200}, court)), {patch: {x: 250, y: 200, fastBreak: false, inPaint: false}});
  assert.match(api.buildPatch(rim, {playerId: 'p1', type: 'THREE_M', x: 250, y: 40}, court).error, /inside the 3-point line/);
  assert.match(api.buildPatch(event('b', {type: 'THREE_X', x: 250, y: 440}), {playerId: 'p1', type: 'TWO_X', x: 250, y: 440}, court).error, /beyond the 3-point line/);
  assert.deepEqual(plain(api.buildPatch(event('c', {type: 'DREB', x: 250, y: 440}), {playerId: 'p1', type: 'FT_M', fastBreak: true, x: 250, y: 440}, court)), {patch: {type: 'FT_M', fastBreak: false, inPaint: false}}, 'free throws and non-shots never carry a fast break');
  assert.match(api.buildPatch(rim, {playerId: 'p1', type: 'TWO_M', x: 250, y: 40}, court).error, /Nothing changed/);
  assert.match(api.buildPatch(rim, {playerId: '', type: 'TWO_M', x: 250, y: 40}, court).error, /Choose a player/);
  assert.match(api.buildPatch(rim, {playerId: 'p1', type: 'DUNK', x: 250, y: 40}, court).error, /Choose a stat type/);
  assert.match(api.buildPatch(rim, {playerId: 'p1', type: 'TWO_M', x: 2, y: 40}, court).error, /off the court/);
});

test('the entry list is newest first, filters by team, skips resets, and marks edits', () => {
  const api = load();
  const events = [event('a', {recordedAt: '2026-12-04T19:00:00Z'}), event('b', {team: 'opponent', recordedAt: '2026-12-04T19:02:00Z'}), event('c', {recordedAt: '2026-12-04T19:01:00Z', rev: 1}), event('r', {type: 'RESET_SCORE', recordedAt: '2026-12-04T19:03:00Z'})];
  assert.deepEqual(plain(api.listEntries(events).map(e => e.id)), ['b', 'c', 'a']);
  assert.deepEqual(plain(api.listEntries(events, 'pt').map(e => e.id)), ['c', 'a']);
  assert.deepEqual(plain(api.listEntries(events, 'opponent').map(e => e.id)), ['b']);
  assert.equal(api.isEdited(events[2]), true);
  assert.equal(api.isEdited(events[0]), false);
  assert.equal(api.describe(event('d', {type: 'THREE_M', fastBreak: true}), {playerName: '#4 Sam', teamName: 'Park Tudor'}), 'Fast Break 3 · #4 Sam · Park Tudor');
});

test('the live page wires the entry editor and keeps HTML escaping on user values', () => {
  const live = fs.readFileSync(path.join(frontend, 'live-game.js'), 'utf8'), html = fs.readFileSync(path.join(frontend, '..', 'live-game.html'), 'utf8');
  for (const id of ['liveEditEntries', 'liveEntriesDialog', 'liveEntriesList', 'liveEntryDialog', 'liveEntryForm', 'liveEntryPlayer', 'liveEntryType', 'liveEntryFastBreak', 'liveEntryUseDot', 'liveEntryCodeWrap', 'liveEntryCode', 'liveEntrySave', 'liveEntryDelete', 'liveEntryCancel', 'liveEntryStatus']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.indexOf('live-game-entries.js') < html.indexOf('assets/live-game.js'), 'helpers load before the page script');
  assert.ok(!new RegExp('gr' + 'ok', 'i').test(live + html));
  for (const piece of ['esc(name)', 'esc(entriesApi.typeLabel(', 'esc(event.id)', 'esc(playerLabel(player))']) assert.ok(live.includes(piece), piece);
});

test('removing an opponent player leaves tombstones to the server, so a coach reassignment survives', () => {
  const live = fs.readFileSync(path.join(frontend, 'live-game.js'), 'utf8');
  const start = live.indexOf('function removeOpponentPlayer('), end = /\r?\n }\r?\n/g;
  end.lastIndex = start;
  const body = live.slice(start, end.exec(live).index);
  assert.ok(start > 0 && body.includes('deletedOpponentPlayerIds'), 'the removal still travels as a player tombstone');
  assert.ok(!body.includes('deletedEventIds'), 'no entry tombstones from a copy that may be stale');
  assert.ok(/gameId:game\.id/.test(live), 'an entry edit names the game id the page holds now');
});

test('an entry keeps the name of the button that recorded it and the label the server stores', () => {
  const api = load();
  const live = fs.readFileSync(path.join(frontend, 'live-game.js'), 'utf8');
  const server = fs.readFileSync(path.join(frontend, '..', '..', 'supabase', 'functions', 'pt-hub', 'live-event-edit.ts'), 'utf8');
  const buttons = new Map([...live.slice(live.indexOf(']]:[', live.indexOf('const actions=')), live.indexOf('\n ];', live.indexOf('const actions='))).matchAll(/\['([A-Z_]+)','([^']+)'\]/g)].map(m => [m[1], m[2]]));
  const stored = Object.fromEntries([...server.match(/LIVE_EVENT_LABELS[^=]*=\{([^}]*)\}/)[1].matchAll(/([A-Z_]+):"([^"]+)"/g)].map(m => [m[1], m[2]]));
  assert.equal(api.TYPES.length, Object.keys(stored).length, 'the edit dialog offers every type the server accepts');
  for (const [type, label] of api.TYPES) {
    assert.equal(label, buttons.get(type), `${type} matches its Quick Stats button`);
    assert.equal(label, stored[type], `${type} matches the server label`);
    assert.equal(api.typeLabel(type), label);
  }
  assert.equal(api.typeLabel('TWO_M', true), buttons.get('FAST_TWO'));
  assert.equal(api.typeLabel('THREE_M', true), buttons.get('FAST_THREE'));
  assert.equal(api.typeLabel('TWO_M', true), 'Fast Break 2');
  assert.equal(api.typeLabel('FT_M', true), 'Free Throw Make', 'a free throw never reads as a fast break');
  for (const old of ['Made 2', 'Missed 2', 'Made 3', 'Missed 3', 'free throw', 'Offensive rebound', 'Defensive rebound', '(fast break)']) {
    assert.ok(!fs.readFileSync(path.join(frontend, 'live-game-entries.js'), 'utf8').includes(old), old);
  }
});

test('after a redraw, focus returns to the same entry, or to the row that took its place', () => {
  const api = load();
  assert.equal(api.focusAfterRedraw(['c', 'b', 'a'], 'b', 1), 'b');
  assert.equal(api.focusAfterRedraw(['d', 'c', 'b', 'a'], 'b', 1), 'b', 'a newer entry from another device pushes the row down, and focus follows the entry');
  assert.equal(api.focusAfterRedraw(['c', 'a'], 'b', 1), 'a', 'the focused entry was deleted elsewhere, so the row now in its place takes focus');
  assert.equal(api.focusAfterRedraw(['c'], 'b', 4), 'c', 'an index past the end lands on the last row');
  assert.equal(api.focusAfterRedraw([], 'b', 0), null, 'an empty list hands focus to a fixed control');
  assert.equal(api.focusAfterRedraw(['c', 'a'], 'b'), 'c');
});

test('the entry list keeps keyboard focus through a sync redraw and after the edit dialog closes', () => {
  const live = fs.readFileSync(path.join(frontend, 'live-game.js'), 'utf8');
  const start = live.indexOf('function renderEntries('), body = live.slice(start, live.indexOf('\n }\n', start));
  const replace = body.indexOf('node.innerHTML=html');
  assert.ok(replace > 0);
  assert.ok(body.indexOf('document.activeElement') > 0 && body.indexOf('document.activeElement') < replace, 'the focused Edit button is read before the rows are replaced');
  assert.ok(body.indexOf('focusEntry(') > replace, 'focus goes back after the rows are replaced');
  assert.match(live, /\$\('liveEntryDialog'\)\.addEventListener\('close',/, 'closing the edit dialog returns focus to the entry, even if its old button was replaced');
});

test('live-game.html loads changed shared scripts under the current cache key', () => {
  const html = fs.readFileSync(path.join(frontend, '..', 'live-game.html'), 'utf8');
  const key = asset => (html.match(new RegExp(`assets/${asset.replace('.', '\\.')}\\?v=([^"]+)"`)) || [])[1];
  for (const asset of ['profiles.js', 'app.js', 'season-schedule.js', 'live-game-entries.js', 'live-game.js', 'cloud.js', 'styles.css'])
    assert.equal(key(asset), ['cloud.js', 'live-game.js'].includes(asset) ? 'seeded-sync-1' : ['app.js', 'season-schedule.js'].includes(asset) ? 'ismhs-live-1' : 'entry-edits-1', asset);
});
