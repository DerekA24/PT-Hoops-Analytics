const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assets=path.join(__dirname,'..','PT_Hub_Complete_Handoff_2026-11-04','01_STUDENTS','frontend','assets');
const state={players:[{id:'p1',name:'First Player'},{id:'p2',name:'Second Player'},{id:'test',name:'Test Player'}],games:[
 {id:'new',date:'2026-11-10',played:true,statsImport:{importedAt:'2026-11-10T20:00:00Z'},playerStats:[
  {playerId:'p1',pts:7,minutes:20,orb:2,to:1},
  {playerId:'p2',pts:4,minutes:10},
  {playerId:'test',pts:99,minutes:40}
 ],events:[
  {playerId:'p1',type:'THREE_M',team:'pt',source:'live-game',recordedAt:'2026-11-10T19:00:00Z'},
  {playerId:'p1',type:'TWO_M',team:'pt',source:'live-game',recordedAt:'2026-11-10T21:00:00Z'},
  {playerId:'p1',type:'TO',team:'opponent',source:'live-game',recordedAt:'2026-11-10T21:00:00Z'}
 ]},
 {id:'old',date:'2026-11-01',played:true,playerStats:[{playerId:'p1',pts:30,minutes:30}]}
 ],gameSituations:[{events:[{playerId:'p1',type:'THREE_M'}]}],gameSituationShots:[{playerId:'p1',type:'THREE_M'}],shooting:[],court:[]};
const context={state,document:{body:{dataset:{profileScope:'team'}},getElementById:()=>null},dateInRange:date=>date>='2026-11-10'};
context.window=context;
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(assets,'game-stat-totals.js'),'utf8'),context);
vm.runInContext(fs.readFileSync(path.join(assets,'game-situation-leaderboard-data.js'),'utf8'),context);
vm.runInContext(fs.readFileSync(path.join(assets,'profiles.js'),'utf8'),context);

test('Practice heat map and Game Situation stats are the profile defaults',()=>{
 assert.equal(vm.runInContext('profileSource',context),'practice');
 assert.equal(vm.runInContext('profileStatsSource',context),'situation');
});

test('profile game bars use imported and later Live Game stats without Game Situation data',()=>{
 const player=context.profileGameStats(state.games,'p1',false).totals;
 assert.equal(player.get('gp'),1);
 assert.equal(player.get('min'),20);
 assert.equal(player.get('pts'),9);
 assert.equal(player.get('orb'),2);
 assert.equal(player.get('to'),1);
 assert.equal(player.get('pts')/player.get('min'),0.45);
 const team=context.profileGameStats(state.games,null,false).totals;
 assert.equal(team.get('pts'),13);
 assert.equal(team.get('min'),30);
 assert.equal(team.get('gp'),2);
 assert.equal(team.get('pts')/team.get('min'),13/30);
});

test('unrecorded minutes remain unavailable for per-minute calculations',()=>{
 const totals=context.profileGameStats([{id:'no-minutes',date:'2026-11-10',played:true,events:[{playerId:'p1',team:'pt',type:'TWO_M'}]}],'p1',true).totals;
 assert.equal(totals.get('pts'),2);
 assert.equal(totals.get('min'),null);
});

// The per-minute bar was removed in commit 46e8fad; Box Score Totals now carry a shooting row instead.
test('Box Score Totals show 13 counting stats, a shooting row, and no per-minute bar',()=>{
 const nodes={profileGameTotals:{innerHTML:''},profileGamePerMinute:{innerHTML:''}};
 context.$=id=>nodes[id];
 context.esc=value=>String(value);
 context.renderProfileGameStats(null);
 const totals=nodes.profileGameTotals.innerHTML;
 const strip=totals.match(/<div class="profile-game-stat-row">(.*?)<\/div><\/div><\/div>/)[1];
 assert.equal((strip.match(/class="profile-game-stat"/g)||[]).length,13);
 assert.doesNotMatch(strip,/FGM|FGA|3PM|FTA/);
 const shooting=totals.match(/profile-game-shooting-row[^>]*>(.*?)<\/div><p/)[1];
 assert.equal((shooting.match(/class="profile-game-stat"/g)||[]).length,3);
 assert.match(shooting,/<small>FG · 100\.0%<\/small><strong>2\/2<\/strong>/);
 assert.match(shooting,/<small>3P · 100\.0%<\/small><strong>1\/1<\/strong>/);
 // Live events were recorded for this game, so untouched free throws read 0/0 with no percentage.
 assert.match(shooting,/<small>FT<\/small><strong>0\/0<\/strong>/);
 assert.doesNotMatch(totals,/\/MIN/);
 assert.equal(nodes.profileGamePerMinute.innerHTML,'');
});

