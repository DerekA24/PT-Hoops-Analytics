const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const frontend = path.join(__dirname, '..', 'PT_Hub_Complete_Handoff_2026-11-04', '01_STUDENTS', 'frontend');
const pages = fs.readdirSync(frontend).filter(name => name.endsWith('.html')).sort();

// live-game.html has a separate owner, so its keys are checked in their own test below.
const SEPARATELY_OWNED = new Set(['live-game.html']);

// Assets edited since the last deploy. Each must load under one key on every page,
// and that key must differ from every key the deployed pages used for it.
const CHANGED_ASSETS = [
  'app.js', 'cloud.js', 'profiles.js', 'game-stat-totals.js', 'game-report-data.js',
  'other-leaderboards.js', 'game-situation-leaderboard-data.js', 'season-schedule.js',
  'schedule.js', 'styles.css', 'live-game.js'
];

// Keys the deployed pages used for the changed assets. A browser holding one of these
// would keep serving the old file after deploy.
const DEPLOYED_KEYS = {
  'app.js': ['local-storage-quota-1'],
  'cloud.js': ['multidevice-events-2', 'profile-live-stats-edit-1', 'supabase-merge-1'],
  'profiles.js': ['fast-break-three-1', 'profile-init-order-1', 'supabase-merge-1'],
  'game-stat-totals.js': ['profile-count-corrections-1', 'profile-game-stats-edit-1'],
  'game-report-data.js': ['profile-count-corrections-1'],
  'other-leaderboards.js': ['supabase-merge-1'],
  'game-situation-leaderboard-data.js': ['supabase-merge-1'],
  'season-schedule.js': ['seed-2'],
  'schedule.js': ['supabase-merge-1'],
  'styles.css': [
    'coach-day-drilldown-1', 'fast-break-three-1', 'phone-refine-1', 'profile-live-stats-edit-1',
    'remove-per-minute-fast-break-three-1', 'stat-flash-1'
  ],
  'live-game.js': ['opponent-roster-removal-1', 'report-refresh-timeout-1']
};

function assetKeys(page) {
  const html = fs.readFileSync(path.join(frontend, page), 'utf8');
  const refs = [];
  for (const match of html.matchAll(/(?:src|href)="assets\/([a-z0-9-]+\.(?:js|css))(?:\?v=([^"]*))?"/g)) {
    refs.push({ page, asset: match[1], key: match[2] ?? null });
  }
  return refs;
}

function keysByAsset(pageList) {
  const byAsset = new Map();
  for (const ref of pageList.flatMap(assetKeys)) {
    if (!byAsset.has(ref.asset)) byAsset.set(ref.asset, []);
    byAsset.get(ref.asset).push(ref);
  }
  return byAsset;
}

function describeKeys(refs) {
  return refs.map(ref => `${ref.page}=${ref.key}`).join(', ');
}

const ownedPages = pages.filter(page => !SEPARATELY_OWNED.has(page));

test('every changed asset loads under one cache key across the pages', () => {
  const byAsset = keysByAsset(ownedPages);
  for (const asset of CHANGED_ASSETS) {
    const refs = byAsset.get(asset) || [];
    const keys = new Set(refs.map(ref => ref.key));
    assert.equal(keys.size <= 1, true, `${asset} loads under several keys: ${describeKeys(refs)}`);
    assert.equal(keys.has(null), false, `${asset} loads without a cache key: ${describeKeys(refs)}`);
  }
});

test('no page loads a changed asset under a deployed cache key', () => {
  for (const ref of ownedPages.flatMap(assetKeys)) {
    const stale = DEPLOYED_KEYS[ref.asset] || [];
    assert.equal(stale.includes(ref.key), false, `${ref.page} loads ${ref.asset}?v=${ref.key}, which the deployed site already cached`);
  }
});

test('player profiles load the same app.js and cloud.js keys as the other pages', () => {
  const byAsset = keysByAsset(ownedPages);
  for (const asset of ['app.js', 'cloud.js']) {
    const profileRef = (byAsset.get(asset) || []).find(ref => ref.page === 'player-profiles.html');
    const otherRef = (byAsset.get(asset) || []).find(ref => ref.page === 'team-profile.html');
    assert.ok(profileRef, `player-profiles.html should load ${asset}`);
    assert.equal(profileRef.key, otherRef.key);
  }
});

test('live-game.html loads changed assets under the shared cache key', {
  todo: 'live-game.html is outside this change; its owner updates app.js, profiles.js and season-schedule.js keys'
}, () => {
  const shared = keysByAsset(ownedPages);
  for (const ref of assetKeys('live-game.html')) {
    if (!CHANGED_ASSETS.includes(ref.asset)) continue;
    const sharedRef = (shared.get(ref.asset) || [])[0];
    if (!sharedRef) continue;
    assert.equal(ref.key, sharedRef.key, `live-game.html loads ${ref.asset}?v=${ref.key}, other pages use ${sharedRef.key}`);
  }
});
