(()=>{
 'use strict';
 if(!document.getElementById('liveGamePage'))return;
 const situation=document.body.dataset.entryMode==='game-situation';
 const homeName=situation?'Red':'Park Tudor',eventSource=situation?'game-situation':'live-game';
 const resetActions=situation?window.PTLiveGameResets:null;
 state.gameSituations=Array.isArray(state.gameSituations)?state.gameSituations:[];
 const actions=situation?[['TWO_M','Made 2'],['TWO_X','Missed 2'],['THREE_M','Made 3'],['THREE_X','Missed 3'],['FT_M','Made FT'],['FT_X','Missed FT'],['ORB','ORB'],['DRB','DRB'],['TO','TO'],['DRAW_FOUL','Draw Foul']]:[
  ['TWO_M','2pt Make'],['TWO_X','2pt Miss'],['THREE_M','3pt Make'],['THREE_X','3pt Miss'],['FT_M','Free Throw Make'],['FT_X','Free Throw Miss'],['DRAW_FOUL','Draw Foul'],['OREB','ORB'],['DREB','DRB'],['STL','STL'],['AST','AST'],['TO','TO'],['BLK','BLK'],['FOUL','Foul'],['FAST_TWO','Fast Break 2'],['FAST_THREE','Fast Break 3']
 ];
 const tablet=matchMedia('(min-width:768px) and (min-height:600px) and (pointer:coarse)');
 let tabletTeam='pt',restoreTeam=true;
 const selectionKey=situation?'pt-situation-current-session-v1':'pt-live-current-game-v1';let selection=localStorage.getItem(selectionKey)||(situation?'new':''),point={x:250,y:300},busy=false;
 if(situation&&!state.gameSituations.some(session=>'g:'+session.id===selection&&session.date===today()))selection='new';
 const points=event=>({TWO_M:2,THREE_M:3,FT_M:1})[event.type]||0;
 const normalize=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const isScrimmageGame=game=>game?.statsCategory==='game-situation'||game?.scheduleId==='a6d4920b-6180-4c40-8b0c-8c02d2b10002'||game?.id==='a6d4920b-6180-4c40-8b0c-8c02d2b10002'||(!game?.scheduleId&&normalize(game?.opponent)==='scrimmage');
 function displayGameTime(value){
  const text=String(value||'').trim(),match=/^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text);
  if(!match)return text;
  const hour=Number(match[1]),minute=Number(match[2]);
  if(hour>23||minute>59)return text;
  return `${hour%12||12}:${match[2]} ${hour>=12?'PM':'AM'}`;
 }
 function entries(){
  if(situation)return [{key:'new',schedule:{date:today(),opponent:'White'},game:null},...state.gameSituations.slice().sort((a,b)=>String(b.createdAt||b.date).localeCompare(String(a.createdAt||a.date))).map(game=>({key:'g:'+game.id,game,schedule:null}))];
  return window.PTScheduleGameEntries();
 }
 const selectedEntry=()=>entries().find(e=>e.key===selection);
 // The cloud snapshot may contain an older copy of a game. Stamp local edits so
 // the merge can preserve an undo (including an empty event list) over that copy.
 function saveGame(game=selectedEntry()?.game){if(game)game.updatedAt=new Date().toISOString();save();if(game&&!situation)window.ptCloudQueueLiveGameSave?.(game)}
 function ensureGame(){
  const entry=selectedEntry();if(!entry)return null;
  if(entry.game){if(isScrimmageGame(entry.schedule||entry.game))entry.game.statsCategory='game-situation';return entry.game}
  if(situation){const game={id:uid(),date:today(),createdAt:new Date().toISOString(),homeTeamName:'Red',opponent:'White',opponentPlayers:[],shotContext:'game-situation',events:[],played:false};state.gameSituations.push(game);selection='g:'+game.id;localStorage.setItem(selectionKey,selection);return game}
  const item=entry.schedule,game={id:uid(),scheduleId:item.id,date:item.date,opponent:item.opponent,time:item.time||'',location:item.location||'Home',hudlUrl:item.hudlUrl||'',events:[],played:false,...(item.testOnly===true?{testOnly:true}:{}),...(isScrimmageGame(item)?{statsCategory:'game-situation'}:{})};state.games.push(game);return game;
 }
 function roster(game,team){return situation||team==='pt'?state.players:Array.isArray(game?.opponentPlayers)?game.opponentPlayers:[]}
 const lineupSize=situation?5:10;
 function slots(game,team){const values=game?.liveLineups?.[team]||[];return Array.from({length:lineupSize},(_,i)=>values[i]||'')}
 function activePlayer(game){
  const active=game?.liveActive;if(!active||!['pt','opponent'].includes(active.team)||!Number.isInteger(active.slot)||active.slot<0||active.slot>=lineupSize)return null;
  if(slots(game,active.team)[active.slot]!==active.playerId)return null;
  const player=roster(game,active.team).find(p=>p.id===active.playerId);return player?{...active,player}:null;
 }
 const playerLabel=player=>`${player.number!==undefined&&player.number!==''?'#'+player.number+' ':''}${player.name}`;
 function renderOpponentRoster(game=selectedEntry()?.game){
  const node=$('liveOpponentRoster');if(!node)return;
  const players=roster(game,'opponent');
  node.innerHTML=players.length?players.map(player=>`<div class="live-opponent-roster-row"><span>${esc(playerLabel(player))}</span><button type="button" data-remove-opponent="${esc(player.id)}" aria-label="Remove ${esc(playerLabel(player))}">Remove</button></div>`).join(''):'<p class="muted">No opponent players added yet.</p>';
 }
 function removeOpponentPlayer(playerId){
  const game=ensureGame();if(!game)return;
  const player=roster(game,'opponent').find(item=>item.id===playerId);if(!player)return;
  const removed=(game.events||[]).filter(event=>event.team==='opponent'&&event.playerId===playerId),removedPoints=removed.reduce((total,event)=>total+points(event),0);
  if(removed.length&&!window.confirm(`Remove ${player.name} and delete ${removed.length} recorded ${removed.length===1?'event':'events'}? The opponent score will be reduced by ${removedPoints} point${removedPoints===1?'':'s'}.`))return;
  game.deletedEventIds=[...new Set([...(game.deletedEventIds||[]),...removed.map(event=>event.id)])];
  game.events=(game.events||[]).filter(event=>!(event.team==='opponent'&&event.playerId===playerId));
  game.opponentPlayers=roster(game,'opponent').filter(item=>item.id!==playerId);
  if(Array.isArray(game.opponentPlayerStats))game.opponentPlayerStats=game.opponentPlayerStats.filter(row=>row.playerId!==playerId);
  game.liveLineups={pt:slots(game,'pt'),opponent:slots(game,'opponent').map(id=>id===playerId?'':id)};
  if(game.liveActive?.team==='opponent'&&game.liveActive.playerId===playerId)game.liveActive=null;
  if(removedPoints){game.opponentScore=Math.max(0,score(game,'opponent')-removedPoints);game.oppScore=game.opponentScore}
  if(tabletTeam==='opponent'&&game.liveActive===null)tabletTeam='pt';
  saveGame(game);renderOpponentRoster(game);
 }
 function score(game,team){
  const value=team==='pt'?game?.teamScore:game?.opponentScore??game?.oppScore;
  if(value!==undefined&&value!==null&&Number.isFinite(Number(value)))return Number(value);
  return (game?.events||[]).filter(e=>(e.team==='opponent'?'opponent':'pt')===team).reduce((n,e)=>n+points(e),0);
 }
 const courtYStops=[[12,12],[74,62],[202,191],[422,248],[458,300]];
 function courtY(value,reverse=false){const from=reverse?1:0,to=reverse?0:1;for(let i=1;i<courtYStops.length;i++){const a=courtYStops[i-1],b=courtYStops[i];if(value<=b[from])return a[to]+(value-a[from])*(b[to]-a[to])/(b[from]-a[from])}return courtYStops.at(-1)[to]}
 function updateDot(){for(const id of ['liveCourtDot','liveCourtDotHalo']){const dot=$(id);dot.setAttribute('cx',String(point.x));dot.setAttribute('cy',String(courtY(point.y)))}const zone=profileZones.find(item=>item.id===courtZoneAt(point.x,point.y));$('liveLocationText').textContent=`${zone?.name||'Court'} · ${point.x}, ${point.y}`}
 function render(){
  const list=entries();if(!list.some(e=>e.key===selection))selection=situation?'new':'';
  if($('liveGameSelector')){$('liveGameSelector').innerHTML=situation?list.map(entry=>`<option value="${esc(entry.key)}">${entry.key==='new'?'New Red vs White session':esc(entry.game.date)+' - Red vs White #'+(state.gameSituations.indexOf(entry.game)+1)+' - '+esc(new Date(entry.game.createdAt||entry.game.date).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}))}</option>`).join(''):'<option value="">Select a game</option>'+list.map(entry=>{const item=entry.schedule||entry.game;return `<option value="${esc(entry.key)}">${esc(item.date||'Date TBD')} · ${item.location==='Away'?'@':'vs'} ${esc(item.opponent||'Opponent TBD')}${item.time?' · '+esc(displayGameTime(item.time)):''}</option>`}).join('');$('liveGameSelector').value=selection;}
  const entry=selectedEntry(),game=entry?.game,opponent=situation?'White':(entry?.schedule||game)?.opponent||'Opponent',active=activePlayer(game);
  if(restoreTeam){tabletTeam=game?.liveActive?.team||'pt';restoreTeam=false}
  $('liveTabletOpponent').textContent=opponent;$('liveScoreOpponent').textContent=opponent;$('livePtScore').textContent=score(game,'pt');$('liveOpponentScore').textContent=score(game,'opponent');
  $('liveGamePage').dataset.tabletTeam=tabletTeam;
  for(const button of document.querySelectorAll('[data-live-team]')){button.setAttribute('aria-pressed',String(button.dataset.liveTeam===tabletTeam));button.disabled=!entry}
  $('liveOpponentName').textContent=opponent;$('liveAddOpponent').disabled=!entry;
  if($('liveGameTeams'))$('liveGameTeams').textContent=`${homeName} vs ${opponent}`;
  $('liveGameScore').textContent=`${score(game,'pt')} \u2013 ${score(game,'opponent')}`;
  $('liveGameScore').setAttribute('aria-label',`${homeName} ${score(game,'pt')}, ${opponent} ${score(game,'opponent')}`);
  if(situation){
   $('liveResetScore').disabled=!game||(!score(game,'pt')&&!score(game,'opponent'));
   $('liveResetRoster').disabled=!game||!([...slots(game,'pt'),...slots(game,'opponent')].some(Boolean)||game.liveActive);
  }
  const saved=game?.liveCourtPoint;if(saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y))point={x:Math.max(12,Math.min(488,saved.x)),y:Math.max(12,Math.min(458,saved.y))};updateDot();
  $('livePlayerSlots').innerHTML=Array.from({length:lineupSize},(_,slot)=>['pt','opponent'].map(team=>{
   const lineup=slots(game,team),id=lineup[slot],players=roster(game,team),player=players.find(p=>p.id===id),isActive=active?.team===team&&active.slot===slot;
   const emptyLabel=situation?'<span class="live-player-empty-standard">Select player</span><span class="live-player-empty-mobile">Select</span>':'Select player';
   return `<div class="live-slot-dropdown ${isActive?'selected':''}" data-live-slot="${team}:${slot}" data-live-team-slot="${team}"><button type="button" class="live-player-activate" data-live-activate="${team}:${slot}" aria-pressed="${!!isActive}" title="${player?esc(playerLabel(player)):'Use the arrow to choose a player'}" ${!entry||!player?'disabled':''}>${player?'<span class="live-player-number">'+(player.number!==undefined&&player.number!==''?'#'+esc(player.number):'')+'</span> <span class="live-player-name">'+esc(player.name)+'</span>':emptyLabel}${situation&&player?'<span class="live-player-mobile">'+esc(player.name.trim().split(/\s+/).at(-1))+'</span>':''}</button><span class="live-player-arrow" aria-hidden="true">&#9662;</span><select data-live-player="${team}:${slot}" aria-label="Change ${team==='pt'?homeName:esc(opponent)} player ${slot+1}" aria-describedby="liveSelectedPlayer" ${!entry?'disabled':''}><option value="">Select player</option>${players.map(p=>`<option value="${esc(p.id)}" ${p.id===id?'selected':''} ${lineup.some((value,i)=>i!==slot&&value===p.id)||situation&&slots(game,team==='pt'?'opponent':'pt').includes(p.id)?'disabled':''}>${esc(playerLabel(p))}</option>`).join('')}</select></div>`;
  }).join('')).join('');
  $('liveRosterNote').innerHTML=state.players.length?'':'Add Park Tudor players in <a href="coach-review.html#roster">Coach Review → Roster</a>.';
  $('liveSelectedPlayer').textContent=active?`${active.team==='pt'?homeName:opponent} · ${playerLabel(active.player)}`:entry?'Choose a player above.':'Select a game and player.';
  $('liveStatButtons').innerHTML=actions.map(([type,label])=>`<button type="button" data-live-stat="${type}" ${!active||busy?'disabled':''} class="${type.endsWith('_M')||type==='FAST_TWO'||type==='FAST_THREE'?'live-make':type.endsWith('_X')?'live-miss':''}${situation&&['DRB','ORB','TO','DRAW_FOUL'].includes(type)?' live-situation-extra':''}"${situation&&['DRB','ORB','TO'].includes(type)?` aria-label="${type==='DRB'?'Defensive Rebounds':type==='ORB'?'Offensive Rebounds':'Turnovers'}"`:''}>${label}</button>`).join('');
  const last=(game?.events||[]).at(-1),lastPlayer=last?roster(game,last.team==='opponent'?'opponent':'pt').find(p=>p.id===last.playerId):null;
  $('liveUndo').disabled=!last||last.source!==eventSource;
  $('liveUndo').setAttribute('aria-label',last?.type==='RESET_SCORE'?'Undo score reset':last?.type==='RESET_ROSTER'?'Undo roster reset':'Undo last entry');
  if($('liveGenerateReport'))$('liveGenerateReport').disabled=!entry;
  $('liveLastEntry').textContent=last?.source!==eventSource?'':last.type==='RESET_SCORE'?'Score reset to 0 – 0. Undo restores the previous score.':last.type==='RESET_ROSTER'?'Both on-court lineups cleared. Undo restores them.':`Saved: ${last.team==='opponent'?opponent:homeName} · ${lastPlayer?playerLabel(lastPlayer):last.playerName||'Player'} · ${last.label||last.type} · (${last.x}, ${last.y})`;
 }
 function arrangeTabletFooter(){
  const destination=tablet.matches?$('liveScoreFooter'):document.querySelector('.live-last-entry');
  if($('liveUndo').parentElement!==destination)destination.insertBefore($('liveUndo'),tablet.matches?($('liveGenerateReport')||null):null);
 }
 document.querySelector('.live-tablet-teams').addEventListener('click',e=>{
  const button=e.target.closest('[data-live-team]');if(!button||button.disabled)return;
  tabletTeam=button.dataset.liveTeam;
  const game=selectedEntry()?.game;
  if(game&&game.liveActive?.team!==tabletTeam){
   const lineup=slots(game,tabletTeam),slot=lineup.findIndex(id=>roster(game,tabletTeam).some(p=>p.id===id));
   game.liveActive=slot>=0?{team:tabletTeam,slot,playerId:lineup[slot]}:null;saveGame(game);
  }else render();
 });
 tablet.addEventListener('change',arrangeTabletFooter);arrangeTabletFooter();
 function setLineup(game,team,slot,id){
  const lineup=slots(game,team);if(id&&(!roster(game,team).some(p=>p.id===id)||lineup.some((value,i)=>i!==slot&&value===id)||situation&&slots(game,team==='pt'?'opponent':'pt').includes(id)))return false;
  game.liveLineups={pt:slots(game,'pt'),opponent:slots(game,'opponent'),...game.liveLineups};game.liveLineups[team]=lineup;lineup[slot]=id;
  if(id)game.liveActive={team,slot,playerId:id};else if(game.liveActive?.team===team&&game.liveActive.slot===slot)game.liveActive=null;
  return true;
 }
 if($('liveGameSelector'))$('liveGameSelector').onchange=e=>{selection=e.target.value;localStorage.setItem(selectionKey,selection);point={x:250,y:300};restoreTeam=true;render()};
 $('livePlayerSlots').onchange=e=>{
  const select=e.target.closest('[data-live-player]');if(!select)return;const [team,index]=select.dataset.livePlayer.split(':'),game=ensureGame();if(!game)return;
  if(setLineup(game,team,Number(index),select.value))saveGame(game);else render();
 };
 $('livePlayerSlots').onclick=e=>{
  const button=e.target.closest('[data-live-activate]');if(!button)return;
  const [team,index]=button.dataset.liveActivate.split(':'),game=ensureGame();if(!game)return;
  const slot=Number(index),playerId=slots(game,team)[slot];if(!playerId||!roster(game,team).some(player=>player.id===playerId))return;
  game.liveActive={team,slot,playerId};saveGame(game);
 };
 function moveDot(x,y){point={x:Math.max(12,Math.min(488,Math.round(x))),y:Math.max(12,Math.min(458,Math.round(y)))};updateDot();if(selectedEntry()){const game=ensureGame();game.liveCourtPoint={...point};saveGame(game)}}
 $('liveCourt').onclick=e=>{const court=$('liveCourt'),position=court.createSVGPoint();position.x=e.clientX;position.y=e.clientY;const transformed=position.matrixTransform(court.getScreenCTM().inverse());moveDot(transformed.x,courtY(transformed.y,true))};
 $('liveCourt').onkeydown=e=>{const steps={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,-5],ArrowDown:[0,5]};if(!steps[e.key])return;e.preventDefault();moveDot(point.x+steps[e.key][0],point.y+steps[e.key][1])};
 $('liveStatButtons').onclick=e=>{
  const button=e.target.closest('[data-live-stat]');if(!button||busy)return;const action=actions.find(([type])=>type===button.dataset.liveStat);if(!action)return;
  const game=ensureGame(),active=activePlayer(game);if(!game||!active)return;
  const shotZone=courtZoneAt(point.x,point.y),threeZone=courtThreeZoneIds.has(shotZone);
  const type=action[0]==='FAST_TWO'?'TWO_M':action[0]==='FAST_THREE'?'THREE_M':action[0];
  if(!courtShotTypeMatchesZone(type,shotZone))return toast(`This location is a ${threeZone?'3-point':'2-point'} zone. Move the dot or choose the matching shot button.`);
  busy=true;let recorded=false;
  try{
   const before={pt:score(game,'pt'),opponent:score(game,'opponent')};
   const event={id:uid(),playerId:active.player.id,playerName:active.player.name,team:active.team,type,label:action[1],x:point.x,y:point.y,fastBreak:action[0]==='FAST_TWO'||action[0]==='FAST_THREE',inPaint:type==='TWO_M'&&['rim','floaters'].includes(shotZone),recordedAt:new Date().toISOString(),source:eventSource,shotContext:situation||isScrimmageGame(game)?'game-situation':'game',scoreBefore:before};
   const events=Array.isArray(game.events)?game.events:[];game.events=events;events.push(event);game.played=true;game.final=false;
   if(situation)state.gameSituationShots.push({id:event.id,playerId:event.playerId,date:game.date,type:event.type,x:event.x,y:event.y,recordedAt:event.recordedAt,undone:false});
   game.teamScore=before.pt+(active.team==='pt'?points(event):0);game.opponentScore=before.opponent+(active.team==='opponent'?points(event):0);game.oppScore=game.opponentScore;
   saveGame(game);recorded=true;
  }finally{busy=false;render();if(recorded)$('liveStatButtons').querySelector(`[data-live-stat="${action[0]}"]`)?.classList.add('live-stat-flash')}
 };
 if(situation){
  $('liveResetScore').onclick=()=>{
   const game=selectedEntry()?.game;if(!game)return;
   const before={pt:score(game,'pt'),opponent:score(game,'opponent')};
   if(!before.pt&&!before.opponent)return;
   resetActions.score(game,uid(),eventSource,before);saveGame(game);
  };
  $('liveResetRoster').onclick=()=>{
   const game=selectedEntry()?.game;if(!game)return;
   const lineups={pt:slots(game,'pt'),opponent:slots(game,'opponent')};
   if(![...lineups.pt,...lineups.opponent].some(Boolean)&&!game.liveActive)return;
   resetActions.roster(game,uid(),eventSource,lineups,game.liveActive);saveGame(game);
  };
 }
 $('liveUndo').onclick=()=>{
  const game=selectedEntry()?.game,last=game?.events?.at(-1);if(!last||last.source!==eventSource)return;
   if(situation&&resetActions.undo(game)){saveGame(game);return}
   if(!situation)game.deletedEventIds=[...new Set([...(game.deletedEventIds||[]),last.id])];
   game.events.pop();
   if(situation){const shot=state.gameSituationShots.find(x=>x.id===last.id);if(shot)shot.undone=true;else state.gameSituationShots.push({id:last.id,playerId:last.playerId,date:game.date,type:last.type,x:last.x,y:last.y,recordedAt:last.recordedAt,undone:true});}
   game.teamScore=last.scoreBefore?.pt??Math.max(0,score(game,'pt')-(last.team==='opponent'?0:points(last)));game.opponentScore=last.scoreBefore?.opponent??Math.max(0,score(game,'opponent')-(last.team==='opponent'?points(last):0));game.oppScore=game.opponentScore;saveGame(game);
 };
 if($('liveGenerateReport'))$('liveGenerateReport').onclick=async()=>{
  const entry=selectedEntry();if(!entry)return toast('Select a game before generating a report.');
  const reportWindow=window.open('about:blank','_blank');
  const reportScheduleId=entry.game?.scheduleId||entry.schedule?.id;
  if(!situation&&reportScheduleId){try{const refreshedCloud=await window.ptCloudRefreshLiveGame?.(reportScheduleId);if(!refreshedCloud?.synced){reportWindow?.close();return toast('The shared game has not finished syncing. Wait for Supabase to save it, then generate the report again.')}}catch(error){reportWindow?.close();return toast('Could not refresh the shared game before generating the report: '+(error?.message||'try again.'))}}
  const refreshed=selectedEntry()||entry,game={...(refreshed.schedule||{}),...(refreshed.game||{}),events:refreshed.game?.events||[],...(situation?{homeTeamName:'Red',opponentPlayers:state.players}:{} )};
  const id=uid(),snapshot={game,players:state.players,createdAt:new Date().toISOString()};
  let stored=false;
  try{
   // Keep a few report snapshots for reload/printing without changing game records.
   const old=Object.keys(localStorage).filter(key=>key.startsWith('pt-game-report-')).sort((a,b)=>{
    try{return String(JSON.parse(localStorage.getItem(a)).createdAt).localeCompare(String(JSON.parse(localStorage.getItem(b)).createdAt))}catch{return 0}
   });
   while(old.length>=5)localStorage.removeItem(old.shift());
   localStorage.setItem('pt-game-report-'+id,JSON.stringify(snapshot));
   stored=true;
  }catch{}
  const url='game-report.html?report='+encodeURIComponent(id);
  const transfer='pt-game-report-snapshot:'+JSON.stringify(snapshot);
  try{
   if(reportWindow){if(!stored)reportWindow.name=transfer;reportWindow.opener=null;reportWindow.location.replace(url)}
   else{if(!stored)window.name=transfer;location.assign(url)}
  }catch(error){reportWindow?.close();toast('Could not open the game report: '+(error?.message||'try again.'))}
 };
 $('liveAddOpponent').onclick=()=>{if(situation||!selectedEntry())return;$('liveOpponentForm').reset();$('liveOpponentError').textContent='';renderOpponentRoster();$('liveOpponentDialog').showModal()};
 if($('liveOpponentRoster'))$('liveOpponentRoster').onclick=e=>{const button=e.target.closest('[data-remove-opponent]');if(button)removeOpponentPlayer(button.dataset.removeOpponent)};
 $('liveCloseOpponent').onclick=()=>$('liveOpponentDialog').close();
 $('liveOpponentForm').onsubmit=e=>{
  e.preventDefault();if(situation)return;const game=ensureGame();if(!game)return;const name=$('liveOpponentPlayerName').value.trim(),number=$('liveOpponentPlayerNumber').value.trim();if(!name)return;
  const players=roster(game,'opponent');if(number!==''&&players.some(p=>p.number!==''&&Number(p.number)===Number(number))){$('liveOpponentError').textContent='That jersey number is already on this opponent roster.';return}
  const player={id:'opponent-'+uid(),name,number};game.opponentPlayers=[...players,player];
  const lineup=slots(game,'opponent'),empty=lineup.indexOf('');if(empty>=0)setLineup(game,'opponent',empty,player.id);
  tabletTeam='opponent';saveGame(game);$('liveOpponentDialog').close();
 };
 window.renderLiveGame=render;if(!situation)window.seedSeasonSchedule?.();render();
})();