test('Game Situation stats show DRB, ORB, and TO and include legacy REB',()=>{
 const previousShots=state.gameSituationShots,previousSessions=state.gameSituations;
 state.gameSituationShots=[
  {id:'orb-1',playerId:'p1',date:'2026-11-10',type:'ORB'},
  {id:'drb-1',playerId:'p1',date:'2026-11-10',type:'DRB'},
  {id:'to-1',playerId:'p1',date:'2026-11-10',type:'TO'},
  {id:'undone',playerId:'p1',date:'2026-11-10',type:'REB',undone:true},
  {id:'old',playerId:'p1',date:'2026-11-01',type:'REB'},
  {id:'other',playerId:'p2',date:'2026-11-10',type:'REB'}
 ];
 state.gameSituations=[{date:'2026-11-10',events:[{id:'orb-1',playerId:'p1',type:'ORB'},{id:'reb-1',playerId:'p1',type:'REB'}]}];
 const button=()=>({pressed:'',setAttribute(name,value){if(name==='aria-pressed')this.pressed=value}});
 const nodes={profileGameTotals:{innerHTML:''},profileGamePerMinute:{innerHTML:''},profileStatsSituation:button(),profileStatsLive:button(),profileGameStatsDescription:{textContent:''},profileGameTotalsHeading:{textContent:''},profileGamePerMinuteSection:{hidden:false}};
 context.$=id=>nodes[id];
 vm.runInContext("profileStatsSource='situation';profileAllDates=false",context);
 try{
  context.renderProfileGameStats('p1');
  const html=nodes.profileGameTotals.innerHTML;
  assert.equal((html.match(/class="profile-game-stat"/g)||[]).length,3);
  assert.match(html,/<small>Defensive Rebounds<\/small><strong>2<\/strong>/);
  assert.match(html,/<small>Offensive Rebounds<\/small><strong>1<\/strong>/);
  assert.match(html,/<small>Turnovers<\/small><strong>1<\/strong>/);
  assert.doesNotMatch(html,/profile-game-shooting-row|\/MIN/);
  assert.equal(nodes.profileGamePerMinute.innerHTML,'');
  assert.equal(nodes.profileStatsSituation.pressed,'true');
 }finally{
  state.gameSituationShots=previousShots;state.gameSituations=previousSessions;
  vm.runInContext("profileStatsSource='situation';profileAllDates=true",context);
 }
});

const api=()=>context.PTGameStatTotals;
const valuesFor=(game,id='p1')=>api().gameValues(game).find(row=>row.id===id)?.values;
const shotEvents=(at='2026-11-10T21:00:00Z')=>['TWO_M','TWO_X','THREE_M','THREE_X','FT_M','FT_X'].map((type,i)=>({id:'e'+i,playerId:'p1',team:'pt',type,source:'live-game',recordedAt:at}));

test('shooting splits count Live Game events by type',()=>{
 const values=valuesFor({id:'g',events:[...shotEvents(),{playerId:'p1',team:'opponent',type:'THREE_M'},{playerId:'p1',team:'pt',type:'AST'}]});
 assert.deepEqual([values.fgm,values.fga,values.tpm,values.tpa,values.ftm,values.fta],[2,4,1,2,1,2]);
 assert.equal(api().stats.filter(stat=>stat.shooting).length,6);
 assert.equal(api().overrideKey(api().stats.find(stat=>stat.key==='tpa')),'threeAttempts');
});

