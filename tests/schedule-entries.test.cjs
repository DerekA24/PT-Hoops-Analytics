const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const assets = path.join(__dirname, '..', 'PT_Hub_Complete_Handoff_2026-11-04', '01_STUDENTS', 'frontend', 'assets');
const read = name => fs.readFileSync(path.join(assets, name), 'utf8');
const app = read('app.js'), scheduleSource = read('schedule.js'), submissions = read('coach-submissions.js');
const entriesStart = app.indexOf('window.PTScheduleGameEntries=');
const entriesEnd = /\r?\n};\r?\n/g;
entriesEnd.lastIndex = entriesStart;
const entriesClose = entriesEnd.exec(app);
const entriesSource = app.slice(entriesStart, entriesClose.index + entriesClose[0].length);
const appLine = prefix => app.split('\n').find(line => line.startsWith(prefix));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const SHARED = '7b0c6a52-3f7e-4d4a-9a55-0d6f2f6f0001';
const SHARED_GAME = '7b0c6a52-3f7e-4d4a-9a55-0d6f2f6f0002';
const PLAYER = '7b0c6a52-3f7e-4d4a-9a55-0d6f2f6f0003';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function entries(state, options, page) {
  const context = {state, document: {body: {dataset: page ? {page} : {}}}};
  context.window = context;
  vm.runInNewContext(entriesSource, context);
  return context.PTScheduleGameEntries(options);
}

test('a shared schedule row replaces the seeded row for the same game even when the time differs', () => {
  const state = {
    schedule: [
      {id: 'pt-2026-12-04', date: '2026-12-04', time: '19:30', opponent: 'Herron*', location: 'Away'},
      {id: SHARED, date: '2026-12-04', time: '18:00', opponent: 'Herron', location: 'Away'},
    ],
    games: [],
  };
  assert.deepEqual(Array.from(entries(state), entry => entry.key), ['s:' + SHARED]);
});

test('a seeded row with no shared copy still shows on the Schedule page', () => {
  const state = {schedule: [{id: 'pt-2026-12-12', date: '2026-12-12', time: '19:30', opponent: 'ISMHS', location: 'Away'}], games: []};
  assert.deepEqual(Array.from(entries(state), entry => entry.key), ['s:pt-2026-12-12']);
});

test('a shared row wins a tie against a seeded row with the same date, time, and place', () => {
  const row = {date: '2026-12-04', time: '19:30', opponent: 'Herron*', location: 'Away'};
  const state = {schedule: [{id: 'pt-2026-12-04', ...row}, {id: SHARED, ...row}], games: []};
  assert.deepEqual(Array.from(entries(state), entry => entry.key), ['s:' + SHARED]);
});

test('Live Game offers a seeded game until a shared copy replaces it', () => {
  const state = {
    schedule: [
      {id: 'pt-2026-12-12', date: '2026-12-12', time: '19:30', opponent: 'ISMHS', location: 'Away'},
      {id: SHARED, date: '2026-12-04', time: '19:30', opponent: 'Herron*', location: 'Away'},
    ],
    games: [
      {id: 'local-game', scheduleId: 'pt-2026-12-12', date: '2026-12-12', opponent: 'ISMHS', events: []},
      {id: SHARED_GAME, scheduleId: SHARED, date: '2026-12-04', opponent: 'Herron*', events: []},
    ],
  };
  const live = entries(state, {liveEntry: true});
  assert.deepEqual(Array.from(live, entry => entry.key), ['s:' + SHARED, 's:pt-2026-12-12']);
  assert.equal(live[0].game.id, SHARED_GAME);
  assert.equal(live[1].game.id, 'local-game');
  assert.deepEqual(Array.from(entries(state, undefined, 'live-game'), entry => entry.key), ['s:' + SHARED, 's:pt-2026-12-12']);
  assert.equal(entries(state).length, 2);
});

