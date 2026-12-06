const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../PT_Hub_Complete_Handoff_2026-11-04/01_STUDENTS/frontend/assets/game-report-data.js');
const {build}=globalThis.PTGameReport;
const players=[{id:'pt-1',name:'Test Player',number:12}];
const game=()=>({date:'2026-11-09',opponent:'Test Opponent',opponentPlayers:[{id:'opp-1',name:'Opponent Player',number:7}],events:[]});

test('separates teams and counts field goals, free throws, and tagged points',()=>{
 const value=game();value.events=[
  {playerId:'pt-1',team:'pt',type:'TWO_M',x:250,y:90,inPaint:true,fastBreak:true},
  {playerId:'pt-1',team:'pt',type:'FT_M',x:250,y:202},
  {playerId:'opp-1',team:'opponent',type:'THREE_M',x:470,y:350},
  {playerId:'opp-1',team:'opponent',type:'OREB'},
 ];
 const report=build(value,players);
 assert.equal(report.ptScore,3);assert.equal(report.opponentScore,3);
 assert.deepEqual(report.pt.totals.fg,{made:1,attempts:1});
 assert.deepEqual(report.pt.totals.ft,{made:1,attempts:1});
 assert.equal(report.pt.totals.pitp,2);assert.equal(report.pt.totals.fbp,2);
 assert.equal(report.opponent.totals.orb,1);
 assert.equal(report.pt.shots.length,1);assert.equal(report.opponent.shots.length,1);
 assert.equal(report.pt.zones.find(z=>z.id==='rim').made,1);
 assert.equal(report.opponent.zones.find(z=>z.id==='right3').threeAttempts,1);
});

test('adds only post-import live events to imported totals',()=>{
 const value=game();value.statsImport={importedAt:'2026-11-09T12:00:00Z'};
 value.playerStats=[{playerId:'pt-1',pts:10,fgMade:4,fgAttempts:8,threeMade:2,threeAttempts:4,ftMade:0,ftAttempts:0}];
 value.events=[
  {playerId:'pt-1',type:'TWO_M',source:'live-game',recordedAt:'2026-11-09T11:00:00Z'},
  {playerId:'pt-1',type:'THREE_M',source:'live-game',recordedAt:'2026-11-09T13:00:00Z'},
 ];
 const report=build(value,players);
 assert.equal(report.pt.totals.pts,13);
 assert.deepEqual(report.pt.totals.fg,{made:5,attempts:9});
 assert.equal(report.pt.shots.length,0);assert.equal(report.pt.unlocated,2);
});

test('does not invent totals or shot locations for an empty game',()=>{
 const report=build(game(),players);
 assert.equal(report.ptScore,null);assert.equal(report.pt.totals.fg,null);
 assert.equal(report.pt.totals.second,null);assert.equal(report.facts.length,0);
 assert.equal(report.pt.shots.length,0);
});

test('preserves explicit scoreboard values and does not mutate source data',()=>{
 const value=game();value.teamScore=34;value.opponentScore=39;
 const before=JSON.stringify(value),report=build(value,players);
 assert.equal(report.ptScore,34);assert.equal(report.opponentScore,39);
 assert.equal(JSON.stringify(value),before);
});

test('second-chance points require explicit recorded data',()=>{
 const value=game();value.events=[{playerId:'pt-1',type:'OREB'},{playerId:'pt-1',type:'TWO_M'}];
 assert.equal(build(value,players).pt.totals.second,null);
 value.events[1].secondChance=true;
 assert.equal(build(value,players).pt.totals.second,2);
});

test('coach shooting corrections replace report pairs and later live shots still count',()=>{
 const value=game();value.statsImport={importedAt:'2026-11-09T12:00:00Z'};
 value.playerStats=[{playerId:'pt-1',pts:10,fgMade:4,fgAttempts:8,threeMade:2,threeAttempts:4,ftMade:0,ftAttempts:0,
  manualOverrides:{fgMade:5,fgAttempts:11,ftAttempts:3},manualOverrideAt:{fgMade:'2026-11-09T14:00:00Z',fgAttempts:'2026-11-09T14:00:00Z',ftAttempts:'2026-11-09T14:00:00Z'}}];
 value.events=[
  {playerId:'pt-1',team:'pt',type:'TWO_M',source:'live-game',recordedAt:'2026-11-09T13:00:00Z'},
  {playerId:'pt-1',team:'pt',type:'THREE_X',source:'live-game',recordedAt:'2026-11-09T15:00:00Z'},
  {playerId:'pt-1',team:'pt',type:'FT_M',source:'live-game',recordedAt:'2026-11-09T15:00:00Z'},
 ];
 const report=build(value,players),player=report.pt.players[0];
 assert.deepEqual(player.fg,{made:5,attempts:12});
 assert.deepEqual(player.three,{made:2,attempts:5});
 assert.deepEqual(player.ft,{made:1,attempts:4});
 assert.deepEqual(report.pt.totals.fg,{made:5,attempts:12});
 assert.deepEqual(report.pt.totals.ft,{made:1,attempts:4});
});

test('a corrected made count without any known attempts leaves the pair unavailable',()=>{
 const value=game();value.playerStats=[{playerId:'pt-1',manualOverrides:{ftMade:2},manualOverrideAt:{ftMade:'2026-11-09T14:00:00Z'}}];
 const player=build(value,players).pt.players[0];
 assert.equal(player.ft,null);assert.equal(player.fg,null);
});

test('a coach PTS correction is kept when imported shooting pairs exist without a PTS column',()=>{
 const value=game();value.statsImport={importedAt:'2026-11-09T12:00:00Z'};
 const row={playerId:'pt-1',fgMade:4,fgAttempts:8,threeMade:1,threeAttempts:3,ftMade:2,ftAttempts:2};
 value.playerStats=[row];
 assert.equal(build(value,players).pt.totals.pts,11);
 value.playerStats=[{...row,manualOverrides:{pts:14},manualOverrideAt:{pts:'2026-11-09T14:00:00Z'}}];
 value.events=[{playerId:'pt-1',team:'pt',type:'FT_M',source:'live-game',recordedAt:'2026-11-09T15:00:00Z'},{playerId:'pt-1',team:'pt',type:'TWO_M',source:'live-game',recordedAt:'2026-11-09T13:00:00Z'}];
 const report=build(value,players);
 assert.equal(report.pt.players[0].pts,15);
 assert.equal(report.pt.totals.pts,15);
});