test('imported shooting splits add only post-import events and accept two plus three columns',()=>{
 const game={id:'g',statsImport:{importedAt:'2026-11-10T20:00:00Z'},playerStats:[
  {playerId:'p1',fgMade:4,fgAttempts:9,threeMade:1,threeAttempts:3,ftMade:2,ftAttempts:2},
  {playerId:'p2',twoMade:3,twoAttempts:5,threeMade:2,threeAttempts:4}
 ],events:[...shotEvents('2026-11-10T19:00:00Z'),{playerId:'p1',team:'pt',type:'THREE_M',source:'live-game',recordedAt:'2026-11-10T21:00:00Z'}]};
 const p1=valuesFor(game);
 assert.deepEqual([p1.fgm,p1.fga,p1.tpm,p1.tpa,p1.ftm,p1.fta],[5,10,2,4,2,2]);
 const p2=valuesFor(game,'p2');
 assert.deepEqual([p2.fgm,p2.fga,p2.tpm,p2.tpa,p2.ftm,p2.fta],[5,9,2,4,undefined,undefined]);
});

test('coach shooting corrections replace the recorded split and later shots still count',()=>{
 const game={id:'g',played:true,date:'2026-11-12',playerStats:[{playerId:'p1',fgMade:1,fgAttempts:2,manualOverrides:{fgMade:5,fgAttempts:9,ftAttempts:4},manualOverrideAt:{fgMade:'2026-11-12T20:00:00Z',fgAttempts:'2026-11-12T20:00:00Z',ftAttempts:'2026-11-12T20:00:00Z'}}],events:[
  {playerId:'p1',team:'pt',type:'TWO_M',source:'live-game',recordedAt:'2026-11-12T19:00:00Z'},
  {playerId:'p1',team:'pt',type:'THREE_X',source:'live-game',recordedAt:'2026-11-12T21:00:00Z'},
  {playerId:'p1',team:'pt',type:'FT_M',source:'live-game',recordedAt:'2026-11-12T21:00:00Z'}
 ]};
 const values=valuesFor(game);
 assert.equal(values.fgm,5);assert.equal(values.fga,10);
 assert.equal(values.fta,5);assert.equal(values.ftm,1);
 assert.equal(values.tpa,1);
 const before=JSON.stringify(game);
 const nodes={profileGameTotals:{innerHTML:''}};
 context.$=id=>nodes[id];context.esc=value=>String(value);
 vm.runInContext("profileStatsSource='live'",context);
 const previous=context.ptPlayerGameSnapshot;context.ptPlayerGameSnapshot={playerId:'p1',games:[game]};
 context.document.body.dataset.profileScope='player';
 try{
  context.renderProfileGameStats('p1');
  assert.match(nodes.profileGameTotals.innerHTML,/<small>FG · 50\.0%<\/small><strong>5\/10<\/strong>/);
  assert.match(nodes.profileGameTotals.innerHTML,/<small>FT · 20\.0%<\/small><strong>1\/5<\/strong>/);
  assert.equal(JSON.stringify(game),before);
 }finally{
  context.ptPlayerGameSnapshot=previous;context.document.body.dataset.profileScope='team';
  vm.runInContext("profileStatsSource='situation'",context);
 }
});

test('shooting split validation mirrors the server rules',()=>{
 const check=values=>context.profileShootingError(values);
 assert.equal(check({fgMade:4,fgAttempts:9,threeMade:2,threeAttempts:5,ftMade:3,ftAttempts:4}),null);
 assert.equal(check({fgMade:4,fgAttempts:4,threeMade:4,threeAttempts:4,ftMade:0,ftAttempts:0}),null);
 assert.equal(check({fgMade:10,fgAttempts:9}).key,'fgMade');
 assert.match(check({fgMade:10,fgAttempts:9}).message,/^FGM \(10\) cannot be higher than FGA \(9\)\. Lower FGM or raise FGA\.$/);
 assert.equal(check({threeMade:3,threeAttempts:2}).key,'threeMade');
 assert.equal(check({ftMade:5,ftAttempts:4}).key,'ftMade');
 assert.match(check({fgMade:2,fgAttempts:9,threeMade:3,threeAttempts:5}).message,/3PM \(3\) cannot be higher than FGM \(2\), because made threes count as field goals/);
 assert.equal(check({fgMade:2,fgAttempts:4,threeMade:1,threeAttempts:5}).key,'threeAttempts');
 assert.equal(check({fgMade:null,fgAttempts:4,threeMade:3,threeAttempts:3}),null);
});

