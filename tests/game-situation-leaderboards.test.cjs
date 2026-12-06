const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'..','PT_Hub_Complete_Handoff_2026-11-04','01_STUDENTS','frontend','assets','game-situation-leaderboard-data.js'),'utf8');
const context={window:{}};vm.runInNewContext(code,context);

test('game situation boards keep DRB, ORB, and TO separate and count legacy REB as DRB',()=>{
 const state={
  gameSituationShots:[
   {id:'orb',playerId:'p1',date:'2026-11-11',type:'ORB'},
   {id:'drb',playerId:'p1',date:'2026-11-11',type:'DRB'},
   {id:'undone',playerId:'p1',date:'2026-11-11',type:'REB',undone:true},
   {id:'turnover',playerId:'p2',date:'2026-11-11',type:'TO'},
   {id:'shot',playerId:'p1',date:'2026-11-11',type:'TWO_M'},
  ],
  gameSituations:[{date:'2026-11-11',events:[
   {id:'orb',playerId:'p1',type:'ORB'},
   {id:'legacy-reb',playerId:'p1',type:'REB'},
   {id:'test',playerId:'test',type:'ORB'},
  ]},{date:'2026-11-01',events:[{id:'old-to',playerId:'p2',type:'TO'}]}],
 };
 const result=context.window.PTGameSituationLeaderboardData(state,date=>date==='2026-11-11',id=>id==='test');
 assert.equal(result.recorded,4);
 assert.equal(result.totals.get('p1').drb,2);
 assert.equal(result.totals.get('p1').orb,1);
 assert.equal(result.totals.get('p2').to,1);
 assert.equal(result.totals.has('test'),false);
});

test('a Scrimmage run on the Live Game page counts OREB and DREB for our players only',()=>{
 const state={gameSituationShots:[],gameSituations:[],games:[
  {id:'scrim',scheduleId:'a6d4920b-6180-4c40-8b0c-8c02d2b10002',date:'2026-11-11',events:[
   {id:'a',playerId:'p1',team:'pt',type:'OREB'},
   {id:'b',playerId:'p1',team:'pt',type:'DREB'},
   {id:'c',playerId:'p1',team:'pt',type:'DREB'},
   {id:'d',playerId:'p2',team:'pt',type:'TO'},
   {id:'e',playerId:'o1',team:'opponent',type:'OREB'},
   {id:'f',playerId:'p1',team:'pt',type:'AST'}
  ]},
  {id:'regular',scheduleId:'s-2',opponent:'North',date:'2026-11-11',events:[{id:'g',playerId:'p1',team:'pt',type:'OREB'}]}
 ]};
 const result=context.window.PTGameSituationLeaderboardData(state,()=>true,()=>false);
 assert.equal(result.recorded,4);
 assert.equal(result.totals.get('p1').orb,1);
 assert.equal(result.totals.get('p1').drb,2);
 assert.equal(result.totals.get('p2').to,1);
 assert.equal(result.totals.has('o1'),false);
});

test('test-only Scrimmage games stay out of Game Situation boards',()=>{
 const state={games:[{id:'t',statsCategory:'game-situation',testOnly:true,date:'2026-11-11',events:[{id:'x',playerId:'p1',team:'pt',type:'DREB'},{id:'y',playerId:'p1',team:'pt',type:'DRB'}]}]};
 const result=context.window.PTGameSituationLeaderboardData(state,()=>true,()=>false);
 assert.equal(result.recorded,0);
 assert.equal(result.totals.has('p1'),false);
});

// Other Leaderboards runs against a stub page so the live boards can be checked without a browser.
function otherLeaderboardsPage(games){
 const nodes=new Map();
 const node=id=>{if(!nodes.has(id))nodes.set(id,{id,innerHTML:'',textContent:'',hidden:false,value:{otherScope:'all',otherStat:'',otherMinGames:'1'}[id]??'',setAttribute(){},addEventListener(){},querySelector:()=>null});return nodes.get(id)};
 const page={state:{games,players:[],drillResults:[]},document:{getElementById:id=>id==='otherLeaderboards'?{}:null},$:node,esc:value=>String(value),isTestPlayerId:()=>false,dateInRange:()=>true,dateRangeValid:()=>true,playerName:id=>id,expandedLeaderboards:new Set(),leaderboardRows:(key,rows)=>rows,leaderboardToggle:()=>'',table:()=>''};
 page.window=page;vm.createContext(page);
 const assets=path.join(__dirname,'..','PT_Hub_Complete_Handoff_2026-11-04','01_STUDENTS','frontend','assets');
 for(const file of ['game-situation-leaderboard-data.js','game-stat-totals.js','other-leaderboards.js'])vm.runInContext(fs.readFileSync(path.join(assets,file),'utf8'),page);
 return node;
}

test('Other Leaderboards leave test-only games out of the live game boards',()=>{
 const live=(id,extra={})=>({id,scheduleId:'s-'+id,opponent:'North',date:'2026-11-11',played:true,events:[{id:id+'-1',playerId:'p1',team:'pt',type:'THREE_M',source:'live-game'}],...extra});
 const node=otherLeaderboardsPage([live('real'),live('test',{testOnly:true})]);
 const summary=node('otherSummary').innerHTML;
 assert.match(summary,/<small>Games<\/small><div class="stat">1<\/div>/);
 assert.match(summary,/<small>Recorded Points<\/small><div class="stat">3<\/div>/);
});