test('Live Game hides a seeded game when its shared copy has a different start time', () => {
  const state = {
    schedule: [
      {id: 'pt-2026-12-12', date: '2026-12-12', time: '19:30', opponent: 'ISMHS', location: 'Away'},
      {id: SHARED, date: '2026-12-12', time: '18:00', opponent: 'ISMHS', location: 'Away'},
    ],
    games: [{id: 'local-game', scheduleId: 'pt-2026-12-12', date: '2026-12-12', opponent: 'ISMHS', events: []}],
  };
  assert.deepEqual(Array.from(entries(state, {liveEntry: true}), entry => entry.key), ['s:' + SHARED]);
});

test('a browser with an older seed marker receives missing season games', () => {
  const source = read('season-schedule.js');
  const values = new Map([['pt-schedule-2026-27-seed-v1', 'done']]);
  const state = {schedule: [{id: SHARED, date: '2026-12-04', time: '19:30', opponent: 'Herron*'}], games: []};
  const context = {state, localStorage: {getItem: key => values.get(key), setItem: (key, value) => values.set(key, value)}, save() {}};
  context.window = context;
  vm.runInNewContext(source, context);
  context.seedSeasonSchedule();
  assert.equal(state.schedule.filter(row => row.opponent === 'ISMHS').length, 1);
  assert.equal(state.schedule.filter(row => row.opponent === 'Herron*').length, 1);
});

function element(id) {
  return {id, value: '', textContent: '', innerHTML: '', checked: false, hidden: false, disabled: false, files: [], dataset: {}, style: {}, open: false,
    addEventListener() {}, close() { this.open = false; }, showModal() { this.open = true; }, focus() {}, click() {}, reset() {}};
}

