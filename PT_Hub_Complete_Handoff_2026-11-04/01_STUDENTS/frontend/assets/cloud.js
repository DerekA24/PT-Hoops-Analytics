/* PT Basketball Analytics Hub: shared courtside release. Public shooting, secured coach edits. */
(()=>{'use strict';
 const base='https://jbznaeunhtqgagnqweqw.supabase.co';
 const endpoint=base+'/functions/v1/pt-hub';
 const REQUEST_TIMEOUT_MS=20000,MASS_DELETE_LIMIT=10,RETRY_BASE_MS=1000,RETRY_MAX_MS=60000,DEFAULT_NOTE='Public courtside entry';
 // One upload carries up to MAX_BATCH records, and a screen wake only refetches when the last snapshot is older than REFRESH_MIN_GAP_MS.
 const MAX_BATCH=100,REFRESH_MIN_GAP_MS=20000;
 // Vercel serves clean URLs, so /leaderboards is leaderboards.html. Every page check below keys on the file name.
 const page=(()=>{const last=location.pathname.split('/').pop()||'index.html';return last.includes('.')?last:last+'.html'})();
 const fullPages=new Set(['leaderboards.html','other-leaderboards.html','team-profile.html']);
 const schedulePages=new Set(['live-game.html','schedule.html']);
 const playerPage=page==='player-profiles.html';
 const coachPage=page==='coach-review.html';
 const situationPage=page==='game-situation.html';
 const scope=()=>fullPages.has(page)?'full':coachPage&&window.PTCoachAccess?.isUnlocked()?'coach':page==='schedule.html'?'schedule-only':schedulePages.has(page)?'schedule':playerPage?'player':situationPage?'situation':'entry';
 const shotIds=new Set(state.shooting.map(s=>s.id));
 const knownPlayers=new Set(state.players.map(p=>p.id));
 const pendingKey='pt_hub_pending_v1',rejectedKey='pt_hub_rejected_v1',cloudPlayersKey='pt_hub_cloud_players_v1',pendingResultsKey='pt_hub_pending_drill_results_v1',tokensKey='pt_hub_owner_tokens_v1',deviceKey='pt_hub_device_v1',cloudResultsKey='pt_hub_cloud_drill_results_v1',MAX_OWNER_TOKENS=5000,MAX_REMEMBERED_RESULTS=5000,TRANSIENT_REJECTION_LIMIT=20;
 const readJson=(key,fallback)=>{try{const value=JSON.parse(localStorage.getItem(key)||'null');return value??fallback}catch{return fallback}};
 const writeJson=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}};
 let pending=readJson(pendingKey,[]).filter(id=>typeof id==='string');
 let rejected=readJson(rejectedKey,[]).filter(x=>x&&typeof x==='object'&&typeof x.id==='string');
 let cloudPlayerIds=new Set(readJson(cloudPlayersKey,[]).filter(id=>typeof id==='string'));
 // Each uploaded shot carries a random owner token so this device, and only this device, can undo it without a coach code.
 let ownerTokens=readJson(tokensKey,{});if(!ownerTokens||typeof ownerTokens!=='object'||Array.isArray(ownerTokens))ownerTokens={};
 const randomToken=()=>{const bytes=new Uint8Array(24);if(typeof crypto!=='undefined'&&crypto.getRandomValues)crypto.getRandomValues(bytes);else for(let i=0;i<bytes.length;i++)bytes[i]=Math.random()*256|0;return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')};
 // The server rate-limits per device id instead of per network address, so a gym full of phones on one Wi-Fi network no longer shares one budget.
 const deviceId=(()=>{let saved=null;try{saved=localStorage.getItem(deviceKey)}catch{}if(typeof saved==='string'&&/^[0-9a-f]{32}$/.test(saved))return saved;const fresh=randomToken().slice(0,32);try{localStorage.setItem(deviceKey,fresh)}catch{}return fresh})();
 const rememberTokens=()=>{const keys=Object.keys(ownerTokens);if(keys.length>MAX_OWNER_TOKENS)for(const key of keys.slice(0,keys.length-MAX_OWNER_TOKENS))delete ownerTokens[key];writeJson(tokensKey,ownerTokens)};
 const ownerToken=id=>{if(!ownerTokens[id]){ownerTokens[id]=randomToken();rememberTokens()}return ownerTokens[id]};
 const forgetToken=id=>{if(ownerTokens[id]){delete ownerTokens[id];rememberTokens()}};
 // Drill results already in the shared database are remembered on the device, so a reload does not re-send the season.
 let roster=new Map(),drills=new Map(),cloudShots=new Map(),cloudDrillResults=new Set(readJson(cloudResultsKey,[]).filter(id=>typeof id==='string')),cloudSituationShots=new Map(),situationLoaded=false,situationSyncing=false,legacySituationMode=false,cloudSituationSignature='',cloudScheduleSignature='',scheduleLoaded=false,scheduleSyncing=false,queuedScheduleSignature='',liveGameSyncTimer=null,liveGameSyncBusy=false,liveGameRetryDelay=RETRY_BASE_MS,liveError='',clockSamples=[],busy=false,lastError='',resultRetryDelay=RETRY_BASE_MS,resultRetryTimer=null,shotRetryDelay=RETRY_BASE_MS,shotRetryTimer=null,lastLoadAt=0;
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const status=document.createElement('div');status.id='ptSharedStatus';status.setAttribute('role','status');status.textContent='Connecting shared team data…';
 if(!fullPages.has(page)&&!playerPage&&page!=='live-game.html')status.hidden=true;
 document.querySelector('nav')?.insertAdjacentElement('afterend',status);
 const badge=document.getElementById('storageStatus');
 const label=(msg,error=false)=>{lastError=error?msg:'';status.textContent=msg;status.classList.toggle('pt-error',error);if(badge)badge.textContent=error?'Cloud save needs attention':'Shared team data · Supabase';};
 // A queue that cannot be written to storage is the one failure a reload would hide, so it stays reported until a write succeeds.
 const STORAGE_FAILURE='This device could not save its sync queue. Keep this page open until the shots upload.';
 let storageFailed=false;
 const remember=()=>{storageFailed=!writeJson(pendingKey,pending);if(storageFailed)label(STORAGE_FAILURE,true)};
 const rememberRejected=()=>writeJson(rejectedKey,rejected);
 const rememberCloudResults=()=>writeJson(cloudResultsKey,[...cloudDrillResults].slice(-MAX_REMEMBERED_RESULTS));
 // Ids this tab itself queued. Ids another tab queued stay in the shared list untouched, since only that tab holds the shot.
 const queuedHere=new Set();
 // Shots undone while their upload was in flight: removed from the cloud as soon as the upload lands.
 const inFlight=new Set(),undoAfterUpload=new Set();
 const transientRejections=new Map();
 window.addEventListener('storage',e=>{if(!e||typeof e.key!=='string')return;if(e.key===pendingKey)pending=readJson(pendingKey,[]).filter(id=>typeof id==='string');if(e.key===rejectedKey)rejected=readJson(rejectedKey,[]).filter(x=>x&&typeof x==='object'&&typeof x.id==='string');if(e.key===cloudResultsKey)for(const id of readJson(cloudResultsKey,[]))if(typeof id==='string')cloudDrillResults.add(id);if(e.key===tokensKey){const fresh=readJson(tokensKey,{});if(fresh&&typeof fresh==='object'&&!Array.isArray(fresh))ownerTokens={...fresh,...ownerTokens}}});
 const persist=()=>{if(typeof window.ptPersistState==='function')window.ptPersistState()};
 const credential=()=>window.PTCoachAccess?.cloudCredential()||'';
 const isClientError=e=>Number.isInteger(e?.status)&&e.status>=400&&e.status<500&&e.status!==429;
 // Server reasons arrive with or without a closing period. Ends one exactly once so the next sentence reads cleanly.
 const asSentence=text=>{const value=String(text||'').trim().replace(/[\s.]+$/,'')||'No reason was given';return /[!?]$/.test(value)?value:value+'.'};
 function request(action,method='GET',body=null,token='',query=''){
   const controller=typeof AbortController==='function'?new AbortController():null,timer=controller?setTimeout(()=>controller.abort(),REQUEST_TIMEOUT_MS):null;
   return fetch(endpoint+'?action='+encodeURIComponent(action)+query,{method,...(controller?{signal:controller.signal}:{}),headers:{'Content-Type':'application/json','X-PT-Device':deviceId,...(token?{'X-Coach-Access-Code':token}:{})},...(body?{body:JSON.stringify(body)}:{})})
    .then(async r=>{let v;try{v=await r.json()}catch{throw Error('Cloud service unavailable')}if(!r.ok){const err=Error(v.error||'Cloud request failed');err.status=r.status;throw err}return v})
    .catch(e=>{if(e?.name==='AbortError')throw Error('Cloud request timed out');throw e})
    .finally(()=>clearTimeout(timer));
 }
 window.ptCloudStatus=()=>({error:storageFailed?STORAGE_FAILURE:lastError,pending:pending.length+pendingDrillResults.length,rejected:rejected.length});
 window.ptCloudPatchLiveGamePlayerStats=async({scheduleId,gameId,playerId,patch,coachCode}={})=>{
  const result=await request('live_game_stats_patch','POST',{scheduleId,gameId,playerId,patch},coachCode||'');
  const game=result.game;
  if(game&&window.ptPlayerGameSnapshot?.playerId===playerId){
   const games=window.ptPlayerGameSnapshot.games||[],index=games.findIndex(item=>item.id===game.id);
   if(index>=0)games[index]=game;else games.push(game);
   window.ptPlayerGameSnapshot={...window.ptPlayerGameSnapshot,games};
  }
  return game;
 };
 window.ptCloudDeleteScheduleGame=async({scheduleId,gameId}={})=>request('schedule_game_delete','POST',{scheduleId:uuid.test(scheduleId||'')?scheduleId:null,gameId:uuid.test(gameId||'')?gameId:null},await token());
 window.ptCloudHasShot=(id)=>cloudShots.has(id);
 // Called after a backup import or cross-tab state swap so id changes are not mistaken for coach deletions.
 window.ptCloudResync=()=>{shotIds.clear();for(const s of state.shooting)shotIds.add(s.id);knownPlayers.clear();for(const p of state.players)knownPlayers.add(p.id);pending=pending.filter(id=>shotIds.has(id));remember()};
 // Secure deletion bridge for Coach Review. Never claim success before Supabase confirms.
 window.ptCoachDeleteShot=async(id)=>{
  if(!cloudShots.has(id)&&!state.shooting.some(s=>s.id===id&&s.source==='supabase'))return;
  const jwt=await token();
  await request('shot','DELETE',{id},jwt);
  cloudShots.delete(id);forgetToken(id);
  shotIds.delete(id);
  pending=pending.filter(x=>x!==id);
  remember();
  label('Coach deletion confirmed in Supabase');
 };
 window.ptCloudSendPlayer=(p)=>window.PTCoachAccess?.isUnlocked()?sendPlayer(p):Promise.resolve();
 window.ptCloudDeactivatePlayer=async(p)=>{if(!window.PTCoachAccess?.isUnlocked()||!uuid.test(p?.id||''))return;try{await request('player','POST',{id:p.id,full_name:p.name,jersey_number:p.number||null,grade:p.grade,position:p.position,active:false},await token());roster.delete(p.id);cloudPlayerIds.delete(p.id);writeJson(cloudPlayersKey,[...cloudPlayerIds]);label('Player removed from the shared roster')}catch(e){label('Player removal not synchronized: '+e.message,true)}};
 window.ptCloudChangeCoachCode=(current,next)=>request('coach_code','POST',{code:next},current);
 const validShot=s=>uuid.test(s.id)&&uuid.test(s.playerId)&&Number(s.attempts)===1&&(Number(s.makes)===0||Number(s.makes)===1);
 function noticeChanges(){
   const current=new Set(state.shooting.map(s=>s.id)),rejectedIds=new Set(rejected.map(x=>x.id));
   for(const s of state.shooting){if(!shotIds.has(s.id)&&validShot(s)&&!rejectedIds.has(s.id)&&!pending.includes(s.id)){pending.push(s.id);queuedHere.add(s.id)}}
   const vanished=Array.from(shotIds).filter(id=>!current.has(id)&&(cloudShots.has(id)||inFlight.has(id)));
   if(vanished.length>MASS_DELETE_LIMIT)label(vanished.length+' shared shots disappeared from this device at once. Cloud copies were kept; use Coach Review to delete individual shots.',true);
   else for(const id of vanished){if(inFlight.has(id)&&!cloudShots.has(id))undoAfterUpload.add(id);else removeShot(id)}
   for(const s of state.shooting){if(s.dirty&&cloudShots.has(s.id)&&validShot(s)&&Number(s.makes)!==Number(cloudShots.get(s.id).made))coachMutation('PATCH',s,s.makes===1)}
   for(const result of state.drillResults||[])if(uuid.test(result.id)&&!cloudDrillResults.has(result.id)&&!pendingDrillResults.some(x=>x.id===result.id)&&!rejectedIds.has(result.id))pendingDrillResults.push(result);
   shotIds.clear();for(const id of current)shotIds.add(id);remember();
   if(pending.length)flush();
   if(pendingDrillResults.length)flushDrillResults();
   if(scheduleLoaded&&page!=='live-game.html'&&window.PTCoachAccess?.isUnlocked()){const signature=scheduleSignature(state.schedule,state.games);if(signature!==cloudScheduleSignature)syncSchedule(signature)}
   if(situationLoaded&&state.gameSituationShots.some(shot=>validSituationShot(shot)&&(!cloudSituationShots.has(shot.id)?!shot.undone:shot.undone&&!cloudSituationShots.get(shot.id))))syncGameSituationShots();
   if(legacySituationMode){const situations=state.gameSituations||[],signature=JSON.stringify(situations);if(signature!==cloudSituationSignature)syncLegacyGameSituations(situations,signature)}
   if(window.PTCoachAccess?.isUnlocked())for(const p of state.players){if(!knownPlayers.has(p.id)){knownPlayers.add(p.id);sendPlayer(p)}}
 }
 let debounce=null;window.ptCloudQueueSave=()=>{clearTimeout(debounce);debounce=setTimeout(noticeChanges,80)};
 let pendingDrillResults=readJson(pendingResultsKey,[]).filter(x=>x&&typeof x==='object'&&uuid.test(x.id||''));
 const rememberDrillResults=()=>writeJson(pendingResultsKey,pendingDrillResults);
 const reject=(id,reason)=>{rejected=rejected.filter(item=>item.id!==id);rejected.push({id,reason,at:new Date().toISOString()});rememberRejected()};
 const clearRejection=id=>{const remaining=rejected.filter(item=>item.id!==id);if(remaining.length!==rejected.length){rejected=remaining;rememberRejected()}};
 // A batch reply names what was saved and what was refused. Anything the server did not mention stays queued and is sent again; uploads are idempotent by id.
 // Only the server's per-record verdicts count as rejections. A failure of the whole request (old function, origin, outage) keeps every record queued.
 // 'Unknown player or drill' usually means this phone's roster is older than the coach's last edit, so those records wait for the next snapshot instead of being set aside. After many tries they are set aside for real.
 const isTransient=item=>/unknown player|unknown drill/i.test(String(item?.error||''));
 const settleBatch=(reply,ids)=>{const saved=new Set((Array.isArray(reply?.saved)?reply.saved:[]).filter(id=>ids.has(id)));const named=(Array.isArray(reply?.rejected)?reply.rejected:[]).filter(item=>item&&ids.has(item.id));const refused=[],waiting=[];for(const item of named){const tries=(transientRejections.get(item.id)||0)+1;if(isTransient(item)&&tries<TRANSIENT_REJECTION_LIMIT){transientRejections.set(item.id,tries);waiting.push(item)}else{transientRejections.delete(item.id);refused.push(item)}}for(const item of refused)reject(item.id,String(item.error||'Rejected by the shared database'));const done=new Set([...saved,...refused.map(item=>item.id)]);if(!done.size&&!waiting.length)throw Error('The shared database did not confirm the upload');return {saved,refused,waiting,done}};
 const batchLabel=(kind,refused,waiting=[])=>refused.length?label(refused.length+' '+kind+(refused.length===1?' was':' were')+' rejected by the shared database: '+String(refused[0].error||''),true):waiting.length?label(waiting.length+' '+kind+(waiting.length===1?' is':' are')+' waiting for the shared roster to update. Saved on this device.',true):label(kind.charAt(0).toUpperCase()+kind.slice(1)+' saved to the shared team database');
 async function flushDrillResults(){
  if(busy||!pendingDrillResults.length)return;
  busy=true;clearTimeout(resultRetryTimer);let retry=false;
  try{while(pendingDrillResults.length){
   const batch=pendingDrillResults.slice(0,MAX_BATCH),ids=new Set(batch.map(r=>r.id));
   const results=batch.map(r=>({id:r.id,batch_id:r.batchId,player_id:r.playerId,result:r.result,practice_date:r.date,recorded_at:r.recordedAt}));
   const {saved,refused,waiting,done}=settleBatch(await request('drill_results','POST',{results}),ids);
   for(const id of saved)cloudDrillResults.add(id);rememberCloudResults();
   for(const id of saved)clearRejection(id);
   pendingDrillResults=pendingDrillResults.filter(r=>!done.has(r.id));rememberDrillResults();resultRetryDelay=RETRY_BASE_MS;
   batchLabel('drill results',refused,waiting);
   if(waiting.length)break;
  }}catch(e){retry=true;label('Drill result saved on this device. Cloud retry pending: '+e.message,true)}
  finally{busy=false;if(retry&&pendingDrillResults.length){resultRetryTimer=setTimeout(flushDrillResults,resultRetryDelay);resultRetryDelay=Math.min(RETRY_MAX_MS,resultRetryDelay*2)}if(pending.length)setTimeout(flush,0)}
 }
 const shotPayload=(s,drill)=>{const customLabel=/^custom drill$/i.test(String(s.type||''))&&s.drill&&s.drill!=='Athlete Quick Entry'?String(s.drill):'';return {id:s.id,player_id:s.playerId,drill_id:drill,made:Number(s.makes)===1,practice_date:s.date,recorded_at:s.recordedAt,owner_token:ownerToken(s.id),...(customLabel?{label:customLabel}:{})}};
 // Shots that cannot sync yet (unknown roster or drill) are skipped, never allowed to block the shots behind them.
 function readyShots(){
   const ready=[],keep=[];let blocked='';
   for(const id of pending){const s=state.shooting.find(x=>x.id===id);
     if(!s){if(!queuedHere.has(id))keep.push(id);continue}
     keep.push(id);
     if(!roster.has(s.playerId)){blocked='This athlete is not yet in the shared roster. Coach must add them to Supabase.';continue}
     const drill=drills.get(String(s.type||'').toLowerCase());
     if(!drill){blocked=String(s.type||'This drill')+' needs database setup before it can sync. The shot is saved on this device.';continue}
     ready.push(shotPayload(s,drill));
   }
   if(keep.length!==pending.length){pending=keep;remember()}
   return {ready,blocked};
 }
 // Every shot waiting on this device travels in one request, so a full gym tapping at once stays far below the shared write budget.
 async function flush(){
   if(busy||!pending.length||!drills.size||!roster.size)return;
   busy=true;clearTimeout(shotRetryTimer);let retry=false;
   try{
    const {ready,blocked}=readyShots();
    for(let start=0;start<ready.length;start+=MAX_BATCH){
      const batch=ready.slice(start,start+MAX_BATCH),ids=new Set(batch.map(s=>s.id));
      for(const id of ids)inFlight.add(id);
      let settled;
      try{settled=settleBatch(await request('shots','POST',{shots:batch}),ids)}finally{for(const id of ids)inFlight.delete(id)}
      const {saved,refused,waiting,done}=settled;
      for(const s of batch)if(saved.has(s.id))cloudShots.set(s.id,{made:s.made});
      pending=pending.filter(id=>!done.has(id));remember();shotRetryDelay=RETRY_BASE_MS;
      for(const id of saved)if(undoAfterUpload.has(id)){undoAfterUpload.delete(id);removeShot(id)}
      batchLabel(batch.length===1?'shot':'shots',refused,waiting);
      if(waiting.length)break;
    }
    if(blocked)label(blocked,true);
    if(readyShots().ready.length)retry=true;
   }catch(e){retry=true;label('Shot saved on this device. Cloud retry pending: '+e.message,true)}
   finally{busy=false;if(retry&&pending.length){shotRetryTimer=setTimeout(flush,shotRetryDelay);shotRetryDelay=Math.min(RETRY_MAX_MS,shotRetryDelay*2)}if(pendingDrillResults.length)setTimeout(flushDrillResults,0)}
 }
 const validSituationShot=shot=>uuid.test(shot.id)&&uuid.test(shot.playerId)&&/^\d{4}-\d{2}-\d{2}$/.test(shot.date||'')&&(/^(TWO|THREE|FT)_[MX]$/.test(shot.type||'')||['REB','DRB','ORB','TO','DRAW_FOUL'].includes(shot.type))&&Number.isInteger(shot.x)&&shot.x>=12&&shot.x<=488&&Number.isInteger(shot.y)&&shot.y>=12&&shot.y<=458&&Number.isFinite(Date.parse(shot.recordedAt));
 const legacySituationShot=(event,session)=>({id:event.id,playerId:event.playerId,date:session.date,type:event.type,x:event.x,y:event.y,recordedAt:event.recordedAt||session.createdAt||(session.date?session.date+'T12:00:00Z':''),undone:false});
 async function syncGameSituationShots(){
  if(situationSyncing)return;
  situationSyncing=true;let failed=false,waitingForRoster=false,permanentRejection=false;
  try{
   for(const shot of state.gameSituationShots.slice()){
    if(!validSituationShot(shot))continue;
    if(!cloudSituationShots.has(shot.id)){
     if(shot.undone)continue;
     const payload={id:shot.id,player_id:shot.playerId,practice_date:shot.date,shot_type:shot.type,court_x:shot.x,court_y:shot.y,recorded_at:shot.recordedAt,owner_token:ownerToken(shot.id)};
     try{await request('game_situation_shot','POST',payload)}
     catch(e){
      if(!isClientError(e))throw e;
      // Older deployed functions know REB but not DRB. Keep the local DRB event,
      // and store its identical event ID as legacy REB until the function is updated.
      if(shot.type==='DRB'){
       try{await request('game_situation_shot','POST',{...payload,shot_type:'REB'});cloudSituationShots.set(shot.id,false);clearRejection(shot.id);continue}
       catch(fallbackError){if(!isClientError(fallbackError))throw fallbackError;e=fallbackError}
      }
      // Keep new Draw Foul events queued if the database migration or function
      // has not reached the server yet. Never turn them into another stat.
      if(shot.type==='DRAW_FOUL')throw e;
      if(/unknown player/i.test(e.message)){
       waitingForRoster=true;cloudSituationShots.set(shot.id,true);label('Game Situation shot is waiting for the player to return to the shared roster. Saved on this device.',true);continue;
      }
      permanentRejection=true;
      reject(shot.id,e.message);cloudSituationShots.set(shot.id,true);label('A game situation shot was rejected by the shared database: '+e.message,true);continue;
     }
     cloudSituationShots.set(shot.id,false);clearRejection(shot.id);
    }
    if(shot.undone&&!cloudSituationShots.get(shot.id)){
     const code=credential();
     if(!code&&!ownerTokens[shot.id]){label('This shot was recorded on another device. A coach can undo it from Coach Review.',true);cloudSituationShots.set(shot.id,true);continue}
     try{await request('game_situation_shot','PATCH',{id:shot.id,undone:true,...(code?{}:{owner_token:ownerTokens[shot.id]})},code)}
     catch(e){if(!isClientError(e))throw e;label('Undo could not be shared: '+e.message,true)}
     cloudSituationShots.set(shot.id,true);
    }
   }
   if(!waitingForRoster&&!permanentRejection)label('Game situation shots saved to Supabase');
  }catch(e){failed=true;label('Game situation shots saved on this device. Cloud retry pending: '+e.message,true)}
  finally{situationSyncing=false;setTimeout(noticeChanges,failed?RETRY_MAX_MS:0)}
 }
 // Keep device-local lineup selection, union shared events by ID, and apply
 // deletion tombstones so a stale snapshot cannot resurrect an undone event.
 const mergeById=(local,shared,pick=(a,b)=>b)=>{const merged=new Map();for(const item of local)if(item?.id)merged.set(item.id,merged.has(item.id)?pick(merged.get(item.id),item):item);for(const item of shared)if(item?.id)merged.set(item.id,merged.has(item.id)?pick(merged.get(item.id),item):item);return [...merged.values()]};
 const list=value=>Array.isArray(value)?value:[];
 const hasOwn=(item,key)=>Object.prototype.hasOwnProperty.call(item||{},key);
 // A coach edit raises an entry's rev, so the edited copy wins over an older copy still held by another device.
 const revOf=event=>Number(event?.rev)||0;
 const eventPoints=event=>({TWO_M:2,THREE_M:3,FT_M:1})[event?.type]||0;
 const pickEvent=(local,remote)=>revOf(local)>revOf(remote)?local:remote;
 // Coach corrections and the final flag belong to the server once it has them; the live page never overrides them.
 const SERVER_OWNED=['playerStats','opponentPlayerStats','statsImport','starters','final'];
 const pickGame=(local,remote)=>{
  const lu=Date.parse(local.updatedAt||'')||0,ru=Date.parse(remote.updatedAt||'')||0,le=list(local.events).length,re=list(remote.events).length,preferLocal=lu>ru||lu===ru&&le>re,preferred=preferLocal?local:remote,secondary=preferLocal?remote:local;
  // Opponent rosters from every device are unioned; a removal travels as a tombstone so a stale device cannot bring the player back.
  // Removing a player hides the player's entries, including ones another device recorded before it heard of the removal.
  // Those entries are hidden here but never tombstoned: the server tombstones them from its own winning copy, so an entry a coach moved to another player stays.
  const deletedOpponentPlayerIds=[...new Set([...list(local.deletedOpponentPlayerIds),...list(remote.deletedOpponentPlayerIds)].filter(id=>typeof id==='string'))],goneOpponents=new Set(deletedOpponentPlayerIds);
  const allEvents=mergeById(list(local.events),list(remote.events),pickEvent),orphans=allEvents.filter(event=>event?.team==='opponent'&&goneOpponents.has(event.playerId)).map(event=>event.id);
  const deletedEventIds=[...new Set([...list(local.deletedEventIds),...list(remote.deletedEventIds)])],deleted=new Set([...deletedEventIds,...orphans]);
  const events=allEvents.filter(event=>!deleted.has(event.id)).sort((a,b)=>String(a.recordedAt||'').localeCompare(String(b.recordedAt||''))||String(a.id).localeCompare(String(b.id)));
  const opponentPlayers=mergeById(list(local.opponentPlayers),list(remote.opponentPlayers)).filter(player=>!goneOpponents.has(player.id));
  const shared={updatedAt:remote.updatedAt||preferred.updatedAt,...(remote.teamScore!==undefined?{teamScore:remote.teamScore}:{}),...(remote.opponentScore!==undefined?{opponentScore:remote.opponentScore}:{}),...(remote.oppScore!==undefined?{oppScore:remote.oppScore}:{})};
  if(page==='live-game.html')for(const key of SERVER_OWNED)if(hasOwn(remote,key))shared[key]=remote[key];
  // The server score does not yet count entries and undos still on their way from this device, so the scoreboard adds them back.
  const remoteIds=new Set(list(remote.events).map(event=>event?.id)),remoteGone=new Set(list(remote.deletedEventIds)),scoreDelta={pt:0,opponent:0};
  for(const event of list(local.events))if(event?.id&&!remoteIds.has(event.id)&&!remoteGone.has(event.id)&&!deleted.has(event.id))scoreDelta[event.team==='opponent'?'opponent':'pt']+=eventPoints(event);
  for(const event of list(remote.events))if(event?.id&&deleted.has(event.id)&&!remoteGone.has(event.id))scoreDelta[event.team==='opponent'?'opponent':'pt']-=eventPoints(event);
  if(scoreDelta.pt&&Number.isFinite(Number(shared.teamScore)))shared.teamScore=Math.max(0,Number(shared.teamScore)+scoreDelta.pt);
  if(scoreDelta.opponent&&Number.isFinite(Number(shared.opponentScore??shared.oppScore))){shared.opponentScore=Math.max(0,Number(shared.opponentScore??shared.oppScore)+scoreDelta.opponent);if(hasOwn(shared,'oppScore'))shared.oppScore=shared.opponentScore}
  const lineups=local.liveLineups??preferred.liveLineups,liveLineups=lineups&&typeof lineups==='object'&&goneOpponents.size?{...lineups,opponent:list(lineups.opponent).map(id=>goneOpponents.has(id)?'':id)}:lineups;
  const active=hasOwn(local,'liveActive')?local.liveActive:preferred.liveActive,liveActive=active?.team==='opponent'&&goneOpponents.has(active.playerId)?null:active;
  return {...secondary,...preferred,...shared,liveLineups,liveActive,liveCourtPoint:local.liveCourtPoint??preferred.liveCourtPoint,events,deletedEventIds,...(opponentPlayers.length||hasOwn(local,'opponentPlayers')||hasOwn(remote,'opponentPlayers')?{opponentPlayers}:{}),...(deletedOpponentPlayerIds.length?{deletedOpponentPlayerIds}:{})};
 };
 // Two devices that started the same scheduled game offline hold different game ids. The shared id wins and the local copy is folded into it.
 function mergeGames(local,remote,remoteSchedule=[]){
  const sharedBySchedule=new Map(remote.filter(game=>game?.scheduleId&&game.id).map(game=>[game.scheduleId,game]));
  const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const rekeyed=local.map(game=>{
   const scheduled=game?.scheduleId&&!uuid.test(String(game.scheduleId))?remoteSchedule.find(row=>uuid.test(String(row?.id||''))&&row.date===game.date&&normalize(row.opponent)===normalize(game.opponent)):null;
   const scheduleId=scheduled?.id||game?.scheduleId,shared=scheduleId&&sharedBySchedule.get(scheduleId);
   if(scheduled)window.ptLiveGameScheduleRekey?.(game.scheduleId,scheduled.id);
   if(shared?.id&&shared.id!==game.id)rekeyLiveGame(game.id,shared.id);
   return scheduled||shared?.id&&shared.id!==game.id?{...game,scheduleId,id:shared?.id||game.id}:game;
  });
  return mergeById(rekeyed,remote,pickGame);
 }
 window.ptCloudMergeGames=(local,shared)=>mergeById(local,shared,pickGame);
 // Live Game sends wait in a per-game queue. The ids of games with unsent changes are kept on the device, so a reload or a closed tab still sends them.
 const livePendingKey='pt-live-pending-sync-v1',LIVE_REFUSAL_PAUSE_MS=300000;
 const liveQueue=new Map(),liveRejected=new Map();
 let livePending=new Set(readJson(livePendingKey,[]).filter(id=>typeof id==='string'));
 function rememberLivePending(){writeJson(livePendingKey,[...livePending])}
 function rekeyLiveGame(oldId,newId){
  if(!oldId||!newId||oldId===newId)return;
  window.PTLiveGameEntries?.rekey(localStorage,oldId,newId);
  if(livePending.delete(oldId)){livePending.add(newId);rememberLivePending()}
  const queued=liveQueue.get(oldId);if(queued){liveQueue.delete(oldId);if(!liveQueue.has(newId))liveQueue.set(newId,{...queued,id:newId})}
 }
 // True when this device holds entries, undos, or opponent roster changes that the server copy lacks.
 function liveGameNeedsSync(local,shared){
  if(!uuid.test(String(local?.id||''))||!uuid.test(String(local?.scheduleId||'')))return false;
  if(!shared)return !!local.updatedAt||list(local.events).length>0;
  const events=new Set(list(shared.events).map(event=>event?.id)),gone=new Set(list(shared.deletedEventIds)),players=new Set(list(shared.opponentPlayers).map(player=>player?.id)),gonePlayers=new Set(list(shared.deletedOpponentPlayerIds));
  // The server drops an undo of an entry it never held and a removal of an opponent it never saw, so those count as sent; otherwise every refresh would send the game again.
  const namedOpponents=new Set(list(shared.events).filter(event=>event?.team==='opponent').map(event=>event.playerId));
  return list(local.events).some(event=>event?.id&&!events.has(event.id)&&!gone.has(event.id))||list(local.deletedEventIds).some(id=>events.has(id)&&!gone.has(id))||list(local.opponentPlayers).some(player=>player?.id&&!players.has(player.id)&&!gonePlayers.has(player.id))||list(local.deletedOpponentPlayerIds).some(id=>!gonePlayers.has(id)&&(players.has(id)||namedOpponents.has(id)));
 }
 // Server time from live sync replies, so entries from a device with a wrong clock still sort after a coach correction made before them.
 function noteServerClock(stamp,sentAt,receivedAt){const server=Date.parse(stamp||'');if(!Number.isFinite(server)||receivedAt-sentAt>10000)return;const offset=server-(sentAt+receivedAt)/2;if(Math.abs(offset)<864e5)clockSamples=[...clockSamples.slice(-4),offset]}
 window.ptCloudServerNow=()=>{const offset=clockSamples.length?Math.max(...clockSamples):0;return Date.now()+(Math.abs(offset)>2000?Math.round(offset):0)};
 // The schedule signature ignores key order and the device-only lineup fields, so a coach page pushes only real changes.
 const DEVICE_LOCAL_KEYS=new Set(['liveLineups','liveActive','liveCourtPoint']);
 function canonical(value){return Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>[key,canonical(value[key])])):value}
 function scheduleSignature(schedule,games){return JSON.stringify(canonical({schedule:list(schedule),games:list(games).map(game=>Object.fromEntries(Object.entries(game||{}).filter(([key])=>!DEVICE_LOCAL_KEYS.has(key))))}))}
 async function load(){
  lastLoadAt=Date.now();
  const selectedId=playerPage?(document.getElementById('profilePlayer')?.value||state.players[0]?.id||''):'';
  const currentScope=playerPage&&!uuid.test(selectedId)?'entry':scope();
  try{const data=await request('snapshot','GET',null,'','&scope='+currentScope+(currentScope==='player'?'&player_id='+encodeURIComponent(selectedId):''));let addedPlayers=0,addedShots=0,addedResults=0,changedShots=0;
   roster=new Map(data.players.map(p=>[p.id,p]));drills=new Map(data.drills.map(d=>[d.name.toLowerCase(),d.id]));
   // Recover drill results parked after an "Unknown player" rejection once
   // their same player ID returns in the active Supabase roster.
   const activePlayerIds=new Set(roster.keys()),recoveredResults=new Set((state.drillResults||[]).filter(result=>activePlayerIds.has(result.playerId)&&rejected.some(item=>item.id===result.id&&/unknown player/i.test(item.reason||''))).map(result=>result.id));
   if(recoveredResults.size){
    rejected=rejected.filter(item=>!recoveredResults.has(item.id));rememberRejected();
    const queuedIds=new Set(pendingDrillResults.map(result=>result.id));
    for(const result of state.drillResults||[])if(recoveredResults.has(result.id)&&!queuedIds.has(result.id))pendingDrillResults.push(result);
    for(const id of recoveredResults)transientRejections.delete(id);
    rememberDrillResults();
   }
   if(playerPage&&currentScope==='player'&&Array.isArray(data.playerGames)&&document.getElementById('profilePlayer')?.value===selectedId){
    window.ptPlayerGameSnapshot={playerId:selectedId,games:data.playerGames};
    renderProfile();
   }
   if((currentScope==='full'||currentScope==='coach'||currentScope==='schedule'||currentScope==='schedule-only')&&Array.isArray(data.scheduleRecords)){
    const remote=data.scheduleRecords.flatMap(record=>record.payload&&typeof record.payload==='object'?[record.payload]:[]);
    const remoteSchedule=remote.flatMap(record=>Array.isArray(record.schedule)?record.schedule:[]);
    const remoteGames=remote.flatMap(record=>Array.isArray(record.games)?record.games:[]);
    const mergedSchedule=mergeById(state.schedule,remoteSchedule),mergedGames=mergeGames(state.games,remoteGames,remoteSchedule);
    if(JSON.stringify(state.schedule)!==JSON.stringify(mergedSchedule)||JSON.stringify(state.games)!==JSON.stringify(mergedGames)){state.schedule=mergedSchedule;state.games=mergedGames;save();}
    // The server copy goes through the same merge, so fields the merge adds on its own never count as a coach change.
    cloudScheduleSignature=remote.length?scheduleSignature(remoteSchedule,remoteGames.map(game=>game&&typeof game==='object'?pickGame(game,game):game)):'';
    scheduleLoaded=true;
    // Anything this device holds that the server lacks is sent again, whatever either clock says.
    if(page==='live-game.html')for(const game of state.games){if(!game?.scheduleId)continue;const shared=remoteGames.find(item=>item.scheduleId===game.scheduleId)||null;if(liveGameNeedsSync(game,shared))window.ptCloudQueueLiveGameSave?.(game,{fromLoad:true})}
   }
   let changedSituation=false;
   if((currentScope==='full'||currentScope==='player'||currentScope==='situation')&&Array.isArray(data.gameSituationShots)){
    legacySituationMode=false;
    const before=JSON.stringify({sessions:state.gameSituations,shots:state.gameSituationShots});
    const remoteShots=data.gameSituationShots.map(row=>({id:row.id,playerId:row.player_id,date:row.practice_date,type:row.shot_type,x:row.court_x,y:row.court_y,recordedAt:row.recorded_at,undone:row.undone===true}));
    cloudSituationShots=new Map(remoteShots.map(shot=>[shot.id,shot.undone]));
    const shots=new Map((state.gameSituationShots||[]).filter(shot=>shot?.id).map(shot=>[shot.id,shot]));
    for(const shot of remoteShots){const local=shots.get(shot.id);shots.set(shot.id,{...shot,undone:shot.undone||local?.undone===true})}
    const sessions=new Map((state.gameSituations||[]).filter(game=>game?.id).map(game=>[game.id,game]));
    for(const record of data.gameSituations||[])if(record.payload?.id&&!sessions.has(record.payload.id))sessions.set(record.payload.id,record.payload);
    for(const session of sessions.values()){
     for(const event of session.events||[]){if(!validSituationShot(legacySituationShot(event,session))||shots.has(event.id))continue;shots.set(event.id,legacySituationShot(event,session))}
     const beforeUndo=(session.events||[]).length;
     session.events=(session.events||[]).filter(event=>!shots.get(event.id)?.undone);
     if(session.events.length!==beforeUndo){
      const points=event=>event.type==='TWO_M'?2:event.type==='THREE_M'?3:event.type==='FT_M'?1:0;
      const lastReset=session.events.findLastIndex(event=>event.type==='RESET_SCORE');
      const scoringEvents=session.events.slice(lastReset+1);
      session.teamScore=scoringEvents.filter(event=>event.team!=='opponent').reduce((total,event)=>total+points(event),0);
      session.opponentScore=scoringEvents.filter(event=>event.team==='opponent').reduce((total,event)=>total+points(event),0);
      session.oppScore=session.opponentScore;
     }
    }
    state.gameSituations=[...sessions.values()].sort((a,b)=>String(b.createdAt||b.date).localeCompare(String(a.createdAt||a.date)));
    state.gameSituationShots=[...shots.values()];
    changedSituation=before!==JSON.stringify({sessions:state.gameSituations,shots:state.gameSituationShots});
    situationLoaded=true;
   }else if(Array.isArray(data.gameSituations)&&!data.scope){
    legacySituationMode=true;
    situationLoaded=false;
    const remote=data.gameSituations.map(record=>record.payload).filter(Boolean),sessions=new Map((state.gameSituations||[]).filter(game=>game?.id).map(game=>[game.id,game]));
    for(const game of remote)if(game.id&&!sessions.has(game.id))sessions.set(game.id,game);
    state.gameSituations=[...sessions.values()].sort((a,b)=>String(b.createdAt||b.date).localeCompare(String(a.createdAt||a.date)));
    cloudSituationSignature=JSON.stringify(remote.sort((a,b)=>String(b.createdAt||b.date).localeCompare(String(a.createdAt||a.date))));
   }
   state.drillResults=Array.isArray(state.drillResults)?state.drillResults:[];
   const existingResults=new Set((state.drillResults||[]).map(x=>x.id));
   if((data.drillResults||[]).length)setTimeout(rememberCloudResults,0);
   for(const result of data.drillResults||[]){cloudDrillResults.add(result.id);if(!existingResults.has(result.id)){state.drillResults.push({id:result.id,batchId:result.batch_id,playerId:result.player_id,date:result.practice_date,result:result.result,recordedAt:result.recorded_at||result.created_at});existingResults.add(result.id);addedResults++}}
   const byId=new Map(data.drills.map(d=>[d.id,d.name]));
   // The shared roster is authoritative for players it already knows: pull field edits, and drop players a coach deactivated elsewhere.
   const remoteIds=new Set(data.players.map(p=>p.id));let changedPlayers=0;
   if(currentScope!=='schedule-only'){
    const removed=state.players.filter(p=>cloudPlayerIds.has(p.id)&&!remoteIds.has(p.id));
    if(removed.length&&removed.length<=MASS_DELETE_LIMIT){state.players=state.players.filter(p=>!removed.some(r=>r.id===p.id));for(const p of removed){cloudPlayerIds.delete(p.id);knownPlayers.delete(p.id)}changedPlayers+=removed.length}
   }
   const existingP=new Map(state.players.map(p=>[p.id,p]));
   for(const p of data.players){
    const fields={name:p.full_name,number:p.jersey_number??'',grade:p.grade||'',position:p.position||''};
    const local=existingP.get(p.id);
    if(!local){state.players.push({id:p.id,...fields});existingP.set(p.id,fields);knownPlayers.add(p.id);addedPlayers++}
    else if(Object.keys(fields).some(k=>String(local[k]??'')!==String(fields[k]??''))&&!local.dirty){Object.assign(local,fields);changedPlayers++}
    cloudPlayerIds.add(p.id);
   }
   writeJson(cloudPlayersKey,[...cloudPlayerIds]);
   // Database is authoritative for previously shared shooting statistics.
   // One-time cleanup of stale on-device shooting totals after the coach's season reset. Shots still waiting to upload are kept.
   const seasonResetKey='pt_hub_season_reset_2026_10_30_v1';
   let removedShots=0;
   if((currentScope==='full'||currentScope==='coach')&&data.shots.length===0 && !localStorage.getItem(seasonResetKey)){
     const keep=new Set(pending);
     const kept=state.shooting.filter(s=>keep.has(s.id));
     removedShots=state.shooting.length-kept.length;
     state.shooting=kept;
     shotIds.clear();for(const s of kept)shotIds.add(s.id);
     cloudShots.clear();
     localStorage.setItem(seasonResetKey,'done');
   }
   // Keep cloud-imported shots consistent with later coach deletions.
   const serverIds=new Set(data.shots.map(x=>x.id));
   const before=state.shooting.length;
   if(currentScope==='full'||currentScope==='coach')state.shooting=state.shooting.filter(x=>x.source!=='supabase'||serverIds.has(x.id));
   if(currentScope==='player')state.shooting=state.shooting.filter(x=>x.source!=='supabase'||x.playerId!==selectedId||serverIds.has(x.id));
   removedShots+=before-state.shooting.length;
   if(removedShots){shotIds.clear();for(const x of state.shooting)shotIds.add(x.id);}
   const existingS=new Map(state.shooting.map(s=>[s.id,s]));
   for(const x of data.shots){
    cloudShots.set(x.id,{made:x.made});
    const name=byId.get(x.drill_id)||'Custom Drill',labelText=x.notes&&x.notes!==DEFAULT_NOTE?x.notes:name;
    const local=existingS.get(x.id);
    if(!local){const record={id:x.id,playerId:x.player_id,type:name,drill:labelText,date:x.practice_date,makes:x.made?1:0,attempts:1,recordedAt:x.created_at,source:'supabase'};state.shooting.push(record);existingS.set(x.id,record);shotIds.add(x.id);addedShots++;continue}
    // Pull corrections made on other devices unless this device holds an unsent edit.
    if(!local.dirty&&Number(local.attempts)===1&&Number(local.makes)!==(x.made?1:0)){local.makes=x.made?1:0;changedShots++}
   }
   if(addedPlayers||changedPlayers||addedShots||changedShots||addedResults||removedShots||changedSituation)save();
   if(playerPage&&currentScope==='entry'&&addedPlayers)setTimeout(load,0);
   if(!lastError&&(!status.hidden||currentScope==='full'))label('Shared database connected · '+data.players.length+' athletes · '+data.shots.length+' shots'+(addedPlayers||addedShots||changedShots?' · refreshed':''));
   noticeChanges();
   return true;
  }catch{label('Shared data unavailable. Saving on this device and retrying.',true);return false}
 }
 window.ptCloudRefreshLiveGame=async scheduleId=>{
  const loaded=await load();
  const current=state.games.find(game=>game.scheduleId===scheduleId);
  if(!current)return {synced:loaded,game:null};
  window.ptCloudQueueLiveGameSave?.(current);
  if(!await flushLiveGames())return {synced:false,game:state.games.find(game=>game.scheduleId===scheduleId)||current};
  await load();
  return {synced:true,game:state.games.find(game=>game.scheduleId===scheduleId)||current};
 };
 // Sends every queued Live Game now instead of waiting for the timer. False when a send failed.
 async function flushLiveGames(){
  for(let round=0;round<20;round++){
   while(liveGameSyncBusy)await new Promise(resolve=>setTimeout(resolve,30));
   if(!liveQueue.size)return true;
   clearTimeout(liveGameSyncTimer);liveGameSyncTimer=null;
   if(!await syncLiveGame())return false;
  }
  return !liveQueue.size;
 }
 // A coach edit of one Live Game entry. The server checks the coach code and the entry's rev, then returns the whole game.
 // The game id is looked up again after the flush, because a flush or a refresh can move this device's game to the shared id.
 window.ptCloudEditLiveGameEvent=async({scheduleId,gameId,eventId,expectedRev,patch,remove,coachCode}={})=>{
  const currentId=()=>state.games.find(game=>game?.scheduleId===scheduleId)?.id||gameId;
  const sendQueued=async()=>{if(!liveQueue.has(gameId)&&![...liveQueue.values()].some(game=>game?.scheduleId===scheduleId))return;if(!await flushLiveGames()){const error=Error('Entries from this device have not reached the shared game yet. Reconnect, then try the edit again.');error.local=true;throw error}};
  const send=id=>request('live_game_event_edit','POST',{scheduleId,gameId:id,eventId,expectedRev:Number.isInteger(expectedRev)&&expectedRev>=0?expectedRev:0,...(remove?{delete:true}:{patch})},coachCode||credential()||'');
  await sendQueued();
  let sentId=currentId(),result;
  try{result=await send(sentId)}
  catch(error){
   // A 404 can mean this device still holds the game under the id it made offline. One refresh picks up the shared id, then the edit is tried once more.
   if(error?.status!==404||!await load())throw error;
   const freshId=currentId();if(freshId===sentId)throw error;
   await sendQueued();sentId=currentId();result=await send(sentId);
  }
  if(!result?.game)return null;
  const game=adoptLiveGame(result.game,sentId);persist();window.renderLiveGame?.();
  return game;
 };
 async function syncSchedule(signature){
  if(scheduleSyncing){queuedScheduleSignature=signature;return}
  scheduleSyncing=true;
  try{await request('schedule_sync','POST',{schedule:state.schedule,games:state.games},await token());cloudScheduleSignature=signature;label('Schedule saved to Supabase')}catch(e){label('Schedule cloud save failed: '+e.message,true)}
  finally{scheduleSyncing=false;const next=queuedScheduleSignature;queuedScheduleSignature='';if(next&&next!==cloudScheduleSignature)syncSchedule(next)}
 }
 // Folds the server's copy of a game into this device's copies (any id, same scheduled game) and keeps the server's id.
 function adoptLiveGame(remote,sentId){
  const same=item=>item&&(item.id===remote.id||sentId&&item.id===sentId||remote.scheduleId&&item.scheduleId===remote.scheduleId);
  const locals=state.games.filter(same),at=state.games.findIndex(same);
  const merged={...locals.reduce((acc,local)=>pickGame(local,acc),remote),id:remote.id};
  for(const local of locals)if(local.id!==remote.id)rekeyLiveGame(local.id,remote.id);
  const rest=state.games.filter(item=>!same(item));
  state.games=at<0?[...rest,merged]:[...rest.slice(0,at),merged,...rest.slice(at)];
  return merged;
 }
 async function syncLiveGame(){
  liveGameSyncTimer=null;
  if(liveGameSyncBusy||page!=='live-game.html'||!liveQueue.size)return false;
  liveGameSyncBusy=true;
  const [gameId,game]=liveQueue.entries().next().value;liveQueue.delete(gameId);
  let retryMs=0;
  try{
   const sentAt=Date.now(),result=await request('live_game_sync','POST',{game});liveGameRetryDelay=RETRY_BASE_MS;
   noteServerClock(result.game?.updatedAt,sentAt,Date.now());
   const savedId=result.game?.id||gameId;
   if(result.game){adoptLiveGame(result.game,gameId);persist();window.renderLiveGame?.()}
   if(!liveQueue.has(gameId)&&!liveQueue.has(savedId)){livePending.delete(gameId);livePending.delete(savedId);rememberLivePending()}
   liveError='';label('Live Game saved to Supabase');return true
  }
  catch(e){
   // A refusal (4xx other than 429) will not change on retry, so it is reported and not retried. Outages and timeouts are retried with backoff.
   if(isClientError(e)){
    liveRejected.set(gameId,Date.now());
    liveError=/coach access required/i.test(e.message)?'The deployed Supabase function is outdated. Deploy the current pt-hub function; Live Game saves do not need coach access.':`Supabase refused this game's latest entries: ${asSentence(e.message)} They stay on this device. Reload the page, and ask a coach if this keeps happening.`;
    label(liveError,true);window.renderLiveGame?.();return false;
   }
   if(!liveQueue.has(gameId))liveQueue.set(gameId,game);
   label('Live Game saved on this device. Supabase retry pending: '+e.message,true);
   retryMs=liveGameRetryDelay;liveGameRetryDelay=Math.min(RETRY_MAX_MS,liveGameRetryDelay*2);return false;
  }
  finally{liveGameSyncBusy=false;if(liveQueue.size&&liveGameSyncTimer===null)liveGameSyncTimer=setTimeout(syncLiveGame,retryMs)}
 }
 window.ptCloudQueueLiveGameSave=(game,{fromLoad=false}={})=>{
  if(page!=='live-game.html'||!game?.scheduleId||!game.id)return;
  // A seeded schedule id cannot be uploaded. Keep its entries local until a coach
  // saves the schedule row or a shared copy arrives in the next snapshot.
  if(!uuid.test(String(game.scheduleId))||!uuid.test(String(game.id))){
   liveQueue.delete(game.id);liveRejected.delete(game.id);
   if(livePending.delete(game.id))rememberLivePending();
   return;
  }
  // Coach-owned fields and the final flag are left out: the server keeps its own copy, and a stale final:true would close a game a coach reopened.
  let copy;try{copy=Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(game))).filter(([key])=>!SERVER_OWNED.includes(key)))}catch{return}
  if(fromLoad&&Date.now()-(liveRejected.get(game.id)??-Infinity)<LIVE_REFUSAL_PAUSE_MS)return;
  liveRejected.delete(game.id);liveQueue.set(game.id,copy);
  if(!livePending.has(game.id)){livePending.add(game.id);rememberLivePending()}
  if(!liveGameSyncBusy){clearTimeout(liveGameSyncTimer);liveGameSyncTimer=setTimeout(syncLiveGame,120)}
 };
 window.ptCloudLiveGameError=()=>liveError;
 async function syncLegacyGameSituations(situations,signature){
  try{for(const game of situations){if(!uuid.test(game.id))continue;await request('game_situation','POST',{id:game.id,practice_date:game.date,payload:game})}cloudSituationSignature=signature;label('Game situation data saved to Supabase')}catch(e){label('Game situation cloud save failed: '+e.message,true)}
 }
 // Coach Review's access-code gate is the only coach sign-in step.
 async function token(){
  const code=credential();
  if(!code)throw Error('Unlock Coach Review with the coach access code first');
  return code;
 }
 window.addEventListener('pt-coach-unlocked',async()=>{
  for(const p of state.players)if(!roster.has(p.id)&&uuid.test(p.id))await sendPlayer(p);
  await load();
 });
 async function sendPlayer(p){try{if(!uuid.test(p.id))throw Error('Player ID is not a UUID');await request('player','POST',{id:p.id,full_name:p.name,jersey_number:p.number===''?null:p.number,grade:p.grade,position:p.position},await token());roster.set(p.id,p);cloudPlayerIds.add(p.id);writeJson(cloudPlayersKey,[...cloudPlayerIds]);if(p.dirty){delete p.dirty;persist()}label('Roster saved to Supabase')}catch(e){label('Roster cloud save failed: '+e.message,true)}}
 async function coachMutation(method,shot,made){try{await request('shot',method,{id:shot.id,...(method==='PATCH'?{made}:{})},await token());if(method==='PATCH'){cloudShots.set(shot.id,{made});delete shot.dirty;persist()}else cloudShots.delete(shot.id);label('Coach correction saved to Supabase')}catch(e){label('Coach correction not synchronized: '+e.message,true)}}
 // Shots removed on this device are removed from the cloud too. Without a coach code the server only honours recent entries (athlete Undo).
 async function removeShot(id){const code=credential();if(!code&&!ownerTokens[id]){cloudShots.delete(id);label('That shot was recorded on another device, so it stays in the shared database. A coach can remove it in Coach Review.',true);return}try{await request('shot','DELETE',{id,...(code?{}:{owner_token:ownerTokens[id]})},code);cloudShots.delete(id);forgetToken(id);label('Shot removed from the shared team database')}catch(e){if(isClientError(e)){cloudShots.delete(id);label('Shot stays in the shared database: '+e.message+' Ask a coach to remove it in Coach Review.',true)}else label('Shot removal not synchronized: '+e.message,true)}}
 if(playerPage)document.getElementById('profilePlayer')?.addEventListener('change',()=>load());
 if(page==='live-game.html'){for(const id of [...livePending]){const game=state.games.find(item=>item.id===id);if(game)window.ptCloudQueueLiveGameSave(game);else livePending.delete(id)}rememberLivePending()}
 load();setInterval(()=>{if(document.visibilityState==='visible'){noticeChanges();load()}},60000);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')return;noticeChanges();if(Date.now()-lastLoadAt>=REFRESH_MIN_GAP_MS)load()});
})();
