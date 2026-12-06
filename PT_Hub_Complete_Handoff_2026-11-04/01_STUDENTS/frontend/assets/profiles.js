// Profile charts use the existing backup schema; untagged located shots are practice shots.
let profileSource='practice',profileAllDates=true,profileStatsSource='situation';
const profileSources=[['practice','Practice','practiceShots','trendPracticeShots'],['game-situation','Game Situation','gameSituationShots','trendGameSituationShots'],['game','Game','gameShots','trendGameShots']];
const profileSourceLabel=()=>profileSources.find(([key])=>key===profileSource)?.[1]||'Practice';
const profileZones=[
 {id:'rim',name:'Finishing',x:250,y:85,compact:true,path:'M193 12H307V101H193Z'},
 {id:'floaters',name:'Floaters',x:250,y:145,path:'M193 101H307V191H193Z'},
 {id:'midCornerLeft',name:'Midrange Corner Left',label:'Mid Corner L',x:128,y:67,path:'M64 12H193V101H68A186 186 0 0 1 64 62Z'},
 {id:'midCornerRight',name:'Midrange Corner Right',label:'Mid Corner R',x:372,y:67,path:'M307 12H436V62A186 186 0 0 1 432 101H307Z'},
 {id:'midWingLeft',name:'Midrange Wing Left',label:'Mid Wing L',x:140,y:157,path:'M68 101H193V177L168 230A186 186 0 0 1 68 101Z'},
 {id:'midWingRight',name:'Midrange Wing Right',label:'Mid Wing R',x:360,y:157,path:'M307 101H432A186 186 0 0 1 332 230L307 177Z'},
 {id:'midKey',name:'Midrange Key',label:'Mid Key',x:250,y:232,path:'M193 177L168 230A186 186 0 0 0 332 230L307 177V191H193Z'},
 {id:'free',name:'Free Throws',label:'FT',x:250,y:184,path:'M220 178H280V205H220Z'},
 {id:'cornerLeft',name:'Corner 3 Left',label:'Corner 3 L',x:35,y:56,rotate:true,path:'M12 12H64V62A186 186 0 0 0 68 101H12Z'},
 {id:'cornerRight',name:'Corner 3 Right',label:'Corner 3 R',x:465,y:56,rotate:true,path:'M488 12H436V62A186 186 0 0 1 432 101H488Z'},
 {id:'wingLeft',name:'Wing 3 Left',label:'Wing 3 L',x:61,y:171,path:'M12 101H68A186 186 0 0 0 130 204L12 310Z'},
 {id:'wingRight',name:'Wing 3 Right',label:'Wing 3 R',x:439,y:171,path:'M488 101H432A186 186 0 0 1 370 204L488 310Z'},
 {id:'slotLeft',name:'Slot 3 Left',label:'Slot 3 L',x:116,y:273,path:'M130 204A186 186 0 0 0 207 243L168 310H12Z'},
 {id:'slotRight',name:'Slot 3 Right',label:'Slot 3 R',x:384,y:273,path:'M370 204A186 186 0 0 1 293 243L332 310H488Z'},
 {id:'top',name:'Top of Key 3',label:'Top 3',x:250,y:286,path:'M207 243A186 186 0 0 0 293 243L332 310H168Z'}
];
const profileCourtYStops=[[12,12],[74,62],[202,191],[422,248],[458,300]];
function profileCourtY(value){for(let i=1;i<profileCourtYStops.length;i++){const a=profileCourtYStops[i-1],b=profileCourtYStops[i];if(value<=b[0])return a[1]+(value-a[0])*(b[1]-a[1])/(b[0]-a[0])}return 300}
function profileShotSource(shot){if(!shot||typeof shot!=='object')return '';if([shot.shotContext,shot.context,shot.source].includes('game-situation'))return 'game-situation';return shot.shotContext==='game'||shot.context==='game'||shot.source==='game'||shot.gameId?'game':'practice'}
function profileIsTestGameShot(shot){return !!shot?.gameId&&state.games.some(game=>game?.id===shot.gameId&&game.testOnly===true)}
function profileLocation(shot){return shot.x!==null&&shot.y!==null&&shot.x!==''&&shot.y!==''&&Number.isFinite(Number(shot.x))&&Number.isFinite(Number(shot.y))&&Number(shot.x)>=12&&Number(shot.x)<=488&&Number(shot.y)>=12&&Number(shot.y)<=458}
function courtZoneAt(x,storedY){
 const y=profileCourtY(storedY),left=x<250,foldedX=left?x:500-x;
 if(y<191&&x>=193&&x<=307)return y<101?'rim':'floaters';
 if(Math.hypot(x-250,y-62)<186){
  if(y<101)return left?'midCornerLeft':'midCornerRight';
  const keyEdge=193-25*(y-177)/53;
  if(y>=177&&foldedX>=keyEdge)return 'midKey';
  return left?'midWingLeft':'midWingRight';
 }
 if(y<101)return left?'cornerLeft':'cornerRight';
 if(y>=243&&foldedX>=207-39*(y-243)/67)return 'top';
 if(y>=204+106*(130-foldedX)/118)return left?'slotLeft':'slotRight';
 return left?'wingLeft':'wingRight';
}
const courtThreeZoneIds=new Set(['cornerLeft','cornerRight','wingLeft','wingRight','slotLeft','slotRight','top']);
function courtShotTypeMatchesZone(type,zone){
 if(/^THREE_[MX]$/.test(type))return courtThreeZoneIds.has(zone);
 if(/^TWO_[MX]$/.test(type)||type==='FAST_TWO')return !courtThreeZoneIds.has(zone);
 if(type==='FAST_THREE')return courtThreeZoneIds.has(zone);
 return true;
}
function profileZone(shot){
 const name=String(shot.category||shot.type||shot.drill||'').toLowerCase();
 if(/free throw|^ft_[mx]$/.test(name))return 'free';
 const namedZone=profileZones.find(zone=>zone.name.toLowerCase()===name.trim());
 if(namedZone)return namedZone.id;
 if(profileLocation(shot))return courtZoneAt(Number(shot.x),Number(shot.y));
 if(/top of key/.test(name))return 'top';
 if(/midrange|mid.range/.test(name)){
  const detail=name+' '+String(shot.drill||'').toLowerCase();
  if(/\bkey\b/.test(detail))return 'midKey';
  if(/\bcorner\b/.test(detail))return /\bright\b/.test(detail)?'midCornerRight':'midCornerLeft';
  if(/\bwing\b/.test(detail))return /\bright\b/.test(detail)?'midWingRight':'midWingLeft';
  return null;
 }
 if(/corner/.test(name))return /right/.test(name)?'cornerRight':'cornerLeft';
 if(/wing/.test(name))return /right/.test(name)?'wingRight':'wingLeft';
 if(/slot/.test(name))return /right/.test(name)?'slotRight':'slotLeft';
 if(/floater/.test(name))return 'floaters';
 if(/finish|layup|lay.up|at rim/.test(name))return 'rim';
 return null;
}
function profileIsTeam(){return document.body.dataset.profileScope==='team'}
function isTestPlayerId(id){return state.players.some(player=>player.id===id&&String(player.name||'').trim().toLowerCase()==='test player')}
function profileIsSituationGame(game){return !!(window.PTIsGameSituationMatchup?.(game)||game?.statsCategory==='game-situation'||game?.scheduleId==='a6d4920b-6180-4c40-8b0c-8c02d2b10002'||game?.id==='a6d4920b-6180-4c40-8b0c-8c02d2b10002'||(!game?.scheduleId&&String(game?.opponent||'').trim().toLowerCase()==='scrimmage'))}
function profileGames(playerId){const snapshot=window.ptPlayerGameSnapshot;return !profileIsTeam()&&playerId&&snapshot?.playerId===playerId?snapshot.games:state.games}
function profileCategory(shot){const mapped=profileZones.find(z=>z.id===shot.zone&&(/(Left|Right)$/.test(z.name)||z.id==='midKey'));const name=mapped?.name||shot.category||(shot.type==='Custom Drill'&&shot.drill?'Custom: '+shot.drill:shot.type)||profileZones.find(z=>z.id===shot.zone)?.name||'Located shots';return name==='Midrange'?'Midrange (Unspecified)':name}
function legacySidedTotals(){
 const totals=new Map(),groups=new Map();
 const legacy=state.shooting.filter(shot=>['Corner 3','Wing 3','Slot 3'].includes(shot.type)&&!profileLocation(shot)).slice().sort((a,b)=>String(a.date||'').localeCompare(String(b.date||''))||String(a.id||'').localeCompare(String(b.id||'')));
 for(const shot of legacy){
  const attempts=Number(shot.attempts),makes=Number(shot.makes);
  if(!Number.isInteger(attempts)||!Number.isInteger(makes)||attempts<1||makes<0||makes>attempts)continue;
  totals.set(shot.id,{leftAttempts:0,leftMakes:0});
  for(const [outcome,count] of [['made',makes],['missed',attempts-makes]]){
   const key=shot.type+'|'+outcome+'|'+shot.playerId;
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push({shot,count});
  }
 }
 const balance=new Map();
 for(const [key,entries] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
  const [drill,outcome]=key.split('|'),balanceKey=drill+'|'+outcome;
  const total=entries.reduce((sum,entry)=>sum+entry.count,0);
  const startLeft=(balance.get(balanceKey)||0)<=0;
  let seen=0,leftTotal=0;
  for(const {shot,count} of entries){
   const left=startLeft?Math.floor((seen+count+1)/2)-Math.floor((seen+1)/2):Math.floor((seen+count)/2)-Math.floor(seen/2);
   const split=totals.get(shot.id);
   split.leftAttempts+=left;
   if(outcome==='made')split.leftMakes+=left;
   seen+=count;leftTotal+=left;
  }
  balance.set(balanceKey,(balance.get(balanceKey)||0)+2*leftTotal-total);
 }
 return totals;
}
const midrangeNames=['Midrange Corner Left','Midrange Corner Right','Midrange Wing Left','Midrange Wing Right','Midrange Key'];
function legacyMidrangeTotals(){
 const totals=new Map(),playerCounts=new Map(),teamCounts={made:[0,0,0,0,0],missed:[0,0,0,0,0]};
 const legacy=state.shooting.filter(shot=>['Midrange','Midrange Low','Midrange High'].includes(shot.type)&&!profileLocation(shot)).slice().sort((a,b)=>String(a.date||'').localeCompare(String(b.date||''))||String(a.id||'').localeCompare(String(b.id||'')));
 const hash=value=>{let n=2166136261;for(const char of value){n^=char.charCodeAt(0);n=Math.imul(n,16777619)}return n>>>0};
 for(const shot of legacy){
  const attempts=Number(shot.attempts),makes=Number(shot.makes);
  if(!Number.isInteger(attempts)||!Number.isInteger(makes)||attempts<1||makes<0||makes>attempts)continue;
  const parts=midrangeNames.map(()=>({makes:0,attempts:0}));totals.set(shot.id,parts);
  for(const [outcome,count] of [['made',makes],['missed',attempts-makes]]){
   const key=String(shot.playerId)+'|'+outcome;
   if(!playerCounts.has(key))playerCounts.set(key,[0,0,0,0,0]);
   const own=playerCounts.get(key),team=teamCounts[outcome];
   for(let unit=0;unit<count;unit++){
    const zone=[0,1,2,3,4].sort((a,b)=>own[a]-own[b]||team[a]-team[b]||hash(String(shot.id)+'|'+outcome+'|'+unit+'|'+a)-hash(String(shot.id)+'|'+outcome+'|'+unit+'|'+b))[0];
    own[zone]++;team[zone]++;parts[zone].attempts++;
    if(outcome==='made')parts[zone].makes++;
   }
  }
 }
 return totals;
}
function profileRecords({allDates=profileAllDates,source=profileSource,player=profileIsTeam()?null:($('profilePlayer')?.value??null)}={}){
 const records=[];
 const dateMatches=date=>allDates||dateInRange(date,'court');
 const games=(profileGames(player)||[]).filter(game=>game&&typeof game==='object');
 const add=(shot,kind,date)=>{
  if((player!==null&&shot.playerId!==player)||(player===null&&profileIsTeam()&&isTestPlayerId(shot.playerId))||!dateMatches(date))return;
  const attempts=kind==='set'?Number(shot.attempts):1;
  const makes=kind==='set'?Number(shot.makes):Number(shot.made);
  if(!Number.isFinite(attempts)||!Number.isFinite(makes)||attempts<=0||makes<0||makes>attempts)return;
  records.push({...shot,date,makes,attempts,kind,zone:profileZone(shot)});
 };
 const shooting=(Array.isArray(state.shooting)?state.shooting:[]).filter(s=>profileShotSource(s)===source&&!profileIsTestGameShot(s));
 for(const shot of shooting)add(shot,'set',shot.date);
 const linked=new Set(shooting.map(s=>s.id));
 for(const shot of Array.isArray(state.court)?state.court:[]){if(!shot||profileShotSource(shot)!==source||profileIsTestGameShot(shot)||shot.shotId&&linked.has(shot.shotId))continue;add(shot,'court',shot.date)}
 if(source==='game-situation')for(const shot of Array.isArray(state.gameSituationShots)?state.gameSituationShots:[]){
  if(!shot||typeof shot!=='object')continue;
  if(shot.undone||!/^(TWO|THREE|FT)_[MX]$/.test(shot.type||''))continue;
  const zone=profileZone(shot),category=profileZones.find(z=>z.id===zone)?.name||(shot.type.startsWith('THREE')?'Game Situation 3PT':shot.type.startsWith('FT')?'Free Throws':'Game Situation 2PT');
  add({...shot,type:category,category,made:shot.type.endsWith('_M'),shotContext:'game-situation'},'game-situation',shot.date);
 }
 const normalizedSituationIds=new Set((Array.isArray(state.gameSituationShots)?state.gameSituationShots:[]).filter(Boolean).map(shot=>shot.id));
 if(source==='game-situation')for(const session of Array.isArray(state.gameSituations)?state.gameSituations:[]){
  if(!session||typeof session!=='object')continue;
  for(const event of Array.isArray(session.events)?session.events:[]){
   if(!event||typeof event!=='object')continue;
   if(!/^(TWO|THREE|FT)_[MX]$/.test(event.type)||normalizedSituationIds.has(event.id))continue;
   const zone=profileZone(event),category=profileZones.find(z=>z.id===zone)?.name||(event.type.startsWith('THREE')?'Game Situation 3PT':event.type.startsWith('FT')?'Free Throws':'Game Situation 2PT');
   add({...event,type:category,category,made:event.type.endsWith('_M'),shotContext:'game-situation'},'game-situation',session.date);
  }
 }
 if(source==='game-situation')for(const game of games){
  if(game.testOnly===true||!profileIsSituationGame(game))continue;
  for(const event of Array.isArray(game.events)?game.events:[]){
   if(!event||typeof event!=='object')continue;
   if(event.team==='opponent'||event.undone||!/^(TWO|THREE|FT)_[MX]$/.test(event.type||'')||normalizedSituationIds.has(event.id)||event.shotId&&linked.has(event.shotId))continue;
   const zone=profileZone(event),category=profileZones.find(z=>z.id===zone)?.name||(event.type.startsWith('THREE')?'Game Situation 3PT':event.type.startsWith('FT')?'Free Throws':'Game Situation 2PT');
   add({...event,type:category,category,made:event.type.endsWith('_M'),shotContext:'game-situation'},'game-situation',game.date);
  }
 }
 if(source==='game')for(const game of games){
  if(game.testOnly===true||profileIsSituationGame(game))continue;
  const boxScores=Array.isArray(game.playerStats)?game.playerStats.filter(row=>row&&typeof row==='object'):[],covered=new Set(),didNotPlay=new Set();
  const pairs=[['twoMade','twoAttempts','TWO','Game 2PT'],['threeMade','threeAttempts','THREE','Game 3PT'],['ftMade','ftAttempts','FT','Free Throws']];
  for(const row of boxScores){
   if(row.played===false){didNotPlay.add(row.playerId);continue}
   if(Number.isInteger(row.fgMade)&&Number.isInteger(row.fgAttempts)&&row.fgMade>=0&&row.fgAttempts>=row.fgMade&&row.twoMade===undefined&&row.threeMade===undefined){
    covered.add(row.playerId+'|TWO');covered.add(row.playerId+'|THREE');
    if(row.fgAttempts)add({id:`box-${game.id}-${row.playerId}-FG`,playerId:row.playerId,type:'FG',category:'Game Field Goals',makes:row.fgMade,attempts:row.fgAttempts},'set',game.date);
   }
   for(const [made,attempts,type,category] of pairs){
    if(!Number.isInteger(row[made])||!Number.isInteger(row[attempts])||row[made]<0||row[attempts]<row[made])continue;
    covered.add(row.playerId+'|'+type);
    if(row[attempts])add({id:`box-${game.id}-${row.playerId}-${type}`,playerId:row.playerId,type,category,makes:row[made],attempts:row[attempts]},'set',game.date);
   }
  }
  for(const event of Array.isArray(game.events)?game.events:[]){
   if(!event||typeof event!=='object')continue;
   if(event.team==='opponent')continue;
   if(!/^(TWO|THREE|FT)_[MX]$/.test(event.type))continue;
   if((didNotPlay.has(event.playerId)||covered.has(event.playerId+'|'+event.type.split('_')[0]))&&!isNewLiveEvent(game,event))continue;
   if(event.shotId&&linked.has(event.shotId))continue;
   add({...event,made:event.type.endsWith('_M'),category:event.type.startsWith('THREE')?'Game 3PT':event.type.startsWith('FT')?'Free Throws':'Game 2PT'},'game',game.date);
  }
 }
 // Older unsided drill results have no position. Divide their attempts between sides in the view only.
 const legacySides=legacySidedTotals();
 const legacyMidrange=legacyMidrangeTotals();
 const sided=records.flatMap(record=>{
  if(profileLocation(record)||!['Corner 3','Wing 3','Slot 3'].includes(record.type))return [record];
  const split=legacySides.get(record.id);
  const leftAttempts=split?.leftAttempts??Math.ceil(record.attempts/2);
  const rightAttempts=record.attempts-leftAttempts;
  const leftMakes=split?.leftMakes??Math.min(record.makes,leftAttempts,Math.ceil(record.makes/2));
  const rightMakes=record.makes-leftMakes;
  const leftName=record.type+' Left',rightName=record.type+' Right';
  return [{...record,type:leftName,category:leftName,zone:profileZone({type:leftName}),attempts:leftAttempts,makes:leftMakes},{...record,type:rightName,category:rightName,zone:profileZone({type:rightName}),attempts:rightAttempts,makes:rightMakes}].filter(part=>part.attempts>0);
 });
 return sided.flatMap(record=>{
  if(!['Midrange','Midrange Low','Midrange High'].includes(record.type))return [record];
  if(profileLocation(record)){
   const name=profileZones.find(zone=>zone.id===record.zone)?.name;
   return name?[{...record,type:name,category:name}]:[record];
  }
  const parts=legacyMidrange.get(record.id);
  if(!parts)return [record];
  return parts.flatMap((part,index)=>part.attempts?[{...record,type:midrangeNames[index],category:midrangeNames[index],zone:profileZone({type:midrangeNames[index]}),attempts:part.attempts,makes:part.makes}]:[]);
 });
}
const profileHeatColors=['#dc2626','#f97316','#facc15','#a3e635','#16a34a'];
const profileHeatThresholds={rim:[45,50,60,65],floaters:[30,35,45,50],midCornerLeft:[30,35,45,50],midCornerRight:[30,35,45,50],midWingLeft:[25,30,40,45],midWingRight:[25,30,40,45],midKey:[25,30,40,45],cornerLeft:[20,25,35,40],cornerRight:[20,25,35,40],wingLeft:[20,25,35,40],wingRight:[20,25,35,40],slotLeft:[20,25,35,40],slotRight:[20,25,35,40],top:[20,25,35,40],free:[50,60,70,80]};
const profilePracticeHeatThresholds={rim:[65,70,80,85],floaters:[40,45,55,60],midCornerLeft:[40,45,55,60],midCornerRight:[40,45,55,60],midWingLeft:[35,40,50,55],midWingRight:[35,40,50,55],midKey:[35,40,50,55],cornerLeft:[30,35,45,50],cornerRight:[30,35,45,50],wingLeft:[30,35,45,50],wingRight:[30,35,45,50],slotLeft:[30,35,45,50],slotRight:[30,35,45,50],top:[30,35,45,50],free:[55,65,75,85]};
const profilePracticeRatingAverages={rim:75,floaters:50,midCornerLeft:50,midCornerRight:50,midWingLeft:45,midWingRight:45,midKey:45,cornerLeft:42,cornerRight:42,wingLeft:40,wingRight:40,slotLeft:38,slotRight:38,top:38,free:70};
const profileGameHeatThresholds={rim:[68,75],floaters:[68,75],midCornerLeft:[40,50],midCornerRight:[40,50],midWingLeft:[40,50],midWingRight:[40,50],midKey:[40,50],cornerLeft:[33,38],cornerRight:[33,38],wingLeft:[33,38],wingRight:[33,38],slotLeft:[33,38],slotRight:[33,38],top:[33,38],free:[70,80]};
function practiceBenchmark(shot){const average=profilePracticeRatingAverages[shot.zone];return average===undefined?null:average/100}
function practiceShootingRating(makes,expected,attempts){return attempts?100+100*(makes-expected)/attempts:null}
const profileHeatStandardsZones=[['Finishing','rim'],['Floaters','floaters'],['Midrange Corner','midCornerLeft'],['Midrange Wing','midWingLeft'],['Midrange Key','midKey'],['Corner 3','cornerLeft'],['Wing 3','wingLeft'],['Slot 3','slotLeft'],['Top of Key 3','top'],['Free Throws','free']];
function profileCurrentHeatThresholds(){return profileSource==='practice'?profilePracticeHeatThresholds:profileSource==='game'?profileGameHeatThresholds:profileHeatThresholds}
function profileColor(makes,attempts,zone){
 if(!attempts)return '#25313d';
 const thresholds=profileCurrentHeatThresholds()[zone];if(!thresholds)return '#25313d';
 if(profileSource==='game')return profileHeatColors[100*makes<thresholds[0]*attempts?0:100*makes<thresholds[1]*attempts?2:4];
 // Compare unrounded percentages so values below a cutoff stay in their band.
 const band=thresholds.filter(cutoff=>100*makes>=cutoff*attempts).length;
 return profileHeatColors[band];
}
function renderProfileHeatStandards(){
 const thresholds=profileCurrentHeatThresholds();
 const game=profileSource==='game',head=$('heatStandardsBody')?.closest('table')?.querySelector('thead');
 if(head)head.innerHTML=game?'<tr><th>Zone</th><th>Red</th><th>Yellow</th><th>Green</th></tr>':'<tr><th>Zone</th><th>Red</th><th>Orange</th><th>Yellow</th><th>Light Green</th><th>Green</th></tr>';
 $('heatStandardsBody').innerHTML=profileHeatStandardsZones.map(([name,zone])=>{
  const cutoffs=thresholds[zone];
  if(game)return `<tr><td>${name}</td><td>&lt;${cutoffs[0]}%</td><td>${cutoffs[0]}-${cutoffs[1]-1}%</td><td>${cutoffs[1]}+%</td></tr>`;
  return `<tr><td>${name}</td><td>&lt;${cutoffs[0]}%</td>${cutoffs.slice(0,3).map((lower,index)=>`<td>${lower}-${cutoffs[index+1]-1}%</td>`).join('')}<td>${cutoffs[3]}+%</td></tr>`;
 }).join('');
}
function profileGameStats(games,playerId=null,allDates=profileAllDates){
 const api=window.PTGameStatTotals;
 const totals=new Map(api.stats.map(stat=>[stat.key,null]));
 const eligible=games.filter(game=>game.testOnly!==true&&!profileIsSituationGame(game)&&(game.played||game.final||game.events?.length||game.playerStats?.length)&&(allDates||dateInRange(game.date,'court')));
 const excluded=playerId===null?isTestPlayerId:()=>false;
 const boards=api.totalsFor(eligible,excluded);
 for(const stat of api.stats){
  const rows=playerId?[boards.get(stat.key).get(playerId)].filter(Boolean):[...boards.get(stat.key).values()];
  if(rows.length)totals.set(stat.key,rows.reduce((sum,row)=>sum+row.value,0));
 }
 return {totals,hasGames:totals.get('gp')!==null};
}
function profileSituationStats(playerId,allDates=profileAllDates){
 const excluded=playerId===null?isTestPlayerId:()=>false;
 const situationState={...state,games:profileGames(playerId)};
 const {totals}=window.PTGameSituationLeaderboardData(situationState,date=>allDates||dateInRange(date,'court'),excluded);
 return {values:totals.get(playerId)||{drb:0,orb:0,to:0},hasRecords:totals.has(playerId)};
}
const profileEditableStats=[['pf','PF · Personal Fouls'],['pts','PTS · Points'],['orb','ORB · Offensive Rebounds'],['drb','DRB · Defensive Rebounds'],['ast','AST · Assists'],['to','TO · Turnovers'],['stl','STL · Steals'],['blk','BLK · Blocks'],['pitp','PITP · Points in the Paint'],['fbp','FBP · Fast Break Points']];
// Shooting corrections: [patch key, label, PTGameStatTotals key]. Listed as made/attempts pairs.
const profileEditableShooting=[['fgMade','FGM · Field Goals Made','fgm'],['fgAttempts','FGA · Field Goal Attempts','fga'],['threeMade','3PM · Threes Made','tpm'],['threeAttempts','3PA · Three Attempts','tpa'],['ftMade','FTM · Free Throws Made','ftm'],['ftAttempts','FTA · Free Throw Attempts','fta']];
const profileShootingPairs=[['FG','fgm','fga'],['3P','tpm','tpa'],['FT','ftm','fta']];
const profileEditShort=key=>[...profileEditableStats,...profileEditableShooting].find(([patchKey])=>patchKey===key)?.[1].split(' · ')[0]||key;
let profileEditFallback={};
// values: patch key -> whole number, or null when unknown. Mirrors the server's PTHUB_INVALID_SPLITS rule.
function profileShootingError(values){
 const known=key=>Number.isInteger(values?.[key]);
 const rules=[['fgMade','fgAttempts',''],['threeMade','threeAttempts',''],['ftMade','ftAttempts',''],['threeMade','fgMade',', because made threes count as field goals'],['threeAttempts','fgAttempts',', because three attempts count as field goal attempts']];
 for(const [low,high,reason] of rules){
  if(!known(low)||!known(high)||values[low]<=values[high])continue;
  const a=profileEditShort(low),b=profileEditShort(high);
  return {key:low,message:`${a} (${values[low]}) cannot be higher than ${b} (${values[high]})${reason}. Lower ${a} or raise ${b}.`};
 }
 return null;
}
function profilePointsWarning(values){
 const {pts,fgMade,threeMade,ftMade}=values||{};
 if(![pts,fgMade,threeMade,ftMade].every(Number.isInteger))return '';
 const fromShots=2*fgMade+threeMade+ftMade;
 return pts===fromShots?'':`PTS (${pts}) does not match the made shots: 2 × FGM + 3PM + FTM = ${fromShots}. You can still save. Corrections do not change the game score.`;
}
function profileEditInputs(){return [...($('profileEditStatsForm')?.querySelectorAll('[data-edit-stat]')||[])]}
// Effective values after saving: typed numbers, or the uncorrected total for a blank field.
function profileEditValues(inputs=profileEditInputs()){
 const values={};
 for(const input of inputs){const raw=input.value.trim(),key=input.dataset.editStat;values[key]=raw===''?profileEditFallback[key]??null:/^\d+$/.test(raw)?Number(raw):null}
 return values;
}
function updateProfileEditWarning(){
 const warning=$('profileEditStatsWarning');if(!warning)return;
 const text=profilePointsWarning(profileEditValues());warning.textContent=text;warning.hidden=!text;
}
function profileEditField([key,label,valueKey=key],current){const value=current[valueKey]??'';return `<label>${esc(label)}<input type="number" min="0" max="999" step="1" inputmode="numeric" data-edit-stat="${esc(key)}" data-initial-value="${esc(value)}" value="${esc(value)}" placeholder="Not recorded"></label>`}
function renderPlayerGameEditor(playerId){
 const list=$('profileGameEditList');if(!list)return;
 if(profileStatsSource!=='live'||!playerId){list.hidden=true;list.innerHTML='';return}
 list.hidden=false;
 if(window.ptPlayerGameSnapshot?.playerId!==playerId){list.innerHTML='<h4>Edit Game by Game</h4><p class="muted profile-game-note">Loading shared Live Game stats…</p>';return}
 const games=profileGames(playerId).filter(game=>game.testOnly!==true&&!profileIsSituationGame(game)&&(profileAllDates||dateInRange(game.date,'court'))).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
 if(!games.length){list.innerHTML='<h4>Edit Game Stats</h4><p class="muted profile-game-note">No Live Game box scores are available for this player in the selected date range.</p>';return}
 const rows=games.map(game=>{
  const player=window.PTGameStatTotals.gameValues(game).find(row=>row.id===playerId);if(!player)return '';
  const summary=[...profileEditableStats.map(([key,label])=>`${label.split(' · ')[0]} ${player.values[key]??'—'}`),...profileShootingPairs.map(([short,made,attempts])=>`${short} ${player.values[made]??'—'}/${player.values[attempts]??'—'}`)].join(' · ');
  return `<div class="profile-game-edit-row"><span class="profile-game-edit-date">${esc(game.date||'Undated')} · ${esc(game.opponent||'Game')}</span><span class="profile-game-edit-summary">${esc(summary)}</span><button type="button" data-profile-edit-game="${esc(game.id)}">Edit counts</button></div>`;
 }).filter(Boolean).join('');
 list.innerHTML=`<h4>Edit Game by Game</h4><p class="muted profile-game-note">Corrections update the selected player and team totals. A coach access code is required.</p>${rows||'<p class="muted profile-game-note">No player stats are recorded for these games.</p>'}`;
 for(const button of list.querySelectorAll('[data-profile-edit-game]'))button.onclick=()=>openProfileStatsEditor(playerId,button.dataset.profileEditGame);
}
function openProfileStatsEditor(playerId,gameId){
 const dialog=$('profileEditStatsDialog'),game=profileGames(playerId).find(item=>item.id===gameId);if(!dialog||!game)return;
 const api=window.PTGameStatTotals,current=api.gameValues(game).find(row=>row.id===playerId)?.values||{};
 // What each field returns to when cleared: the totals without this player's corrections.
 const uncorrected=api.gameValues({...game,playerStats:(game.playerStats||[]).map(row=>row?.playerId===playerId?{...row,manualOverrides:{},manualOverrideAt:{}}:row)}).find(row=>row.id===playerId)?.values||{};
 profileEditFallback=Object.fromEntries([...profileEditableStats,...profileEditableShooting].map(([key,,valueKey=key])=>[key,uncorrected[valueKey]??null]));
 $('profileEditStatsGame').textContent=`${game.date||'Undated'} · vs. ${game.opponent||'Opponent'} · ${state.players.find(player=>player.id===playerId)?.name||'Player'}`;
 const shootingNode=$('profileEditShootingFields');
 $('profileEditStatsFields').innerHTML=profileEditableStats.map(field=>profileEditField(field,current)).join('')+(shootingNode?'':profileEditableShooting.map(field=>profileEditField(field,current)).join(''));
 if(shootingNode)shootingNode.innerHTML='<legend>Shooting · made / attempts</legend>'+profileEditableShooting.map(field=>profileEditField(field,current)).join('');
 $('profileEditStatsCode').value='';$('profileEditStatsStatus').textContent='';
 dialog.dataset.playerId=playerId;dialog.dataset.gameId=gameId;dialog.dataset.scheduleId=game.scheduleId||'';
 updateProfileEditWarning();
 dialog.showModal();
}
function bindProfileStatsEditor(){
 const dialog=$('profileEditStatsDialog'),form=$('profileEditStatsForm');if(!dialog||!form)return;
 $('profileEditStatsClose').onclick=$('profileEditStatsCancel').onclick=()=>dialog.close();
 form.oninput=event=>{event?.target?.removeAttribute?.('aria-invalid');updateProfileEditWarning()};
 form.onsubmit=async event=>{
  event.preventDefault();const status=$('profileEditStatsStatus'),patch={},inputs=profileEditInputs();
  for(const input of inputs)input.removeAttribute('aria-invalid');
  for(const input of inputs){
   const value=input.value.trim();if(value===input.dataset.initialValue)continue;
   if(value===''){if(input.dataset.initialValue!=='')patch[input.dataset.editStat]=null;continue}
   const number=Number(value);if(!Number.isInteger(number)||number<0||number>999){status.textContent='Enter whole numbers from 0 to 999.';input.setAttribute('aria-invalid','true');input.focus();return}
   patch[input.dataset.editStat]=number;
  }
  if(!Object.keys(patch).length){status.textContent='No stats were changed.';return}
  // Splits are checked only when this save changes one, so an unrelated fix is never blocked by older data.
  const splitError=profileEditableShooting.some(([key])=>Object.prototype.hasOwnProperty.call(patch,key))?profileShootingError(profileEditValues(inputs)):null;
  if(splitError){const input=inputs.find(item=>item.dataset.editStat===splitError.key);status.textContent=splitError.message;input?.setAttribute('aria-invalid','true');input?.focus();return}
  const save=window.ptCloudPatchLiveGamePlayerStats;if(typeof save!=='function'){status.textContent='Shared stats service is unavailable. Reload the page and try again.';return}
  const submit=form.querySelector('[type="submit"]');submit.disabled=true;status.textContent='Saving correction to Supabase…';
  try{
   await save({scheduleId:dialog.dataset.scheduleId,gameId:dialog.dataset.gameId,playerId:dialog.dataset.playerId,patch,coachCode:$('profileEditStatsCode').value});
   renderProfile();dialog.close();if(typeof toast==='function')toast('Player and team game stats updated in Supabase.');
  }catch(error){status.textContent=error?.message||'Stats could not be saved. Try again.'}
  finally{submit.disabled=false}
 };
}
function renderProfileGameStats(playerId){
 const totalsNode=$('profileGameTotals');
 if(!totalsNode)return;
 if($('profileStatsSituation')){
  const situation=profileStatsSource==='situation';
  $('profileStatsLive').setAttribute('aria-pressed',String(!situation));
  $('profileStatsSituation').setAttribute('aria-pressed',String(situation));
  $('profileGameStatsDescription').textContent=situation?'Game Situation defensive rebounds, offensive rebounds, and turnovers for the selected player and date range.':'Live Game totals for the selected player and date range.';
  $('profileGameTotalsHeading').textContent=situation?'Game Situation Totals':'Box Score Totals';
  if(situation){
   const {values,hasRecords}=profileSituationStats(playerId);
   const labels=[['drb','Defensive Rebounds'],['orb','Offensive Rebounds'],['to','Turnovers']];
   totalsNode.innerHTML='<div class="profile-situation-stat-row">'+labels.map(([key,label])=>`<div class="profile-game-stat"><small>${label}</small><strong>${values[key]}</strong></div>`).join('')+'</div>'+(hasRecords?'':'<p class="muted profile-game-empty">No Game Situation DRB, ORB, or TO recorded for this selection.</p>');
   renderPlayerGameEditor(playerId);
   return;
  }
 }
 const games=!profileIsTeam()&&!playerId?[]:profileGames(playerId);
 const {totals,hasGames}=profileGameStats(games,playerId);
 const stats=window.PTGameStatTotals.stats;
 const format=value=>value===null?'—':Number.isInteger(value)?String(value):Number(value.toFixed(1)).toString();
 const items=stats.filter(stat=>!stat.shooting).map(stat=>{
  const value=totals.get(stat.key);
  return `<div class="profile-game-stat" title="${esc(stat.label)}"><small>${esc(stat.short)}</small><strong>${format(value)}</strong></div>`;
 }).join('');
 // Shooting splits read as made/attempts pairs and include coach corrections.
 const shooting=profileShootingPairs.map(([short,madeKey,attemptsKey])=>{
  const made=totals.get(madeKey),attempts=totals.get(attemptsKey),known=Number.isFinite(made)&&Number.isFinite(attempts);
  const percent=known&&attempts>0?' · '+(100*made/attempts).toFixed(1)+'%':'';
  const label=(stats.find(stat=>stat.key===madeKey)?.label||short).replace(/ Made$/,'');
  return `<div class="profile-game-stat" title="${esc(label)} made / attempted"><small>${esc(short+percent)}</small><strong>${known?format(made)+'/'+format(attempts):'—'}</strong></div>`;
 }).join('');
 const note=!hasGames?'<p class="muted profile-game-empty">No Live Game stats recorded for this date range.</p>':'<p class="muted profile-game-note">— means this stat was not recorded.</p>';
 totalsNode.innerHTML=`<div class="profile-game-stat-shell"><div class="profile-game-stat-scroll"><div class="profile-game-stat-row">${items}</div></div></div><div class="profile-situation-stat-row profile-game-shooting-row" role="group" aria-label="Shooting splits" style="margin-top:6px">${shooting}</div>${note}`;
 renderPlayerGameEditor(playerId);
 watchStatScroll(totalsNode);
}
// The right-edge fade on a stat strip disappears once the strip is scrolled to its end or does not scroll at all.
function markStatScroll(scroll){
 const shell=scroll.parentElement;if(!shell)return;
 shell.classList.toggle('scroll-none',scroll.scrollWidth<=scroll.clientWidth+2);
 shell.classList.toggle('scroll-end',scroll.scrollLeft+scroll.clientWidth>=scroll.scrollWidth-2);
}
function watchStatScroll(node){
 if(typeof node?.querySelectorAll!=='function')return;
 for(const scroll of node.querySelectorAll('.profile-game-stat-scroll')){scroll.addEventListener('scroll',()=>markStatScroll(scroll),{passive:true});markStatScroll(scroll)}
}
function renderProfile(){
 if(!document.getElementById('profiles'))return;
 dateRangeValid('court');
 const team=profileIsTeam(),player=team?null:state.players.find(p=>p.id===$('profilePlayer').value),label=profileSourceLabel();
 $('profileIdentity').textContent=team?'Entire team · All athletes':player?`#${player.number} ${player.name}${player.position?' · '+player.position:''}`:'Choose a player to see their results.';
 $('profileChartTitle').textContent=label+' Shot Heat Chart';
 document.querySelector('.heat-legend')?.classList.toggle('game-heat-legend',profileSource==='game');
 renderProfileHeatStandards();
 for(const [source,,...ids] of profileSources)for(const id of ids){const button=$(id);if(button){button.classList.toggle('active',source===profileSource);button.setAttribute('aria-pressed',String(source===profileSource))}}
 $('allDates').classList.toggle('active',profileAllDates);$('oneDate').classList.toggle('active',!profileAllDates);
 const records=team||player?profileRecords():[],zones=new Map(profileZones.map(z=>[z.id,{m:0,a:0}]));
 let makes=0,attempts=0,mapped=0;
 const categories=new Map();
 for(const shot of records){
  makes+=shot.makes;attempts+=shot.attempts;
  if(shot.zone){const z=zones.get(shot.zone);z.m+=shot.makes;z.a+=shot.attempts;mapped+=shot.attempts}
  const category=profileCategory(shot),c=categories.get(category)||{m:0,a:0};c.m+=shot.makes;c.a+=shot.attempts;categories.set(category,c);
 }
 const minHeatAttempts=team&&profileSource==='practice'?20:1;
 $('heatZones').innerHTML=profileZones.map(z=>{const s=zones.get(z.id),visible=s.a>=minHeatAttempts;return `<path data-zone="${z.id}" d="${z.path}" fill="${profileColor(s.m,visible?s.a:0,z.id)}" stroke="#101820" stroke-width="2"><title>${esc(z.name)}: ${visible?s.m+'/'+s.a+' · '+pct(s.m,s.a):'No shots'}</title></path>`}).join('');
 $('heatLabels').innerHTML=mapped?profileZones.map(z=>{const s=zones.get(z.id),visible=s.a>=minHeatAttempts,transform=z.rotate?` transform="rotate(-90 ${z.x} ${z.y})"`:'';return `<text x="${z.x}" y="${z.y-9}" text-anchor="middle"${z.id==='midKey'?' class="heat-mid-key-label"':''}${transform}><tspan x="${z.x}">${esc(z.label||z.name)}</tspan><tspan x="${z.x}" dy="16" class="heat-zone-value">${visible?pct(s.m,s.a):'No shots'}</tspan>${visible&&!z.compact?`<tspan x="${z.x}" dy="14">${s.m}/${s.a}</tspan>`:''}</text>`}).join(''):'<text class="heat-empty-note" x="250" y="275" text-anchor="middle"><tspan x="250">No shots mapped yet.</tspan><tspan x="250" dy="22">Log shots and this court fills in.</tspan></text>';
 $('markers').innerHTML=profileSource==='game-situation'?'':records.filter(profileLocation).map(s=>`<circle cx="${Number(s.x)}" cy="${profileCourtY(Number(s.y))}" r="3" fill="${s.makes?'#fff':'#101820'}" stroke="#fff" stroke-width="1"/>`).join('');
 $('courtMode').textContent=`${label} · ${profileAllDates?'Full season':dateRangeLabel('court')} · ${mapped} of ${attempts} attempts mapped${attempts>mapped?' · '+(attempts-mapped)+' without a court zone':''}${attempts?'':'. No shots recorded for this selection.'}`;
 renderProfileGameStats(player?.id||null);
 $('profileSummary').innerHTML=`<div class="profile-compact-stats"><span><small>Made</small><strong>${makes}</strong></span><span><small>Attempts</small><strong>${attempts}</strong></span><span><small>Shooting</small><strong>${pct(makes,attempts)}</strong></span></div>`;
 $('profileCategories').innerHTML=categories.size?table(['Category','Made / Att.','%'],[...categories].map(([name,s])=>`<tr><td>${esc(name)}</td><td>${s.m}/${s.a}</td><td>${pct(s.m,s.a)}</td></tr>`)):'<p class="muted">No shot data for this selection.</p>';
 if($('teamTrendChart'))renderShootingTrend();
}
function renderShootingTrend(){
 const records=profileRecords(),select=$('trendShotType'),previous=select.value;
 const categories=[...new Set(profileRecords({allDates:true}).map(profileCategory))].sort((a,b)=>a.localeCompare(b));
 select.innerHTML='<option value="">All Shots</option>'+categories.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join('');
 select.value=categories.includes(previous)?previous:'';
 const metricSelect=$('trendMetric'),previousMetric=metricSelect.value,psrAvailable=profileSource==='practice'&&!select.value;
 metricSelect.innerHTML=(psrAvailable?'<option value="psr">Practice Shooting Rating</option>':'')+'<option value="attempts">Attempts</option><option value="makes">Makes</option><option value="percentage">Percentage</option>';
 metricSelect.value=previousMetric==='psr'&&!psrAvailable?'percentage':previousMetric;
 const metric=metricSelect.value,metricLabel=metric==='psr'?'Practice Shooting Rating (PSR+)':metric==='percentage'?'Shooting Percentage':metric==='makes'?'Makes':'Attempts';
 $('teamTrendPsrHelp').hidden=metric!=='psr';
 const grouped=new Map();let undated=0,unbenchmarked=0;
 for(const shot of records){
  if(select.value&&profileCategory(shot)!==select.value)continue;
  const date=String(shot.date||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))){undated+=shot.attempts;continue}
  const row=grouped.get(date)||{date,m:0,a:0,psrMakes:0,psrAttempts:0,expected:0};
  row.m+=shot.makes;row.a+=shot.attempts;
  if(metric==='psr'){
   const benchmark=practiceBenchmark(shot);
   if(benchmark===null)unbenchmarked+=shot.attempts;
   else{row.psrMakes+=shot.makes;row.psrAttempts+=shot.attempts;row.expected+=shot.attempts*benchmark}
  }
  grouped.set(date,row);
 }
 const days=[...grouped.values()].filter(day=>metric!=='psr'||day.psrAttempts>0).sort((a,b)=>a.date.localeCompare(b.date));
 const source=profileSourceLabel(),scope=select.value||'All shots',owner=profileIsTeam()?'Team':state.players.find(p=>p.id===$('profilePlayer').value)?.name||'Player';
 if(!days.length){$('teamTrendChart').innerHTML=`<p class="trend-empty">${metric==='psr'?'No dated shots with a PSR+ category average match this selection.':'No dated shots match this selection.'}</p>`;$('teamTrendSummary').textContent=`${owner} · ${source} · ${scope} · ${profileAllDates?'Full season':dateRangeLabel('court')}${unbenchmarked?' · '+unbenchmarked+' unrated attempts (no category average)':''}${undated?' · '+undated+' undated attempts excluded':''}`;$('teamTrendTable').innerHTML='';return}
 const value=d=>metric==='psr'?practiceShootingRating(d.psrMakes,d.expected,d.psrAttempts):metric==='percentage'?100*d.m/d.a:metric==='makes'?d.m:d.a;
 const W=Math.max(320,Math.min(900,$('teamTrendChart').clientWidth||900)),H=290,L=58,R=24,T=24,B=44;
 const values=days.map(value),lowest=Math.min(...values),highest=Math.max(...values);
 const minimum=metric==='percentage'||metric==='psr'?Math.max(0,lowest-10):Math.max(0,lowest*0.9);
 const maximum=metric==='percentage'?Math.min(100,highest+10):metric==='psr'?highest+10:highest?highest*1.1:1;
 const first=Date.parse(days[0].date+'T00:00:00Z'),last=Date.parse(days.at(-1).date+'T00:00:00Z');
 const x=d=>L+(last===first?(W-L-R)/2:(Date.parse(d.date+'T00:00:00Z')-first)/(last-first)*(W-L-R));
 const y=v=>H-B-(v-minimum)/(maximum-minimum)*(H-T-B);
 const format=v=>metric==='percentage'?v.toFixed(1)+'%':metric==='psr'?'PSR+ '+v.toFixed(1):String(v);
 const grid=Array.from({length:5},(_,i)=>{const v=minimum+(maximum-minimum)*i/4,label=Number(v.toFixed(1));return `<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="#3d4651" stroke-dasharray="3 5"/><text x="${L-10}" y="${y(v)+4}" text-anchor="end">${label}${metric==='percentage'?'%':''}</text>`}).join('');
 const labelCount=W<600?3:6;
 const labels=days.filter((_,i)=>days.length<=labelCount||i===0||i===days.length-1||i%Math.ceil(days.length/labelCount)===0).map(d=>`<text x="${x(d)}" y="${H-15}" text-anchor="middle">${d.date.slice(5)}</text>`).join('');
 const points=days.map(d=>`${x(d)},${y(value(d))}`).join(' ');
 const area=`M${x(days[0])} ${H-B} L${days.map(d=>`${x(d)} ${y(value(d))}`).join(' L')} L${x(days.at(-1))} ${H-B}Z`;
 const dots=days.map(d=>{const detail=metric==='psr'?`${d.psrMakes}/${d.psrAttempts} rated shots; ${d.expected.toFixed(1)} expected makes`:`${d.m}/${d.a}`;return `<circle cx="${x(d)}" cy="${y(value(d))}" r="5" fill="#ff8d7e" stroke="#fff" stroke-width="1.5" tabindex="0" aria-label="${d.date}: ${format(value(d))}; ${detail}"><title>${d.date}: ${format(value(d))} · ${detail}</title></circle>`}).join('');
 const description=metric==='psr'?'PSR+ compares actual makes to estimated varsity averages for each rated shot category; 100 meets expectations.':'Percentages use combined makes divided by attempts.';
 $('teamTrendChart').innerHTML=`<svg class="team-trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="trendTitle trendDescription"><title id="trendTitle">${esc(owner)} ${esc(metricLabel)} Over Time</title><desc id="trendDescription">${esc(owner+' · '+source+' · '+scope)}. Daily totals from ${days[0].date} to ${days.at(-1).date}. ${description}</desc>${grid}<path d="${area}" fill="#c63527" opacity=".15"/><polyline points="${points}" fill="none" stroke="#f37c6d" stroke-width="3" stroke-linejoin="round"/>${dots}${labels}</svg>`;
 const totals=days.reduce((t,d)=>({m:t.m+d.m,a:t.a+d.a,psrMakes:t.psrMakes+d.psrMakes,psrAttempts:t.psrAttempts+d.psrAttempts,expected:t.expected+d.expected}),{m:0,a:0,psrMakes:0,psrAttempts:0,expected:0});
 $('teamTrendSummary').textContent=metric==='psr'?`${owner} · ${source} · ${days[0].date} to ${days.at(-1).date} · ${totals.psrAttempts} rated attempts · PSR+ ${practiceShootingRating(totals.psrMakes,totals.expected,totals.psrAttempts).toFixed(1)}${unbenchmarked?' · '+unbenchmarked+' unrated attempts (no category average)':''}${undated?' · '+undated+' undated attempts excluded':''}`:`${owner} · ${source} · ${scope} · ${days[0].date} to ${days.at(-1).date} · ${totals.m}/${totals.a} made · ${pct(totals.m,totals.a)}${undated?' · '+undated+' undated attempts excluded':''}`;
 $('teamTrendTable').innerHTML=metric==='psr'?table(['Practice Date','Rated Attempts','Makes','Expected Makes','PSR+'],days.map(d=>`<tr><td>${d.date}</td><td>${d.psrAttempts}</td><td>${d.psrMakes}</td><td>${d.expected.toFixed(1)}</td><td>${value(d).toFixed(1)}</td></tr>`)):table(['Date','Attempts','Makes','Percentage'],days.map(d=>`<tr><td>${d.date}</td><td>${d.a}</td><td>${d.m}</td><td>${pct(d.m,d.a)}</td></tr>`));
}
const initializeProfileControls=()=>{
if(document.getElementById('profiles')){
 const el=id=>document.getElementById(id);
 bindProfileStatsEditor();
 if(el('profilePlayer'))el('profilePlayer').onchange=renderProfile;
 for(const [id,source] of [['profileStatsLive','live'],['profileStatsSituation','situation']])if(el(id))el(id).onclick=()=>{profileStatsSource=source;renderProfileGameStats(el('profilePlayer')?.value||null)};
 if(el('trendShotType')){el('trendShotType').onchange=renderShootingTrend;el('trendMetric').onchange=renderShootingTrend}
 if(el('teamTrendChart')){let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(renderShootingTrend,100)})}
 for(const [source,,...ids] of profileSources)for(const id of ids){const button=el(id);if(button)button.onclick=()=>{profileSource=source;renderProfile()}}
 el('allDates').onclick=()=>{profileAllDates=true;renderProfile()};
 el('oneDate').onclick=()=>{profileAllDates=false;renderProfile()};
 for(const id of ['courtStartDate','courtEndDate'])el(id).onchange=()=>{profileAllDates=false;renderProfile()};
}
};
if(document.readyState==='loading'&&typeof document.addEventListener==='function')document.addEventListener('DOMContentLoaded',initializeProfileControls,{once:true});
else initializeProfileControls();