function scheduleHarness(state, confirmAnswer) {
  const elements = new Map(), prompts = [];
  const $ = id => { if (!elements.has(id)) elements.set(id, element(id)); return elements.get(id); };
  const context = {
    state, $, esc, Intl, URL,
    document: {getElementById: $, querySelectorAll: () => [], visibilityState: 'visible'},
    PTCoachAccess: {isUnlocked: () => true},
    uid: () => crypto.randomUUID(), today: () => '2026-12-05', save() {}, csvData() { return ''; }, downloadText() {}, getCSV() {},
    confirm: message => { prompts.push(message); return confirmAnswer; },
    setInterval: () => 0, addEventListener() {},
  };
  context.window = context;
  vm.runInNewContext([entriesSource, appLine('function table('), appLine('function parseCSV('), scheduleSource].join('\n'), context);
  const click = (attribute, key) => $('scheduleGameList').onclick({target: {closest: selector => selector === `[${attribute}]` ? {dataset: attribute === 'data-edit-game' ? {editGame: key} : {uploadHudl: key}} : null}});
  return {$, prompts, click};
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('saving a seeded row on the Schedule page gives it a shared id and moves its game along', async () => {
  const state = {
    players: [],
    schedule: [{id: 'pt-2026-12-12', date: '2026-12-12', time: '19:30', opponent: 'ISMHS', location: 'Away'}],
    games: [{id: SHARED_GAME, scheduleId: 'pt-2026-12-12', date: '2026-12-12', opponent: 'ISMHS', events: []}],
  };
  const {$, click} = scheduleHarness(state, true);
  click('data-edit-game', 's:pt-2026-12-12');
  await tick();
  $('scheduleGameTime').value = '18:00';
  $('scheduleGameForm').onsubmit({preventDefault() {}});
  assert.equal(state.schedule.length, 1);
  assert.match(state.schedule[0].id, UUID);
  assert.equal(state.schedule[0].time, '18:00');
  assert.equal(state.games[0].scheduleId, state.schedule[0].id);
  assert.equal(state.games[0].time, '18:00');
});

function liveState() {
  return {
    players: [],
    schedule: [{id: SHARED, date: '2026-12-04', time: '19:30', opponent: 'Herron*', location: 'Away'}],
    games: [{id: SHARED_GAME, scheduleId: SHARED, date: '2026-12-04', opponent: 'Herron*', played: true, final: true, teamScore: 63, opponentScore: 60, oppScore: 60,
      updatedAt: '2026-12-04T21:00:00.000Z', events: [{id: 'e1', team: 'pt', type: 'TWO_M', recordedAt: '2026-12-04T20:00:00.000Z'}]}],
  };
}

async function openGame(state) {
  const harness = scheduleHarness(state, true);
  harness.click('data-edit-game', 's:' + SHARED);
  await tick();
  return harness;
}

test('changing the score on the Schedule page stamps the game so an older copy still wins on the server', async () => {
  const state = liveState();
  const {$} = await openGame(state);
  assert.equal($('scheduleTeamScore').value, 63);
  $('scheduleTeamScore').value = '70';
  $('scheduleGameForm').onsubmit({preventDefault() {}});
  const game = state.games[0];
  assert.equal(game.teamScore, 70);
  assert.equal(game.opponentScore, 60);
  assert.ok(Number.isFinite(Date.parse(game.scheduleEditedAt)));
  assert.equal($('schedulePageStatus').textContent, 'Game saved.');
});

test('unchecking Played stamps the game and reopens it', async () => {
  const state = liveState();
  const {$} = await openGame(state);
  assert.equal($('schedulePlayed').checked, true);
  $('schedulePlayed').checked = false;
  $('scheduleGameForm').onsubmit({preventDefault() {}});
  const game = state.games[0];
  assert.equal(game.played, false);
  assert.equal(game.final, false);
  assert.equal(game.teamScore, undefined);
  assert.ok(Number.isFinite(Date.parse(game.scheduleEditedAt)));
});

test('editing only the time or Hudl link leaves the score to the shared copy', async () => {
  const state = liveState();
  const {$} = await openGame(state);
  $('scheduleGameTime').value = '18:00';
  $('scheduleHudlUrl').value = 'https://www.hudl.com/video/1';
  $('scheduleGameForm').onsubmit({preventDefault() {}});
  const game = state.games[0];
  assert.equal(game.time, '18:00');
  assert.equal(game.teamScore, 63);
  assert.equal(game.scheduleEditedAt, undefined);
});

test('a later score edit moves the stamp forward', async () => {
  const state = liveState();
  state.games[0].scheduleEditedAt = '2026-12-04T22:00:00.000Z';
  const {$} = await openGame(state);
  $('scheduleOpponentScore').value = '58';
  $('scheduleGameForm').onsubmit({preventDefault() {}});
  assert.ok(Date.parse(state.games[0].scheduleEditedAt) > Date.parse('2026-12-04T22:00:00.000Z'));
  assert.equal(state.games[0].oppScore, 58);
});

function hudlState() {
  return {
    players: [{id: PLAYER, name: 'Alex Smith', number: '3'}],
    schedule: [{id: SHARED, date: '2026-12-04', time: '19:30', opponent: 'Herron*', location: 'Away'}],
    games: [{id: SHARED_GAME, scheduleId: SHARED, date: '2026-12-04', opponent: 'Herron*', played: true, events: [],
      playerStats: [{playerId: PLAYER, pts: 8, ast: 1, manualOverrides: {pts: 12, ast: 4}, manualOverrideAt: {pts: '2026-12-04T20:00:00.000Z', ast: '2026-12-04T20:00:00.000Z'}}]}],
  };
}

async function reimport(state, confirmAnswer) {
  const harness = scheduleHarness(state, confirmAnswer);
  const file = {name: 'herron.csv', size: 64, text: async () => 'Player Name,Jersey Number,GP,PTS,AST\nAlex Smith,3,1,10,2\n'};
  harness.click('data-upload-hudl', 's:' + SHARED);
  await tick();
  harness.$('hudlStatsFile').files = [file];
  await harness.$('hudlStatsFile').onchange({target: {files: [file], value: ''}});
  return harness;
}

test('a Hudl re-import lists the coach corrections it would replace before saving', async () => {
  const state = hudlState();
  const {$} = await reimport(state, true);
  assert.equal($('saveHudlImport').disabled, false);
  assert.match($('hudlImportStatus').textContent, /Coach corrections on file for #3 Alex Smith \(PTS, AST\)/);
});

test('a Hudl re-import keeps coach corrections when the coach confirms', async () => {
  const state = hudlState();
  const {$, prompts} = await reimport(state, true);
  $('saveHudlImport').onclick();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Keep coach corrections for #3 Alex Smith \(PTS, AST\)/);
  const row = state.games[0].playerStats[0];
  assert.equal(row.pts, 10);
  assert.deepEqual({...row.manualOverrides}, {pts: 12, ast: 4});
  assert.equal(row.manualOverrideAt.pts, '2026-12-04T20:00:00.000Z');
  assert.match($('schedulePageStatus').textContent, /Coach corrections were kept/);
});

test('a Hudl re-import replaces coach corrections when the coach declines', async () => {
  const state = hudlState();
  const {$, prompts} = await reimport(state, false);
  $('saveHudlImport').onclick();
  assert.equal(prompts.length, 1);
  const row = state.games[0].playerStats[0];
  assert.equal(row.pts, 10);
  assert.equal(row.ast, 2);
  assert.equal(row.manualOverrides, undefined);
  assert.match($('schedulePageStatus').textContent, /replaced by the Hudl totals/);
});

test('a first Hudl import with no corrections does not ask anything', async () => {
  const state = hudlState();
  delete state.games[0].playerStats;
  const {$, prompts} = await reimport(state, true);
  $('saveHudlImport').onclick();
  assert.equal(prompts.length, 0);
  assert.equal(state.games[0].playerStats[0].pts, 10);
});

function coachReviewHarness(state) {
  const elements = new Map(), listeners = new Map();
  const ids = ['coach', 'coachEntries', 'coachAudit', 'coachPlayer', 'coachCategory', 'coachStartDate', 'coachEndDate', 'coachPlayerSearch', 'coachJerseySearch', 'coachRangeError', 'notice'];
  for (const id of ids) {
    const node = {...element(id), setAttribute() {}, setCustomValidity() {}, querySelectorAll: () => [],
      addEventListener(type, handler) { listeners.set(id + ':' + type, handler); }};
    elements.set(id, node);
  }
  const values = new Map([['pt-basketball-app-rebuild-v1', JSON.stringify(state)]]);
  const context = {
    document: {getElementById: id => elements.get(id) || null, querySelectorAll: () => [], body: {dataset: {page: 'coach'}}, addEventListener() {}},
    localStorage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)},
    location: {search: '', pathname: '/coach-review.html'},
    URLSearchParams, Intl, crypto, setTimeout, clearTimeout, addEventListener() {},
  };
  context.window = context;
  vm.runInNewContext(submissions + '\n' + app, context);
  return {context, entries: elements.get('coachEntries'), listeners};
}

