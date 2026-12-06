// Live Game entry helpers: which entries this device recorded, what Undo removes, and how a coach edit is described and checked.
// Pure functions only (storage is passed in), so tests can load this file in node:vm.
((root)=>{
 'use strict';
 const OWN_KEY='pt-live-own-events-v1',OWN_CAP=500;
 // Same names as the Quick Stats buttons and the server's stored labels, so an entry keeps its name from the tap to the edit.
 const TYPES=[['TWO_M','2pt Make'],['TWO_X','2pt Miss'],['THREE_M','3pt Make'],['THREE_X','3pt Miss'],['FT_M','Free Throw Make'],['FT_X','Free Throw Miss'],['DRAW_FOUL','Draw Foul'],['OREB','ORB'],['DREB','DRB'],['STL','STL'],['AST','AST'],['TO','TO'],['BLK','BLK'],['FOUL','Foul']];
 const TYPE_LABELS=new Map(TYPES);
 const SCORING={TWO_M:2,THREE_M:3,FT_M:1};
 const FAST_BREAK_TYPES=new Set(['TWO_M','THREE_M']);
 const PAINT_ZONES=new Set(['rim','floaters']);
 const points=type=>SCORING[type]||0;
 const isShot=type=>/^(TWO|THREE)_[MX]$/.test(String(type||''));
 const isEdited=event=>Number(event?.rev)>0||!!event?.editedAt;
 const FAST_BREAK_LABELS={TWO_M:'Fast Break 2',THREE_M:'Fast Break 3'};
 const typeLabel=(type,fastBreak=false)=>fastBreak&&FAST_BREAK_LABELS[type]?FAST_BREAK_LABELS[type]:TYPE_LABELS.get(type)||String(type||'Entry');
 // Own-entry map: {gameId:[eventId,...]} in the order this device recorded them.
 function cleanOwn(raw){
  const out={};if(!raw||typeof raw!=='object'||Array.isArray(raw))return out;
  for(const [gameId,ids] of Object.entries(raw))if(typeof gameId==='string'&&Array.isArray(ids)){const list=[...new Set(ids.filter(id=>typeof id==='string'&&id))].slice(-OWN_CAP);if(list.length)out[gameId]=list}
  return out;
 }
 function readOwn(storage){try{return cleanOwn(JSON.parse(storage?.getItem(OWN_KEY)||'null'))}catch{return {}}}
 function writeOwn(storage,map){try{storage.setItem(OWN_KEY,JSON.stringify(cleanOwn(map)));return true}catch{return false}}
 const ownIds=(map,gameId)=>Array.isArray(map?.[gameId])?map[gameId]:[];
 function addOwn(map,gameId,eventId){
  if(!gameId||!eventId)return {...map};
  const list=[...ownIds(map,gameId).filter(id=>id!==eventId),eventId].slice(-OWN_CAP);
  return {...map,[gameId]:list};
 }
 function moveOwn(map,fromId,toId){
  if(!fromId||!toId||fromId===toId||!ownIds(map,fromId).length)return {...map};
  const {[fromId]:moved,...rest}=map;
  return {...rest,[toId]:[...new Set([...ownIds(map,toId),...moved])].slice(-OWN_CAP)};
 }
 const rekey=(storage,fromId,toId)=>{const map=readOwn(storage),next=moveOwn(map,fromId,toId);if(next[toId]!==map[toId])writeOwn(storage,next);return next};
 const remember=(storage,gameId,eventId)=>writeOwn(storage,addOwn(readOwn(storage),gameId,eventId));
 // Undo removes the newest entry this device recorded that is still in the game, never another device's entry.
 function undoTarget(events,own){
  const byId=new Map((Array.isArray(events)?events:[]).filter(event=>event?.id).map(event=>[event.id,event]));
  for(let i=(own||[]).length-1;i>=0;i--)if(byId.has(own[i]))return byId.get(own[i]);
  return null;
 }
 // Score change caused by an edit (or a delete) of one entry, for the entry's own team.
 function pointsDelta(event,patch=null,remove=false){
  const before=points(event?.type),after=remove?0:points(patch?.type??event?.type),delta=after-before;
  return event?.team==='opponent'?{pt:0,opponent:delta}:{pt:delta,opponent:0};
 }
 // Builds the minimal patch for the server from the edit form. court supplies zoneAt(x,y) and matchesZone(type,zone).
 function buildPatch(event,form,court){
  if(!event?.id)return {error:'This entry is no longer in the game. Reload the entries and try again.'};
  const type=String(form?.type||''),playerId=String(form?.playerId||'');
  if(!TYPE_LABELS.has(type))return {error:'Choose a stat type.'};
  if(!playerId)return {error:'Choose a player.'};
  const x=Number(form?.x),y=Number(form?.y);
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<12||x>488||y<12||y>458)return {error:'The court spot is off the court. Use the court dot to set a new spot.'};
  const zone=court?.zoneAt?court.zoneAt(x,y):'';
  if(isShot(type)&&court?.matchesZone&&!court.matchesZone(type,zone)){const three=/^THREE_/.test(type);return {error:`That spot is ${three?'inside':'beyond'} the 3-point line. Move the court dot and choose Use court dot, or pick a ${three?'2-point':'3-point'} stat.`}}
  const next={playerId,type,x,y,fastBreak:FAST_BREAK_TYPES.has(type)&&form?.fastBreak===true,inPaint:type==='TWO_M'&&PAINT_ZONES.has(zone)};
  const current={playerId:event.playerId,type:event.type,x:event.x,y:event.y,fastBreak:event.fastBreak===true,inPaint:event.inPaint===true};
  const patch={};for(const key of Object.keys(next))if(next[key]!==current[key])patch[key]=next[key];
  // The server only accepts a spot as a full x,y pair, so a one-axis move still sends both coordinates.
  if(patch.x!==undefined||patch.y!==undefined){patch.x=next.x;patch.y=next.y}
  // The server keeps fast-break and paint flags in step with the type, so send them whenever the type or spot moves.
  if(patch.type!==undefined||patch.x!==undefined||patch.y!==undefined){patch.fastBreak=next.fastBreak;patch.inPaint=next.inPaint}
  if(!Object.keys(patch).length)return {error:'Nothing changed. Edit a field, or choose Cancel.'};
  return {patch};
 }
 const byNewest=(a,b)=>String(b?.recordedAt||'').localeCompare(String(a?.recordedAt||''))||String(b?.id||'').localeCompare(String(a?.id||''));
 function listEntries(events,team='all'){
  return (Array.isArray(events)?events:[]).filter(event=>event?.id&&event.type!=='RESET_SCORE'&&event.type!=='RESET_ROSTER'&&(team==='all'||(event.team==='opponent'?'opponent':'pt')===team)).slice().sort(byNewest);
 }
 function describe(event,{playerName='',teamName=''}={}){
  return [typeLabel(event?.type,event?.fastBreak===true),playerName||event?.playerName||'Player',teamName].filter(Boolean).join(' · ');
 }
 // After the list redraws, focus goes back to the same entry's Edit button. If that entry left the list, the row now at its old position takes focus, and null means use a fixed control.
 function focusAfterRedraw(ids,focusedId,focusedIndex=-1){
  const list=(Array.isArray(ids)?ids:[]).filter(id=>typeof id==='string'&&id);
  if(!list.length)return null;
  if(focusedId&&list.includes(focusedId))return focusedId;
  const index=Number.isInteger(focusedIndex)?Math.min(Math.max(focusedIndex,0),list.length-1):0;
  return list[index];
 }
 root.PTLiveGameEntries={OWN_KEY,OWN_CAP,TYPES,FAST_BREAK_TYPES,points,isShot,isEdited,typeLabel,readOwn,writeOwn,ownIds,addOwn,moveOwn,rekey,remember,undoTarget,pointsDelta,buildPatch,listEntries,describe,focusAfterRedraw};
})(typeof window==='undefined'?globalThis:window);
