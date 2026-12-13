const KEY='pt-basketball-app-rebuild-v1',SAFETY_KEY='pt-basketball-safety-copy-v1';
const STATE_LISTS=['players','games','shooting','court','gameSituations','gameSituationShots','schedule','corrections','hiddenBoards','drillResults'];
const RECORD_LISTS=new Set(['players','games','shooting','schedule','drillResults','gameSituations','gameSituationShots']);
const MAX_QUICK_ENTRY_SHOTS=500;
// Every list the app reads must exist and hold objects with ids, whether it came from storage, a backup file, or another tab.
function normalizeState(raw){
 const next=raw&&typeof raw==='object'&&!Array.isArray(raw)?{...raw}:{};
 for(const key of STATE_LISTS){
  const list=Array.isArray(next[key])?next[key]:[];
  if(!RECORD_LISTS.has(key)){next[key]=list.filter(x=>x!==null&&x!==undefined);continue}
  const seen=new Set();
  next[key]=list.filter(x=>{if(!x||typeof x!=='object'||!(typeof x.id==='string'||typeof x.id==='number')||seen.has(x.id))return false;seen.add(x.id);return true});
 }
 return next;
}
function readStoredState(){for(const key of [KEY,SAFETY_KEY]){try{const parsed=JSON.parse(localStorage.getItem(key));if(parsed&&Array.isArray(parsed.players)&&Array.isArray(parsed.shooting))return parsed}catch{}}return null}
let state=normalizeState(readStoredState());
// Use one canonical list in Schedule and Live Game so duplicate schedule rows
// and matching game records never appear as separate games in either tab.
// Seeded season rows use readable ids like pt-2026-12-04 that the server never
// accepts. A shared (UUID) row or game for the same date and opponent replaces
// the seeded row. Until then, Live Game can record it on this device.
window.PTScheduleGameEntries=(options={})=>{
 const liveEntry=options?.liveEntry??(typeof document!=='undefined'&&document.body?.dataset?.page==='live-game');
 const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const isShared=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id||''));
 const sameGame=(a,b)=>a.date===b.date&&normalize(a.opponent)===normalize(b.opponent);
 const sharedRows=state.schedule.filter(item=>isShared(item.id)),sharedGames=state.games.filter(game=>isShared(game.scheduleId));
 const schedule=state.schedule.filter(item=>isShared(item.id)||!sharedRows.some(row=>sameGame(row,item))&&!sharedGames.some(game=>sameGame(game,item)));
 const games=state.games.filter(game=>!liveEntry||!game.scheduleId||isShared(game.scheduleId)||!sharedRows.some(row=>sameGame(row,game))&&!sharedGames.some(shared=>sameGame(shared,game)));
 const used=new Set(),scheduleIds=new Set(schedule.map(item=>item.id));
 const entries=schedule.map(row=>{
  const game=games.find(item=>!used.has(item.id)&&(item.scheduleId===row.id||item.id===row.id))||games.find(item=>!used.has(item.id)&&sameGame(item,row)&&(!item.scheduleId||!scheduleIds.has(item.scheduleId)));
  if(game)used.add(game.id);
  return {key:'s:'+row.id,schedule:row,game};
 });
 for(const game of games)if(!used.has(game.id))entries.push({key:'g:'+game.id,game,schedule:null});
 const rank=entry=>(entry.game?2:0)+(isShared(entry.schedule?.id||entry.game?.scheduleId)?1:0);
 const distinct=new Map();
 for(const entry of entries){
  const item=entry.schedule||entry.game,key=[item.date||'',normalize(item.opponent),item.time||'',item.location||''].join('|'),prior=distinct.get(key);
  if(!prior||rank(entry)>rank(prior))distinct.set(key,entry);
 }
 return [...distinct.values()].sort((a,b)=>String((a.schedule||a.game).date||'').localeCompare(String((b.schedule||b.game).date||''))||String((a.schedule||a.game).time||'').localeCompare(String((b.schedule||b.game).time||'')));
};
const $=id=>document.getElementById(id),uid=()=>{if(typeof crypto!=='undefined'&&crypto.randomUUID)return crypto.randomUUID();const b=new Uint8Array(16);if(typeof crypto!=='undefined'&&crypto.getRandomValues)crypto.getRandomValues(b);else for(let i=0;i<16;i++)b[i]=Math.random()*256|0;b[6]=b[6]&15|64;b[8]=b[8]&63|128;const h=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)},esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),pct=(m,a)=>a?(100*m/a).toFixed(1)+'%':'—',today=()=>new Date().toLocaleDateString('en-CA');
let editPlayer=null;
let toastTimer=null;function toast(v){$('notice').textContent=v;$('notice').style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('notice').style.display='none',1900)}
function quotaExceeded(error){return error?.name==='QuotaExceededError'||error?.name==='NS_ERROR_DOM_QUOTA_REACHED'||error?.code===22||error?.code===1014}
function writeStoredState(json){
 try{localStorage.setItem(KEY,json)}catch(error){
  if(!quotaExceeded(error))throw error;
  try{localStorage.removeItem(SAFETY_KEY)}catch{}
  localStorage.setItem(KEY,json);
 }
 // The safety copy is optional: the primary state plus Supabase sync are more useful
 // than failing a save because the browser cannot fit two full copies.
 try{localStorage.setItem(SAFETY_KEY,json)}catch{try{localStorage.removeItem(SAFETY_KEY)}catch{}}
}
function persist(){writeStoredState(JSON.stringify(state))}
window.ptPersistState=persist;
function storageMessage(){const cloud=typeof window.ptCloudStatus==='function'?window.ptCloudStatus():null;if(!cloud)return ['Saved on this device · Not synchronized',false];if(cloud.error)return [cloud.error,true];if(cloud.pending)return ['Saved on this device · '+cloud.pending+' waiting to sync',false];return ['Saved on this device · Shared team data up to date',false]}
function save(){try{persist();const [text,warn]=storageMessage();setStorageStatus(text,warn)}catch(err){setStorageStatus('Save failed: export backup before closing',true);alert('This browser could not save your statistics. Export a JSON backup before leaving the page.')}render();if(typeof window.ptCloudQueueSave==='function')window.ptCloudQueueSave()}
function setStorageStatus(text,isError){const el=$('storageStatus');if(el){el.textContent=text;el.classList.toggle('warn',!!isError)}}
function playerName(id){return state.players.find(p=>p.id===id)?.name||'Removed player'}
function opts(){return '<option value="">Select player</option>'+state.players.map(p=>`<option value="${esc(p.id)}">#${esc(p.number)} ${esc(p.name)}</option>`).join('')}
function refreshOptions(id){const el=$(id),old=el?.value;if(!el)return;el.innerHTML=opts();if(state.players.some(p=>p.id===old))el.value=old}
function table(headers,rows){return `<div class="scroll"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`}
function dateInRange(date,prefix){
 const start=$(prefix+'StartDate')?.value||'',end=$(prefix+'EndDate')?.value||'';
 if((start||end)&&(!date||typeof date!=='string'))return false;
 return !(start&&end&&start>end)&&(!start||date>=start)&&(!end||date<=end);
}
function dateRangeValid(prefix){
 const start=$(prefix+'StartDate'),end=$(prefix+'EndDate');if(!start||!end)return true;
 const invalid=!!(start.value&&end.value&&start.value>end.value),message=invalid?'Start Date must be on or before End Date.':'';
 start.max=end.value;end.min=start.value;end.setCustomValidity(message);start.setAttribute('aria-invalid',String(invalid));end.setAttribute('aria-invalid',String(invalid));
 const error=$(prefix+'RangeError');if(error){error.textContent=message;error.hidden=!invalid}
 return !invalid;
}
function dateRangeLabel(prefix){
 const start=$(prefix+'StartDate')?.value||'',end=$(prefix+'EndDate')?.value||'';
 if(start&&end)return start>end?'Invalid date range':start+' to '+end;
 return start?'From '+start:end?'Through '+end:'All dates';
}
function isNewLiveEvent(game,event){
 if(event.source!=='live-game')return false;
 const imported=Date.parse(game.statsImport?.importedAt||'1970-01-01T00:00:00Z');
 return Number.isFinite(Date.parse(event.recordedAt))&&Date.parse(event.recordedAt)>imported;
}
function render(){
 if($('profiles')){refreshOptions('profilePlayer');if($('profilePlayer')&&!$('profilePlayer').value&&state.players.length)$('profilePlayer').value=state.players[0].id;renderProfile()}
 if(window.renderDrillResults)window.renderDrillResults();
 renderRoster();renderSchedule();renderLeaderboards();renderCoachReview();renderBoardManager();if(window.renderOtherLeaderboards)window.renderOtherLeaderboards();if(window.renderSchedulePage)window.renderSchedulePage();if(window.renderLiveGame)window.renderLiveGame();
 if($('athlete')){const current=athleteId;const options=$('athletePlayer');if(options.options.length!==state.players.length+1)athleteRefreshRoster();else{options.value=current;updateAthleteDisplay()}}
}
function renderRoster(){if(!$('roster'))return;$('rosterRows').innerHTML=state.players.map(p=>`<tr><td>${esc(p.number)}</td><td>${esc(p.name)}</td><td>${esc(p.grade)}</td><td>${esc(p.position)}</td><td><button data-edit-player="${esc(p.id)}">Edit</button> <button data-remove-player="${esc(p.id)}">Delete</button></td></tr>`).join('')}
function validNumber(s){return /^\d{1,2}$/.test(String(s))}
;
if($('addPlayer')&&$('name')&&$('number')&&$('grade')&&$('position')){$('addPlayer').onclick=()=>{const name=$('name').value.trim(),number=$('number').value.trim();if(!name||!validNumber(number))return toast('Name and jersey 0–99 required');if(state.players.some(p=>+p.number===+number))return toast('Jersey already assigned');state.players.push({id:uid(),name,number,grade:$('grade').value,position:$('position').value});$('name').value='';$('number').value='';save()};}
if($('rosterRows')&&$('editName')&&$('editNumber')&&$('editGrade')&&$('editPosition')&&$('rosterEditor')){$('rosterRows').onclick=e=>{const a=e.target.closest('[data-edit-player]'),b=e.target.closest('[data-remove-player]');if(a){const p=state.players.find(p=>p.id===a.dataset.editPlayer);editPlayer=p.id;$('editName').value=p.name;$('editNumber').value=p.number;$('editGrade').value=p.grade;$('editPosition').value=p.position;$('rosterEditor').hidden=false;return}if(b&&confirm('Delete player? Previous records may lose their player label.')){const removed=state.players.find(p=>p.id===b.dataset.removePlayer);state.players=state.players.filter(p=>p.id!==b.dataset.removePlayer);if(removed&&typeof window.ptCloudDeactivatePlayer==='function')window.ptCloudDeactivatePlayer(removed);save()}};}
if($('cancelPlayer')&&$('rosterEditor')){$('cancelPlayer').onclick=()=>$('rosterEditor').hidden=true;}
if($('savePlayer')&&$('editName')&&$('editNumber')&&$('editGrade')&&$('editPosition')&&$('rosterEditor')){$('savePlayer').onclick=()=>{const p=state.players.find(p=>p.id===editPlayer),name=$('editName').value.trim(),number=$('editNumber').value.trim();if(!p||!name||!validNumber(number))return toast('Enter valid name and jersey');if(state.players.some(x=>x.id!==p.id&&+x.number===+number))return toast('Jersey already used');Object.assign(p,{name,number,grade:$('editGrade').value,position:$('editPosition').value,dirty:true});$('rosterEditor').hidden=true;save();if(typeof window.ptCloudSendPlayer==='function')window.ptCloudSendPlayer(p)};}
if($('export')){$('export').onclick=()=>{const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='PT_Basketball_Backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};}
if($('import')){$('import').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const v=JSON.parse(await f.text());if(!Array.isArray(v.players)||!Array.isArray(v.games)||!Array.isArray(v.shooting)||!Array.isArray(v.court))throw Error('Invalid file format');if(confirm('Replace all data on this device with this backup? Shared shots stay in the team database.')){state=normalizeState(v);if(typeof window.ptCloudResync==='function')window.ptCloudResync();save()}}catch(err){alert('Import failed: '+err.message)}e.target.value=''};}
window.addEventListener('offline',()=>setStorageStatus('Offline · Saved on this device · No shared sync',false));
window.addEventListener('online',()=>setStorageStatus('Online · Saved on this device · No shared sync',false));
const RECENT_KEY='pt-basketball-recent-athletes-v1';
let athleteRecent=[];
try{athleteRecent=JSON.parse(localStorage.getItem(RECENT_KEY))||[]}catch{}
;
if(!Array.isArray(athleteRecent))athleteRecent=[];
let athleteId='',athleteSessionIds=[],athleteBusy=false;
function athleteSessionRows(){return state.shooting.filter(x=>athleteSessionIds.includes(x.id)&&x.playerId===athleteId)}
function updateAthleteDisplay(){if(!$('athlete'))return;const items=athleteSessionRows();const m=items.reduce((a,x)=>a+x.makes,0);$('athleteMakes').textContent=m;$('athleteAttempts').textContent=items.length;$('athletePct').textContent=pct(m,items.length);$('athleteUndo').disabled=!items.length;$('athleteMade').disabled=!athleteId;$('athleteMiss').disabled=!athleteId;$('athleteSessionInfo').textContent=athleteId?`${playerName(athleteId)} · ${items.length} shot${items.length===1?'':'s'} entered this session`:'Select an athlete to begin.'}
function selectAthlete(id){if(!$('athlete'))return;if(!state.players.some(x=>x.id===id))id='';athleteId=id;athleteSessionIds=[];$('athletePlayer').value=id;if(id){athleteRecent=[id,...athleteRecent.filter(v=>v!==id)].slice(0,4);try{localStorage.setItem(RECENT_KEY,JSON.stringify(athleteRecent))}catch{};}$('recentAthletes').innerHTML=athleteRecent.filter(id=>state.players.some(p=>p.id===id)).map(id=>`<button type="button" data-recent-athlete="${esc(id)}" aria-pressed="${id===athleteId}">${esc(playerName(id))}</button>`).join('')||'<span class="muted">No recent athletes yet.</span>';updateAthleteDisplay()}
function athleteRefreshRoster(){if(!$('athlete'))return;const old=athleteId,session=athleteSessionIds;$('athletePlayer').innerHTML=opts();if(state.players.some(p=>p.id===old))$('athletePlayer').value=old;else athleteId='';selectAthlete(athleteId);if(old&&athleteId===old)athleteSessionIds=session}
if($('athletePlayer')){$('athletePlayer').onchange=e=>selectAthlete(e.target.value);}
if($('recentAthletes')){$('recentAthletes').onclick=e=>{const b=e.target.closest('[data-recent-athlete]');if(b)selectAthlete(b.dataset.recentAthlete)};}
function athleteEntry(made){if(athleteBusy||!athleteId)return;const date=$('athleteDate').value;if(!date)return toast('Select a practice date');athleteBusy=true;const x={id:uid(),playerId:athleteId,date,type:$('athleteCategory').value,drill:$('athleteDrill').value.trim()||'Athlete Quick Entry',makes:made?1:0,attempts:1,source:'athlete-quick-entry',recordedAt:new Date().toISOString()};state.shooting.push(x);try{writeStoredState(JSON.stringify(state));athleteSessionIds.push(x.id);$('athleteSaveStatus').textContent='✓ Saved on this device';$('athleteSaveStatus').classList.remove('error');updateAthleteDisplay();setStorageStatus('Saved on this device · Not synchronized',false);renderProfile();if(typeof window.ptCloudQueueSave==='function')window.ptCloudQueueSave();}catch(e){state.shooting=state.shooting.filter(y=>y.id!==x.id);$('athleteSaveStatus').textContent='Save failed · Try again';$('athleteSaveStatus').classList.add('error');setStorageStatus('Save failed',true)}finally{athleteBusy=false}}
if($('athleteMade')){$('athleteMade').onclick=()=>athleteEntry(true);}
if($('athleteMiss')){$('athleteMiss').onclick=()=>athleteEntry(false);}
if($('quickEntryForm')){$('quickEntryForm').addEventListener('submit',e=>{e.preventDefault();if(athleteBusy)return;if(!athleteId){$('quickEntryStatus').textContent='Select an athlete first.';return}const date=$('athleteDate').value,makes=Number($('quickMakes').value),misses=Number($('quickMisses').value);if(!date){$('quickEntryStatus').textContent='Select a practice date first.';return}if(!Number.isInteger(makes)||makes<0||!Number.isInteger(misses)||misses<0||makes+misses<1){$('quickEntryStatus').textContent='Enter at least one made or missed shot.';return}if(makes+misses>MAX_QUICK_ENTRY_SHOTS){$('quickEntryStatus').textContent='Quick Entry accepts up to '+MAX_QUICK_ENTRY_SHOTS+' shots at a time.';return}athleteBusy=true;const recordedAt=new Date().toISOString(),base={playerId:athleteId,date,type:$('athleteCategory').value,drill:$('athleteDrill').value.trim()||'Athlete Quick Entry',attempts:1,source:'athlete-quick-entry',recordedAt},records=Array.from({length:makes+misses},(_,i)=>({...base,id:uid(),makes:i<makes?1:0}));state.shooting.push(...records);try{writeStoredState(JSON.stringify(state));athleteSessionIds.push(...records.map(x=>x.id));$('quickMakes').value=0;$('quickMisses').value=0;$('quickEntryStatus').textContent=`Logged ${makes} made and ${misses} missed shots.`;$('athleteSaveStatus').textContent='✓ Saved on this device';$('athleteSaveStatus').classList.remove('error');updateAthleteDisplay();setStorageStatus('Saved on this device · Not synchronized',false);renderProfile();if(typeof window.ptCloudQueueSave==='function')window.ptCloudQueueSave();}catch(err){state.shooting=state.shooting.filter(x=>!records.some(record=>record.id===x.id));$('quickEntryStatus').textContent='Save failed. Try again.';$('athleteSaveStatus').textContent='Save failed · Try again';$('athleteSaveStatus').classList.add('error');setStorageStatus('Save failed',true)}finally{athleteBusy=false}});}
if($('athleteUndo')&&$('athleteSaveStatus')){$('athleteUndo').onclick=()=>{const id=athleteSessionIds.at(-1);if(!id)return;const prev=state.shooting;state.shooting=state.shooting.filter(x=>x.id!==id);try{persist();athleteSessionIds.pop();updateAthleteDisplay();renderProfile();if(typeof window.ptCloudQueueSave==='function')window.ptCloudQueueSave();}catch(e){state.shooting=prev;$('athleteSaveStatus').textContent='Undo could not be saved';$('athleteSaveStatus').classList.add('error')}};}
if($('athleteEnd')){$('athleteEnd').onclick=()=>{athleteSessionIds=[];updateAthleteDisplay();toast('Session finished · Data retained')};}
if($('athleteDate')){$('athleteDate').value=today();}
athleteRefreshRoster();
function parseCSV(src){const rows=[],row=[];let cell='',quoted=false;for(let i=0;i<src.length;i++){const c=src[i];if(quoted){if(c==='"'&&src[i+1]==='"'){cell+='"';i++}else if(c==='"')quoted=false;else cell+=c}else if(c==='"')quoted=true;else if(c===','){row.push(cell.trim());cell=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&src[i+1]==='\n')i++;row.push(cell.trim());if(row.some(x=>x!==''))rows.push([...row]);row.length=0;cell=''}else cell+=c}if(quoted)throw Error('Unclosed CSV quote');row.push(cell.trim());if(row.some(x=>x!==''))rows.push(row);return rows}
function csvData(rows){return rows.map(row=>row.map(c=>'"'+String(c??'').replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n'}
function downloadText(name,body,mime='text/csv;charset=utf-8'){const blob=new Blob(['\ufeff'+body],{type:mime}),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}
function getCSV(file,required){return file.text().then(text=>{const rows=parseCSV(text);if(!rows.length)throw Error('CSV is empty');const headings=rows.shift().map(s=>s.toLowerCase().replace(/[^a-z0-9]/g,''));const expected=required.map(s=>s.toLowerCase().replace(/[^a-z0-9]/g,''));const inds=expected.map(x=>headings.indexOf(x));if(inds.includes(-1))throw Error('Required columns: '+required.join(', '));return rows.map((r,i)=>({line:i+2,values:inds.map(j=>(r[j]||'').trim())}))})}
if($('rosterCsv')){$('rosterCsv').onclick=()=>downloadText('PT_Roster_Template.csv',csvData([['Name','Jersey Number','Grade','Position']]));}
if($('scheduleCsv')){$('scheduleCsv').onclick=()=>downloadText('PT_Schedule_Template.csv',csvData([['Date','Opponent','Location','Start Time','Notes']]));}
if($('rosterUpload')&&$('rosterUploadStatus')){$('rosterUpload').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const rows=await getCSV(f,['Name','Jersey Number','Grade','Position']);const incoming=[],errors=[];const knownNumbers=new Set(state.players.map(p=>Number(p.number))),knownNames=new Set(state.players.map(p=>p.name.trim().toLowerCase()));for(const row of rows){const [name,number,grade,position]=row.values;if(!name||!/^\d{1,2}$/.test(number)||!['Senior','Junior','Sophomore','Freshman'].includes(grade)||!['Guard','Wing','Forward','Center'].includes(position)){errors.push('Row '+row.line+': invalid roster values');continue}if(knownNumbers.has(Number(number))||knownNames.has(name.toLowerCase())){errors.push('Row '+row.line+': duplicate jersey or name');continue}incoming.push({id:uid(),name,number,grade,position});knownNumbers.add(Number(number));knownNames.add(name.toLowerCase())}if(errors.length){$('rosterUploadStatus').textContent='Nothing imported. '+errors.slice(0,8).join('; ');return}if(!incoming.length)throw Error('No new roster entries');if(!confirm('Add '+incoming.length+' athletes to roster? Existing players will not change.'))return;state.players.push(...incoming);save();$('rosterUploadStatus').textContent=incoming.length+' athletes imported successfully'}catch(err){$('rosterUploadStatus').textContent='Import failed: '+err.message}e.target.value=''};}
if($('scheduleUpload')&&$('scheduleStatus')){$('scheduleUpload').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const rows=await getCSV(f,['Date','Opponent','Location','Start Time','Notes']);const incoming=[],errors=[];const signatures=new Set(state.schedule.map(s=>s.date+'|'+s.opponent.toLowerCase()));for(const r of rows){const [date,opponent,location,time,notes]=r.values;if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T12:00:00').toString()==='Invalid Date'||!opponent||!['Home','Away','Neutral'].includes(location)){errors.push('Row '+r.line+': invalid date, opponent or location');continue}const signature=date+'|'+opponent.toLowerCase();if(signatures.has(signature)){errors.push('Row '+r.line+': duplicate schedule item');continue}signatures.add(signature);incoming.push({id:uid(),date,opponent,location,time,notes,importedAt:new Date().toISOString()})}if(errors.length){$('scheduleStatus').textContent='Nothing imported. '+errors.slice(0,8).join('; ');return}if(!incoming.length)throw Error('No new games');if(!confirm('Add '+incoming.length+' schedule entries? Existing schedule stays unchanged.'))return;state.schedule.push(...incoming);save();$('scheduleStatus').textContent=incoming.length+' schedule entries imported'}catch(err){$('scheduleStatus').textContent='Import failed: '+err.message}e.target.value=''};}
function renderSchedule(){if(!$('schedule'))return;const rows=state.schedule.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(g=>`<tr><td>${esc(g.date)}</td><td>${esc(g.opponent)}</td><td>${esc(g.location)}</td><td>${esc(g.time)}</td><td>${esc(g.notes)}</td><td><button data-delete-schedule="${esc(g.id)}">Remove</button></td></tr>`);$('scheduleTable').innerHTML=rows.length?table(['Date','Opponent','Location','Start','Notes','Manage'],rows):'<p class="muted">Upload the schedule CSV to see games here.</p>'}
if($('scheduleTable')){$('scheduleTable').onclick=e=>{const b=e.target.closest('[data-delete-schedule]');if(b&&confirm('Remove this schedule entry? This does not delete game statistics.')){state.schedule=state.schedule.filter(x=>x.id!==b.dataset.deleteSchedule);save()}};}
function printRegion(id,title){const node=$(id),win=window.open('','_blank');if(!win){alert('Allow pop-ups to print');return}win.document.write('<!doctype html><html><head><title>'+esc(title)+'</title><style>body{font:13px Arial;margin:24px;color:#111}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:7px;text-align:left}button{display:none}h1{color:#C63527}@page{size:landscape}</style><style>.lb-panel{border-top:4px solid #C63527!important;background:linear-gradient(145deg,#1c2736,#131b29)!important}.lb-panel-head strong{color:#fff;letter-spacing:.025em}.lb-panel-head button{background:#C63527;border-color:#ea695d}.lb-panel .lb-top:first-child{background:#473324}.lb-feature-title{color:#fff;border-left:5px solid #C63527;padding:12px!important;letter-spacing:.055em}#lbChampions{margin-top:20px;border-top:4px solid #C63527}#lbWall td:nth-child(3),#lbWall td:nth-child(4){font-variant-numeric:tabular-nums}</style></head><body><h1>'+esc(title)+'</h1><p>Printed '+new Date().toLocaleString()+'</p>'+node.innerHTML+'');win.document.close();win.focus();win.print()}
if($('schedulePrint')){$('schedulePrint').onclick=()=>printRegion('scheduleTable','Park Tudor Basketball Schedule');}
function drawQuickCategories(){const dropdown=$('athleteCategory'),target=$('quickCategories');if(!dropdown||!target)return;target.innerHTML=Array.from(dropdown.options).map(o=>`<button type="button" data-quick-category="${esc(o.value||o.textContent)}" aria-pressed="${dropdown.value===(o.value||o.textContent)}">${esc(o.textContent)}</button>`).join('')}
if($('quickCategories')&&$('athleteCategory')){$('quickCategories').addEventListener('click',e=>{const b=e.target.closest('[data-quick-category]');if(!b)return;$('athleteCategory').value=b.dataset.quickCategory;drawQuickCategories();updateAthleteDisplay()});}
if($('athleteCategory')){$('athleteCategory').addEventListener('change',drawQuickCategories);}
drawQuickCategories();
state.corrections=Array.isArray(state.corrections)?state.corrections:[];
function drillLabel(name){return name==='Midrange'?'Midrange (Unspecified)':name}
function getDrillTypes(){return [...new Set(['Free Throws','Top of Key 3','Wing 3 Left','Wing 3 Right','Slot 3 Left','Slot 3 Right','Corner 3 Left','Corner 3 Right','Midrange Corner Left','Midrange Corner Right','Midrange Wing Left','Midrange Wing Right','Midrange Key','Floaters','Finishing / Layups','Contested Shots','Custom Drill',...state.shooting.map(x=>String(x.type||'Other'))])].sort()}
function syncFilterSelect(id,options){const el=$(id);if(!el)return;const value=el.value;el.innerHTML='<option value="">All '+(id==='lbCategory'?'Shooting Drills':'Drills')+'</option>'+options.map(x=>`<option value="${esc(x)}">${esc(drillLabel(x))}</option>`).join('');el.value=options.includes(value)?value:''}
function leaderboardDrills(records=state.shooting){
 const defaults=['Free Throws','Top of Key 3','Wing 3 Left','Wing 3 Right','Slot 3 Left','Slot 3 Right','Corner 3 Left','Corner 3 Right','Midrange Corner Left','Midrange Corner Right','Midrange Wing Left','Midrange Wing Right','Midrange Key','Floaters','Finishing / Layups','Contested Shots'];
 const extras=records.filter(x=>x.type==='Custom Drill'&&String(x.drill||'').trim()).map(x=>'Custom: '+String(x.drill).trim());
 const other=records.filter(x=>x.type!=='Custom Drill').map(x=>String(x.type||'Other'));
 const generic=records.some(x=>x.type==='Custom Drill'&&!String(x.drill||'').trim())?['Custom Drill']:[];
 return [...new Set([...defaults,...extras,...generic,...other])];
}
function isBoardHidden(name){return Array.isArray(state.hiddenBoards)&&state.hiddenBoards.includes(name)}
function visibleLeaderboardDrills(records=state.shooting){return leaderboardDrills(records).filter(name=>name!=='Contested Shots'&&!isBoardHidden(name))}
function renderBoardManager(){
 const root=$('boardManageRows');if(!root)return;
 const names=[...new Set([...leaderboardDrills(),...(state.hiddenBoards||[])])];
 root.innerHTML=names.length?names.map(name=>{
  const hidden=isBoardHidden(name),custom=name.startsWith('Custom: ')||name==='Custom Drill';
  return `<div class="board-manage-row"><div><strong>${esc(drillLabel(name))}</strong><small>${custom?'Custom drill':'Standard drill'} · ${hidden?'Hidden from leaderboard wall':'Visible on leaderboard wall'}</small></div><div class="row"><button type="button" data-board-toggle="${esc(name)}">${hidden?'Restore':'Hide'}</button>${custom&&!hidden?`<button class="danger" type="button" data-board-remove="${esc(name)}">Remove Board</button>`:''}</div></div>`
 }).join(''):'<p class="board-empty">No boards configured.</p>';
}
function setBoardVisibility(name,hidden){if(!leaderboardDrills().includes(name)&&!state.hiddenBoards.includes(name))return;
 state.hiddenBoards=Array.isArray(state.hiddenBoards)?state.hiddenBoards:[];
state.drillResults=Array.isArray(state.drillResults)?state.drillResults:[];
 state.hiddenBoards=state.hiddenBoards.filter(x=>x!==name);if(hidden)state.hiddenBoards.push(name);
 if(hidden&&$('lbCategory')?.value===name)$('lbCategory').value='';save();toast(hidden?'Board hidden; shooting data retained':'Board restored');
}
function drillMatches(x,category){
 if(!category)return true;
 if(category.startsWith('Custom: '))return x.type==='Custom Drill'&&String(x.drill||'').trim()===category.slice(8);
 if(category==='Custom Drill')return x.type==='Custom Drill'&&!String(x.drill||'').trim();
 return x.type===category;
}
let leaderboardSource='practice';
function leaderboardRecords(){
 const rosterIds=new Set(state.players.map(p=>p.id));
 return profileRecords({allDates:true,source:leaderboardSource,player:null}).filter(shot=>!isTestPlayerId(shot.playerId)&&rosterIds.has(shot.playerId)).map(shot=>leaderboardSource==='game'?{...shot,type:profileZones.find(zone=>zone.id===shot.zone)?.name||profileCategory(shot)}:shot);
}
function syncLeaderboardSource(){
 for(const button of document.querySelectorAll('[data-lb-source]')){const active=button.dataset.lbSource===leaderboardSource;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active))}
}
function leaderboardRowsFor(category){
 const scope=$('lbScope').value,min=Math.max(20,Math.floor(Number($('lbMin').value)||20)),metric=$('lbMetric').value;
 const records=leaderboardRecords().filter(x=>(scope!=='range'||dateInRange(x.date,'lb'))&&drillMatches(x,category));
 const grouped=new Map();
 for(const x of records){let r=grouped.get(x.playerId)||{id:x.playerId,makes:0,attempts:0,sets:0};r.makes+=Number(x.makes)||0;r.attempts+=Number(x.attempts)||0;r.sets++;grouped.set(x.playerId,r)}
 const score=r=>metric==='made'?r.makes:metric==='attempts'?r.attempts:r.makes/r.attempts;
 const rows=[...grouped.values()].filter(x=>x.attempts>=min).sort((a,b)=>score(b)-score(a)||b.attempts-a.attempts||playerName(a.id).localeCompare(playerName(b.id)));
 const total=records.reduce((a,x)=>({makes:a.makes+(Number(x.makes)||0),attempts:a.attempts+(Number(x.attempts)||0)}),{makes:0,attempts:0});
 return {rows,total,records};
}
function dailyChampionWins(records=state.shooting){
 // One win per athlete, drill and date. Tied first place athletes each receive one win.
 // A player must take at least 20 shots in that drill on that date.
 const buckets=new Map();
 const available=new Set(leaderboardDrills(records));
 for(const x of records){
  if($('lbScope')?.value==='range'&&!dateInRange(x.date,'lb'))continue;
  const category=x.type==='Custom Drill'?(String(x.drill||'').trim()?'Custom: '+String(x.drill).trim():'Custom Drill'):String(x.type||'Other');
  if(!available.has(category)||!x.date)continue;
  const key=JSON.stringify([x.date,category,x.playerId]);
  const rec=buckets.get(key)||{date:x.date,drill:category,id:x.playerId,makes:0,attempts:0};
  rec.makes+=Number(x.makes)||0;rec.attempts+=Number(x.attempts)||0;buckets.set(key,rec);
 }
 const groups=new Map();
 for(const rec of buckets.values()){
  if(rec.attempts<20)continue;
  const key=JSON.stringify([rec.date,rec.drill]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(rec);
 }
 const wins=new Map();
 for(const entries of groups.values()){
  const top=Math.max(...entries.map(x=>x.makes/x.attempts));
  for(const entry of entries){if(Math.abs(entry.makes/entry.attempts-top)<1e-12)wins.set(entry.id,(wins.get(entry.id)||0)+1)}
 }
 return [...wins].map(([id,count])=>({id,count})).sort((a,b)=>b.count-a.count||playerName(a.id).localeCompare(playerName(b.id)));
}
// Each leaderboard expands independently; filters and live refreshes preserve it.
const expandedLeaderboards=new Set();
function leaderboardRows(key,rows){return expandedLeaderboards.has(key)?rows:rows.slice(0,5)}
function leaderboardToggle(key,count,label){return count>5?`<button type="button" data-leaderboard-toggle="${esc(key)}" aria-expanded="${expandedLeaderboards.has(key)}" aria-label="${expandedLeaderboards.has(key)?'See less':'See more'}: ${esc(label)}">${expandedLeaderboards.has(key)?'See less':'See more'}</button>`:''}
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-leaderboard-toggle]');if(!button)return;
 const key=button.dataset.leaderboardToggle;
 if(expandedLeaderboards.has(key))expandedLeaderboards.delete(key);else expandedLeaderboards.add(key);
 renderLeaderboards();window.renderOtherLeaderboards?.();
 [...document.querySelectorAll('[data-leaderboard-toggle]')].find(el=>el.dataset.leaderboardToggle===key)?.focus({preventScroll:true});
});
function renderLeaderboards(){if(!$('leaderboards'))return;
 syncLeaderboardSource();
 const all=visibleLeaderboardDrills(leaderboardRecords());syncFilterSelect('lbCategory',all);
 const cat=$('lbCategory').value,scope=$('lbScope').value;
 dateRangeValid('lb');
 const minInput=$('lbMin');if(Number(minInput.value)<20)minInput.value='20';minInput.min='20';
 const view=leaderboardRowsFor(cat),total=view.total;
 $('lbSummary').innerHTML=[['Made',total.makes],['Attempts',total.attempts],['Shooting %',pct(total.makes,total.attempts)],['Qualified Athletes',view.rows.length]].map(([name,value])=>`<div class="card"><small>${esc(name)}</small><div class="stat">${value}</div></div>`).join('');
 const title=cat||'All Shooting Drills';
 $('lbWall').innerHTML=all.map(drill=>{
   const d=leaderboardRowsFor(drill),selected=cat===drill;
   const ranked=leaderboardRows('shooting:'+drill,d.rows).map((x,i)=>`<tr class="${i<3?'lb-top':''}"><td>${i===0?'★ 1':i+1}</td><td title="${esc(playerName(x.id))}">${esc(playerName(x.id))}</td><td>${x.makes}/${x.attempts}</td><td>${pct(x.makes,x.attempts)}</td></tr>`).join('');
   return `<article class="lb-panel ${selected?'selected':''}"><div class="lb-panel-head"><strong>${esc(drillLabel(drill))}</strong>${leaderboardToggle('shooting:'+drill,d.rows.length,drillLabel(drill))}</div><div class="lb-panel-meta">${d.rows.length} qualified · ${d.total.attempts} shots · MIN 20 · ${expandedLeaderboards.has('shooting:'+drill)?'All athletes':'Top 5'}</div>${ranked?`<table><thead><tr><th>#</th><th>Athlete</th><th>M/A</th><th>%</th></tr></thead><tbody>${ranked}</tbody></table>`:'<p class="lb-empty">No athletes with 20 attempts yet</p>'}</article>`;
 }).join('');
 const winners=dailyChampionWins(leaderboardRecords());
 const dest=$('lbChampions');if(dest)dest.innerHTML=`<div class="drill-wins-heading"><div class="lb-feature-title">DAILY SHOOTING CHAMPIONS</div>${leaderboardToggle('shooting:champions',winners.length,'Daily Shooting Champions')}</div><p class="muted">Daily Shooting Champion points are awarded to the athletes with the highest qualified shooting percentage in each shot category each day. Ties share a win</p>`+(winners.length?table(['Rank','Athlete','Points'],leaderboardRows('shooting:champions',winners).map((x,i)=>`<tr><td>${i+1}</td><td>${esc(playerName(x.id))}</td><td><strong>${x.count}</strong></td></tr>`)):'<p class="muted">Daily champions appear when athletes record at least 20 attempts in a drill on the same date.</p>');
}
function coachRows(){const p=$('coachPlayer').value,t=$('coachCategory').value,q=String($('coachPlayerSearch')?.value||'').trim().toLowerCase(),jersey=String($('coachJerseySearch')?.value||'').trim().replace(/^#/,'');return state.shooting.filter(x=>{const player=state.players.find(item=>item.id===x.playerId);return (!p||x.playerId===p)&&(!q||playerName(x.playerId).toLowerCase().includes(q))&&(!jersey||String(player?.number??'').trim()===jersey)&&dateInRange(x.date,'coach')&&(!t||x.type===t)}).slice().sort((a,b)=>String(b.recordedAt||b.date).localeCompare(String(a.recordedAt||a.date)))}
const coachExpandedGroups=new Set();
// Day and player sections the coach opened stay open when a sync or filter change redraws the list.
const coachOpenDetails=new Set();
function coachGroups(){return window.PTCoachSubmissions.group(coachRows())}
function practiceTimestamp(record){
 const raw=record.recordedAt||record.created_at;
 if(!raw||!Number.isFinite(Date.parse(raw)))return '<span class="muted">Not recorded</span>';
 const date=new Date(raw),label=date.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',hour12:true});
 return `<time datetime="${esc(date.toISOString())}" title="${esc(date.toISOString())}">${esc(label)}</time>`;
}
function coachGroupTime(group){
 const dated=group.records.filter(record=>Number.isFinite(Date.parse(record.recordedAt||record.created_at))).sort((a,b)=>Date.parse(a.recordedAt||a.created_at)-Date.parse(b.recordedAt||b.created_at));
 if(!dated.length)return '<span class="muted">Not recorded</span>';
 const first=dated[0],last=dated.at(-1),time=record=>new Date(record.recordedAt||record.created_at).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',hour12:true});
 return practiceTimestamp(first)+(time(first)===time(last)?'':' – '+practiceTimestamp(last));
}
function coachGroupRow(group){
 const expanded=coachExpandedGroups.has(group.key),key=esc(group.key);
 const summary=`<tr><td>${esc(group.date)}</td><td>${coachGroupTime(group)}</td><td>${esc(playerName(group.playerId))}</td><td>${esc(group.type)}</td><td>${esc(group.drill)}</td><td>${group.makes}</td><td>${group.attempts-group.makes}</td><td>${group.attempts}</td><td><button data-coach-edit-group="${key}">Edit Totals</button> <button data-coach-toggle-group="${key}" aria-expanded="${expanded}">${expanded?'Hide Shots':'Show Shots'}</button></td></tr>`;
 if(!expanded)return summary;
 const shots=table(['Recorded At','Makes','Misses','Attempts','Actions'],group.records.map(x=>`<tr><td>${practiceTimestamp(x)}</td><td>${Number(x.makes)||0}</td><td>${Math.max(0,(Number(x.attempts)||0)-(Number(x.makes)||0))}</td><td>${Number(x.attempts)||0}</td><td><button data-coach-edit="${esc(x.id)}">Edit</button> <button data-coach-delete="${esc(x.id)}">Delete</button></td></tr>`));
 return summary+`<tr><td colspan="9"><div class="coach-group-shots"><strong>${group.records.length} saved ${group.records.length===1?'record':'records'}</strong>${shots}</div></td></tr>`;
}
function renderCoachReview(){if(!$('coach'))return;dateRangeValid('coach');const recovery=$('coachRecovery');if(recovery)recovery.style.display=state.players.length?'none':'block';const old=$('coachPlayer').value;refreshOptions('coachPlayer');if(old&&state.players.some(x=>x.id===old))$('coachPlayer').value=old;syncFilterSelect('coachCategory',getDrillTypes());const rows=coachRows(),groups=window.PTCoachSubmissions.group(rows),days=new Map();for(const group of groups){if(!days.has(group.date))days.set(group.date,[]);days.get(group.date).push(group)}const dayMarkup=[...days].sort(([a],[b])=>String(b).localeCompare(String(a))).map(([date,dayGroups])=>{const byPlayer=new Map();for(const group of dayGroups){if(!byPlayer.has(group.playerId))byPlayer.set(group.playerId,[]);byPlayer.get(group.playerId).push(group)}const makes=dayGroups.reduce((sum,g)=>sum+g.makes,0),attempts=dayGroups.reduce((sum,g)=>sum+g.attempts,0);const playerMarkup=[...byPlayer].sort(([,a],[,b])=>playerName(a[0].playerId).localeCompare(playerName(b[0].playerId))).map(([playerId,playerGroups])=>{const pm=playerGroups.reduce((sum,g)=>sum+g.makes,0),pa=playerGroups.reduce((sum,g)=>sum+g.attempts,0);const openKey='player:'+date+'|'+playerId;return `<details class="coach-day-player" data-coach-open-key="${esc(openKey)}"${coachOpenDetails.has(openKey)?' open':''}><summary><strong>${esc(playerName(playerId))}</strong><span>${pm} makes · ${pa-pm} misses · ${pa} attempts</span></summary>${table(['Date','Recorded At','Athlete','Drill','Detail','Makes','Misses','Attempts','Actions'],playerGroups.map(coachGroupRow))}</details>`}).join('');const dayKey='day:'+date;return `<details class="coach-day" data-coach-open-key="${esc(dayKey)}"${coachOpenDetails.has(dayKey)?' open':''}><summary><strong>${esc(date)}</strong><span>${dayGroups.length} groups · ${makes} makes · ${attempts-makes} misses · ${attempts} attempts</span></summary><div class="coach-day-players">${playerMarkup}</div></details>`}).join('');$('coachEntries').innerHTML='<h3>Individual Submissions ('+groups.length+' groups · '+rows.length+' records)</h3><p class="muted">Open a day to see players and their makes and misses. Open a player for drill totals. Edit Totals changes a group; Show Shots opens individual records for single-shot edits or deletion. Corrections and deletions appear in Correction History.</p>'+(groups.length?`<div class="coach-days">${dayMarkup}</div>`:'<p class="muted">No shooting submissions match these filters. Select Clear Filters to see all records. If this is a new HTML file, use Backup to import your JSON data first.</p>');
 $('coachAudit').innerHTML=state.corrections.length?table(['When','Action','Athlete','Reason','Before','After'],state.corrections.slice().reverse().slice(0,75).map(x=>`<tr><td>${esc(x.at)}</td><td>${esc(x.action)}</td><td>${esc(x.player)}</td><td>${esc(x.reason)}</td><td>${esc(x.before)}</td><td>${esc(x.after)}</td></tr>`)):'<p class="muted">No corrections recorded.</p>';
}
function describeShot(x){return x?`${x.date} | ${x.type} | ${x.drill||''} | ${x.makes}/${x.attempts}`:'Deleted'}
function coachEdit(id,remove){
 if(!window.PTCoachAccess?.isUnlocked()){toast('Enter the coach access code to change submissions.');$('coachUnlock')?.click();return}
 const item=state.shooting.find(x=>x.id===id);if(!item)return;
 if(remove){
  if(!confirm('Delete this submission? The original record will remain in Correction History.'))return;
  const old={...item};
  const applyLocal=()=>{state.shooting=state.shooting.filter(x=>x.id!==id);state.corrections.push({id:uid(),at:new Date().toISOString(),action:'Delete',player:playerName(old.playerId),playerId:old.playerId,recordId:old.id,reason:'Coach removed incorrect submission',before:describeShot(old),after:'Deleted',beforeRecord:old,afterRecord:null});save();toast('Submission deleted');};
  if(typeof window.ptCoachDeleteShot==='function'&&(window.ptCloudHasShot?.(id)||old.source==='supabase')){
   window.ptCoachDeleteShot(id).then(()=>{try{applyLocal()}catch(err){toast('Deleted in Supabase, but this page could not refresh: '+err.message)}},e=>{toast('Cloud deletion failed: '+e.message);alert('The shared shot was NOT deleted. '+e.message+' Check the connection and try again. Coach access uses only the access code.');});return;
  }
  applyLocal();return;
 }
 const open=document.getElementById('coachCountEditor');if(open)open.remove();
 const overlay=document.createElement('div');overlay.id='coachCountEditor';
 overlay.style.cssText='position:fixed;inset:0;background:#000c;z-index:999;display:grid;place-items:center;padding:16px';
 const misses=Number(item.attempts)-Number(item.makes);
 overlay.innerHTML=`<div role="dialog" aria-modal="true" aria-labelledby="coachCountTitle" style="width:min(460px,100%);padding:22px;border:1px solid #64748b;border-radius:16px;background:#1a2230;color:white;max-height:90vh;overflow:auto">
  <h2 id="coachCountTitle" style="margin:0 0 10px">Coach Master Edit</h2>
  <p class="muted">${esc(playerName(item.playerId))} · ${esc(item.type)} · ${esc(item.date)}</p>
  <p class="muted">Only change the shot totals. Athlete, drill and date remain the same.</p>
  <form id="coachCountForm"><div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:16px 0">
   <label>Made<input id="coachCountMade" type="number" inputmode="numeric" min="0" step="1" required value="${Number(item.makes)}" style="width:100%;font-size:22px"></label>
   <label>Missed<input id="coachCountMissed" type="number" inputmode="numeric" min="0" step="1" required value="${misses}" style="width:100%;font-size:22px"></label>
  </div><p id="coachCountError" role="alert" style="color:#ffb5b5;min-height:20px"></p>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><button type="button" id="coachCountCancel">Cancel</button><button type="submit" class="primary">Save Correction</button></div></form></div>`;
 const close=()=>overlay.remove();
 overlay.querySelector('#coachCountCancel').onclick=close;
 overlay.addEventListener('click',e=>{if(e.target===overlay)close()});
 overlay.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
 overlay.querySelector('#coachCountForm').addEventListener('submit',e=>{
  e.preventDefault();
  const madeText=overlay.querySelector('#coachCountMade').value;
  const missedText=overlay.querySelector('#coachCountMissed').value;
  const made=Number(madeText),missed=Number(missedText);
  if(!/^\d+$/.test(madeText)||!/^\d+$/.test(missedText)||!Number.isSafeInteger(made)||!Number.isSafeInteger(missed)||!Number.isSafeInteger(made+missed)||made+missed===0){
   overlay.querySelector('#coachCountError').textContent='Enter valid whole numbers for Made and Missed. At least one attempt is required.';return;
  }
  const current=state.shooting.find(x=>x.id===id);
  if(!current){overlay.querySelector('#coachCountError').textContent='Submission no longer exists.';return}
  if(Number(current.makes)===made&&Number(current.attempts)===made+missed){close();toast('No changes needed');return}
  const old={...current},shared=!!(window.ptCloudHasShot?.(id)||current.source==='supabase');
  if(shared&&Number(current.attempts)===1&&made+missed>1){
   // Shared shots are stored one attempt per row. This row keeps the first attempt; the rest are added as new single-attempt rows.
   const results=[...Array(made).fill(1),...Array(missed).fill(0)],baseTime=Number.isFinite(Date.parse(old.recordedAt))?Date.parse(old.recordedAt):Date.now();
   current.makes=results[0];current.attempts=1;current.dirty=true;
   state.shooting.push(...results.slice(1).map((makes,i)=>({...old,id:uid(),makes,attempts:1,recordedAt:new Date(baseTime+i+1).toISOString(),source:'coach-correction',dirty:undefined})));
  }else{current.makes=made;current.attempts=made+missed;current.dirty=true}
  const after={...old,makes:made,attempts:made+missed};
  state.corrections.push({id:uid(),at:new Date().toISOString(),action:'Edit shot totals',player:playerName(old.playerId),playerId:old.playerId,recordId:old.id,reason:'Coach corrected made and missed totals',before:describeShot(old),after:describeShot(after),beforeRecord:old,afterRecord:after});
  save();if(typeof window.ptCloudQueueSave==='function')window.ptCloudQueueSave();close();toast(shared?'Coach correction queued for cloud sync':'Coach correction saved on this device');
 });
 document.body.appendChild(overlay);overlay.querySelector('#coachCountMade').focus();
}
function coachEditGroup(key){
 if(!window.PTCoachAccess?.isUnlocked()){toast('Enter the coach access code to change submissions.');$('coachUnlock')?.click();return}
 const group=coachGroups().find(item=>item.key===key);if(!group)return;
 document.getElementById('coachCountEditor')?.remove();
 const overlay=document.createElement('div');overlay.id='coachCountEditor';
 overlay.style.cssText='position:fixed;inset:0;background:#000c;z-index:999;display:grid;place-items:center;padding:16px';
 overlay.innerHTML=`<div role="dialog" aria-modal="true" aria-labelledby="coachCountTitle" style="width:min(460px,100%);padding:22px;border:1px solid #64748b;border-radius:16px;background:#1a2230;color:white;max-height:90vh;overflow:auto">
  <h2 id="coachCountTitle" style="margin:0 0 10px">Edit Group Totals</h2>
  <p class="muted">${esc(playerName(group.playerId))} · ${esc(group.type)} · ${esc(group.date)}${group.drill?' · '+esc(group.drill):''}</p>
  <p class="muted">${group.records.length} saved records. Changes to the attempt count add or remove individual shots.</p>
  <form id="coachCountForm"><div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:16px 0">
   <label>Made<input id="coachCountMade" type="number" inputmode="numeric" min="0" step="1" required value="${group.makes}" style="width:100%;font-size:22px"></label>
   <label>Missed<input id="coachCountMissed" type="number" inputmode="numeric" min="0" step="1" required value="${group.attempts-group.makes}" style="width:100%;font-size:22px"></label>
  </div><p id="coachCountError" role="alert" style="color:#ffb5b5;min-height:20px"></p>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><button type="button" id="coachCountCancel">Cancel</button><button type="submit" class="primary">Save Correction</button></div></form></div>`;
 const close=()=>overlay.remove(),error=message=>overlay.querySelector('#coachCountError').textContent=message;
 overlay.querySelector('#coachCountCancel').onclick=close;
 overlay.addEventListener('click',e=>{if(e.target===overlay)close()});
 overlay.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
 overlay.querySelector('#coachCountForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const madeText=overlay.querySelector('#coachCountMade').value,missedText=overlay.querySelector('#coachCountMissed').value;
  if(!/^\d+$/.test(madeText)||!/^\d+$/.test(missedText)){error('Enter whole numbers for Made and Missed.');return}
  const made=Number(madeText),missed=Number(missedText);
  let plan;try{plan=window.PTCoachSubmissions.plan(group.records,made,missed)}catch(err){error(err.message);return}
  if(plan.added>MAX_QUICK_ENTRY_SHOTS){error('Add at most '+MAX_QUICK_ENTRY_SHOTS+' attempts in one correction.');return}
  const current=coachGroups().find(item=>item.key===key);
  if(!current||current.records.length!==group.records.length||current.attempts!==group.attempts||current.makes!==group.makes){error('These records changed. Close and reopen the group before editing.');return}
  if(made===group.makes&&made+missed===group.attempts){close();toast('No changes needed');return}
  const shared=record=>!!(window.ptCloudHasShot?.(record.id)||record.source==='supabase');
  if(plan.keep.some(item=>item.attempts!==Number(item.record.attempts)&&shared(item.record))){error('A shared multi-shot record needs an individual correction. Open Show Shots and edit that record.');return}
  if(plan.remove.some(shared)&&typeof window.ptCoachDeleteShot!=='function'){error('Cloud deletion is unavailable. No shots were changed.');return}
  const submit=overlay.querySelector('button[type="submit"]');submit.disabled=true;error('Saving correction…');
  const beforeRecords=group.records.map(record=>({...record})),removed=[];
  try{
   for(const record of plan.remove){
    if(shared(record))await window.ptCoachDeleteShot(record.id);
    state.shooting=state.shooting.filter(shot=>shot.id!==record.id);
    removed.push(record);
    persist();
   }
  }catch(err){
   if(removed.length){
    state.corrections.push({id:uid(),at:new Date().toISOString(),action:'Partial group correction',player:playerName(group.playerId),playerId:group.playerId,recordId:group.records[0].id,reason:'Cloud deletion stopped after some shots were removed',before:`${group.makes}/${group.attempts}`,after:`${removed.length} records removed; remaining shots unchanged`,beforeRecords,removedRecords:removed});
    save();close();alert('Some shots were removed before the cloud stopped this correction. The remaining shots were kept. Review the group and try again. '+err.message);
   }else{error('No shots were changed. '+err.message);submit.disabled=false}
   return;
  }
  for(const item of plan.keep){
   const record=state.shooting.find(shot=>shot.id===item.record.id);if(!record)continue;
   if(Number(record.makes)!==item.makes||Number(record.attempts)!==item.attempts){record.makes=item.makes;record.attempts=item.attempts;record.dirty=true}
  }
  const template=plan.keep.at(-1)?.record||group.records[0],recordedAt=Date.now();
  for(let index=0;index<plan.added;index++)state.shooting.push({...template,id:uid(),makes:index<plan.addedMakes?1:0,attempts:1,recordedAt:new Date(recordedAt+index).toISOString(),source:'coach-correction',dirty:undefined});
  state.corrections.push({id:uid(),at:new Date().toISOString(),action:'Edit grouped shot totals',player:playerName(group.playerId),playerId:group.playerId,recordId:group.records[0].id,recordIds:group.records.map(record=>record.id),reason:'Coach corrected made and missed totals',before:`${group.makes}/${group.attempts}`,after:`${made}/${made+missed}`,beforeRecords});
  save();close();toast('Group correction saved on this device; shared shots are syncing');
 });
 document.body.appendChild(overlay);overlay.querySelector('#coachCountMade').focus();
}
if($('boardManageRows')){$('boardManageRows').addEventListener('click',e=>{
 const toggle=e.target.closest('[data-board-toggle]'),remove=e.target.closest('[data-board-remove]');
 if(toggle)setBoardVisibility(toggle.dataset.boardToggle,!isBoardHidden(toggle.dataset.boardToggle));
 if(remove){const name=remove.dataset.boardRemove;if(!name.startsWith('Custom: ')&&name!=='Custom Drill')return;
  if(confirm('Remove "'+name+'" from the leaderboard wall? All recorded shots will be kept and the board can be restored later.'))setBoardVisibility(name,true);
 }
});}
if($('boardRestoreAll')){$('boardRestoreAll').addEventListener('click',()=>{if(!state.hiddenBoards.length){toast('All boards already visible');return}state.hiddenBoards=[];save();toast('All boards restored')});}
function focusCoachToggle(key){const button=[...($('coachEntries')?.querySelectorAll?.('[data-coach-toggle-group]')||[])].find(node=>node.dataset.coachToggleGroup===key);button?.focus?.()}
if($('coachEntries')){$('coachEntries').addEventListener('toggle',e=>{const node=e.target,key=node?.dataset?.coachOpenKey;if(!key)return;if(node.open)coachOpenDetails.add(key);else coachOpenDetails.delete(key)},true);}
if($('coachEntries')){$('coachEntries').addEventListener('click',e=>{const groupEdit=e.target.closest('[data-coach-edit-group]'),toggle=e.target.closest('[data-coach-toggle-group]'),edit=e.target.closest('[data-coach-edit]'),del=e.target.closest('[data-coach-delete]');if(groupEdit)coachEditGroup(groupEdit.dataset.coachEditGroup);else if(toggle){const key=toggle.dataset.coachToggleGroup;if(coachExpandedGroups.has(key))coachExpandedGroups.delete(key);else coachExpandedGroups.add(key);renderCoachReview();focusCoachToggle(key)}else if(edit)coachEdit(edit.dataset.coachEdit,false);else if(del)coachEdit(del.dataset.coachDelete,true)});}
$('coachPlayerSearch')?.addEventListener('input',renderCoachReview);$('coachJerseySearch')?.addEventListener('input',renderCoachReview);
for(const id of ['coachPlayer','coachStartDate','coachEndDate','coachCategory'])$(id)?.addEventListener('change',renderCoachReview);
if($('coachClear')&&$('coachPlayer')&&$('coachStartDate')&&$('coachCategory')){$('coachClear').onclick=()=>{if($('coachPlayerSearch'))$('coachPlayerSearch').value='';if($('coachJerseySearch'))$('coachJerseySearch').value='';$('coachPlayer').value='';$('coachStartDate').value='';$('coachEndDate').value='';$('coachCategory').value='';renderCoachReview()};}
if($('coachExport')&&$('export')){$('coachExport').onclick=()=>$('export').click();}
if($('coachImport')){$('coachImport').addEventListener('change',async e=>{const f=e.target.files?.[0];if(!f)return;try{const incoming=JSON.parse(await f.text());if(!Array.isArray(incoming.players)||!Array.isArray(incoming.shooting))throw Error('Not a recognized basketball backup');if(!confirm('Import this basketball backup into this browser? Existing local records will be replaced.'))return;state=normalizeState(incoming);if(typeof window.ptCloudResync==='function')window.ptCloudResync();save();toast('Backup imported. Athlete and drill filters restored.')}catch(err){alert('Could not import backup: '+err.message)}finally{e.target.value=''}});}
for(const button of document.querySelectorAll('[data-lb-source]'))button.addEventListener('click',()=>{leaderboardSource=button.dataset.lbSource;renderLeaderboards()});
for(const id of ['lbScope','lbCategory','lbMetric','lbMin'])$(id)?.addEventListener('change',()=>renderLeaderboards());
if($('lbMin')){$('lbMin').addEventListener('change',()=>renderLeaderboards());}

for(const id of ['athleteDate'])if($(id))$(id).value=today();
if($('coach')){const query=new URLSearchParams(location.search);$('coachPlayer').value=query.get('player')||'';$('coachStartDate').value=query.get('start')||query.get('date')||'';$('coachEndDate').value=query.get('end')||query.get('date')||'';syncFilterSelect('coachCategory',getDrillTypes());const drill=query.get('drill')||'';$('coachCategory').value=drill.startsWith('Custom: ')?'Custom Drill':drill;}
for(const id of ['lbStartDate','lbEndDate'])$(id)?.addEventListener('change',()=>{$('lbScope').value='range';renderLeaderboards()});
// An empty leaderboard wall collapses to one card that points at data entry; date fields show only for Date Range.
function syncLeaderboardEmptyState(wallId,emptyId,alsoHide){
 const wall=$(wallId),empty=$(emptyId);if(!wall||!empty)return;
 const filtered=[...wall.querySelectorAll('.lb-note,.lb-empty')].some(note=>/minimum/i.test(note.textContent));
 const hasData=!!wall.querySelector('table')||filtered;
 wall.hidden=!hasData;empty.hidden=hasData;
 const heading=wall.previousElementSibling;if(heading&&heading.tagName==='H3')heading.hidden=!hasData;
 for(const id of alsoHide){const node=$(id);if(node)node.hidden=!hasData}
}
function watchLeaderboardWall(wallId,emptyId,alsoHide=[]){
 if(!$(wallId)||!$(emptyId))return;
 const sync=()=>syncLeaderboardEmptyState(wallId,emptyId,alsoHide);
 new MutationObserver(sync).observe($(wallId),{childList:true});sync();
}
function syncDateRangeFields(prefix){
 const scope=$(prefix+'Scope');if(!scope)return;const range=scope.value==='range';
 for(const id of [prefix+'StartDate',prefix+'EndDate']){const label=$(id)?.closest('label');if(label)label.hidden=!range}
}
for(const prefix of ['lb','other']){const scope=$(prefix+'Scope');if(!scope)continue;scope.addEventListener('change',()=>syncDateRangeFields(prefix));syncDateRangeFields(prefix)}
watchLeaderboardWall('lbWall','lbEmptyState',['lbSummary','lbChampions']);
watchLeaderboardWall('otherWall','otherEmptyState',['otherSummary']);
window.addEventListener('storage',event=>{if(event.key!==KEY||!event.newValue)return;try{const next=JSON.parse(event.newValue);if(Array.isArray(next.players)&&Array.isArray(next.shooting)){state=normalizeState(next);if(typeof window.ptCloudResync==='function')window.ptCloudResync();render()}}catch{}});
window.addEventListener('pageshow',event=>{if(event.persisted){try{state=normalizeState(readStoredState()||state);if(typeof window.ptCloudResync==='function')window.ptCloudResync();render()}catch{}}});
render();