test('Coach Review keeps opened day and player sections open after a redraw', () => {
  const state = {players: [{id: PLAYER, name: 'Alex Smith', number: '3'}], games: [], court: [], schedule: [], corrections: [],
    shooting: [{id: 's1', playerId: PLAYER, date: '2026-11-10', type: 'Free Throws', drill: '', makes: 1, attempts: 1, recordedAt: '2026-11-10T15:00:00.000Z'}]};
  const {context, entries, listeners} = coachReviewHarness(state);
  assert.doesNotMatch(entries.innerHTML, /<details[^>]* open/);
  const toggle = listeners.get('coachEntries:toggle');
  assert.equal(typeof toggle, 'function');
  toggle({target: {open: true, dataset: {coachOpenKey: 'day:2026-11-10'}}});
  toggle({target: {open: true, dataset: {coachOpenKey: 'player:2026-11-10|' + PLAYER}}});
  context.renderCoachReview();
  assert.match(entries.innerHTML, /<details class="coach-day" data-coach-open-key="day:2026-11-10" open>/);
  assert.match(entries.innerHTML, new RegExp(`<details class="coach-day-player" data-coach-open-key="player:2026-11-10\\|${PLAYER}" open>`));
  toggle({target: {open: false, dataset: {coachOpenKey: 'day:2026-11-10'}}});
  context.renderCoachReview();
  assert.doesNotMatch(entries.innerHTML, /data-coach-open-key="day:2026-11-10" open/);
});