test('the PTS check warns without blocking when points do not match made shots',()=>{
 assert.equal(context.profilePointsWarning({pts:13,fgMade:5,threeMade:1,ftMade:2}),'');
 const warning=context.profilePointsWarning({pts:12,fgMade:5,threeMade:1,ftMade:2});
 assert.match(warning,/PTS \(12\) does not match the made shots: 2 × FGM \+ 3PM \+ FTM = 13\. You can still save\./);
 assert.doesNotMatch(warning,/—/);
 assert.equal(context.profilePointsWarning({pts:12,fgMade:5,threeMade:null,ftMade:2}),'');
});

// A small fake of the dialog: inputs are rebuilt from the rendered field HTML.
function editorHarness(game){
 const inputs=new Map(),fieldNodes=['profileEditStatsFields','profileEditShootingFields'];
 const node=()=>({innerHTML:'',textContent:'',hidden:false,value:'',dataset:{}});
 const nodes={profileEditStatsDialog:{...node(),open:false,showModal(){this.open=true},close(){this.open=false}},profileEditStatsGame:node(),profileEditStatsFields:node(),profileEditShootingFields:node(),profileEditStatsCode:node(),profileEditStatsStatus:node(),profileEditStatsWarning:node(),profileEditStatsClose:node(),profileEditStatsCancel:node()};
 const submit={disabled:false};
 const fields=()=>fieldNodes.flatMap(id=>[...nodes[id].innerHTML.matchAll(/data-edit-stat="([^"]+)" data-initial-value="([^"]*)" value="([^"]*)"/g)]).map(([,key,initial,value])=>{
  if(!inputs.has(key))inputs.set(key,{value,dataset:{editStat:key,initialValue:initial},attrs:{},setAttribute(n,v){this.attrs[n]=v},removeAttribute(n){delete this.attrs[n]},focus(){nodes.focused=key}});
  return inputs.get(key);
 });
 nodes.profileEditStatsForm={querySelectorAll:selector=>selector==='[data-edit-stat]'?fields():[],querySelector:()=>submit};
 const saves=[];
 context.$=id=>nodes[id];context.esc=value=>String(value??'');
 context.ptCloudPatchLiveGamePlayerStats=async request=>{saves.push(request);return game};
 context.renderProfile=()=>{};
 context.ptPlayerGameSnapshot={playerId:'p1',games:[game]};
 context.document.body.dataset.profileScope='player';
 context.bindProfileStatsEditor();
 context.openProfileStatsEditor('p1',game.id);
 const input=key=>{fields();return inputs.get(key)};
 const set=(key,value)=>{input(key).value=String(value);nodes.profileEditStatsForm.oninput({target:input(key)})};
 const submitForm=()=>nodes.profileEditStatsForm.onsubmit({preventDefault(){}});
 const restore=()=>{context.ptPlayerGameSnapshot=undefined;context.document.body.dataset.profileScope='team'};
 return {nodes,input,set,submitForm,saves,restore};
}
const editorGame=()=>({id:'edit-game',scheduleId:'sched-1',date:'2026-11-12',opponent:'North',played:true,playerStats:[{playerId:'p1',pts:13,fgMade:5,fgAttempts:9,threeMade:1,threeAttempts:3,ftMade:2,ftAttempts:2}],events:[]});

test('the game editor groups shooting fields as made and attempts pairs',()=>{
 const h=editorHarness(editorGame());
 try{
  const shooting=h.nodes.profileEditShootingFields.innerHTML;
  assert.match(shooting,/^<legend>Shooting · made \/ attempts<\/legend>/);
  assert.deepEqual([...shooting.matchAll(/data-edit-stat="([^"]+)"/g)].map(m=>m[1]),['fgMade','fgAttempts','threeMade','threeAttempts','ftMade','ftAttempts']);
  assert.doesNotMatch(h.nodes.profileEditStatsFields.innerHTML,/fgMade/);
  assert.equal(h.input('fgMade').value,'5');assert.equal(h.input('ftAttempts').value,'2');
  assert.equal(h.nodes.profileEditStatsWarning.hidden,true);
 }finally{h.restore()}
});

test('the game editor blocks impossible splits with an inline error',async()=>{
 const h=editorHarness(editorGame());
 try{
  h.set('threeMade',6);h.nodes.profileEditStatsCode.value='1234';
  await h.submitForm();
  assert.equal(h.saves.length,0);
  assert.match(h.nodes.profileEditStatsStatus.textContent,/3PM \(6\) cannot be higher than 3PA \(3\)/);
  assert.equal(h.input('threeMade').attrs['aria-invalid'],'true');
  assert.equal(h.nodes.focused,'threeMade');
  h.set('threeMade',1);h.set('fgAttempts',4);
  await h.submitForm();
  assert.equal(h.saves.length,0);
  assert.match(h.nodes.profileEditStatsStatus.textContent,/FGM \(5\) cannot be higher than FGA \(4\)/);
 }finally{h.restore()}
});

test('a blank shooting field is checked against the uncorrected total it returns to',async()=>{
 const game=editorGame();game.playerStats[0].manualOverrides={fgAttempts:12};game.playerStats[0].manualOverrideAt={fgAttempts:'2026-11-12T20:00:00Z'};
 const h=editorHarness(game);
 try{
  assert.equal(h.input('fgAttempts').value,'12');
  h.set('fgMade',10);await h.submitForm();
  assert.equal(h.saves.length,1);
  h.set('fgAttempts','');await h.submitForm();
  assert.equal(h.saves.length,1);
  assert.match(h.nodes.profileEditStatsStatus.textContent,/FGM \(10\) cannot be higher than FGA \(9\)/);
 }finally{h.restore()}
});

test('the game editor saves shooting corrections and warns on a PTS mismatch without blocking',async()=>{
 const h=editorHarness(editorGame());
 try{
  h.set('fgMade',6);
  assert.equal(h.nodes.profileEditStatsWarning.hidden,false);
  assert.match(h.nodes.profileEditStatsWarning.textContent,/PTS \(13\) does not match the made shots: 2 × FGM \+ 3PM \+ FTM = 15/);
  h.set('fgAttempts',10);h.set('ftAttempts','');h.nodes.profileEditStatsCode.value='1234';
  await h.submitForm();
  assert.equal(h.saves.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.saves[0])),{scheduleId:'sched-1',gameId:'edit-game',playerId:'p1',patch:{fgMade:6,fgAttempts:10,ftAttempts:null},coachCode:'1234'});
  assert.equal(h.nodes.profileEditStatsDialog.open,false);
  h.set('pts',15);
  assert.equal(h.nodes.profileEditStatsWarning.hidden,true);
 }finally{h.restore()}
});

test('the game list summary shows shooting pairs',()=>{
 const game=editorGame(),list={innerHTML:'',hidden:true,querySelectorAll:()=>[]};
 context.$=id=>id==='profileGameEditList'?list:null;context.esc=value=>String(value??'');
 context.ptPlayerGameSnapshot={playerId:'p1',games:[game]};context.document.body.dataset.profileScope='player';
 vm.runInContext("profileStatsSource='live'",context);
 try{
  context.renderPlayerGameEditor('p1');
  assert.match(list.innerHTML,/PTS 13 .*FG 5\/9 · 3P 1\/3 · FT 2\/2/);
 }finally{
  context.ptPlayerGameSnapshot=undefined;context.document.body.dataset.profileScope='team';
  vm.runInContext("profileStatsSource='situation'",context);
 }
});

test('an unrelated correction is not blocked by an older impossible split',async()=>{
 const game=editorGame();game.playerStats[0]={...game.playerStats[0],fgMade:6,fgAttempts:5};
 const h=editorHarness(game);
 try{
  h.set('pts',14);h.nodes.profileEditStatsCode.value='1234';
  await h.submitForm();
  assert.equal(h.saves.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.saves[0].patch)),{pts:14});
 }finally{h.restore()}
});
