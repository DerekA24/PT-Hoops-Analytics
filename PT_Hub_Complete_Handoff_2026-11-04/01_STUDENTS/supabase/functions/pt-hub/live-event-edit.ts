// Pure validation for coach edits of a single Live Game entry. No I/O: index.ts loads the
// stored entry and the roster, and this file decides what the database is asked to change.
export const LIVE_EVENT_LABELS:Readonly<Record<string,string>>={TWO_M:"2pt Make",TWO_X:"2pt Miss",THREE_M:"3pt Make",THREE_X:"3pt Miss",FT_M:"Free Throw Make",FT_X:"Free Throw Miss",DRAW_FOUL:"Draw Foul",OREB:"ORB",DREB:"DRB",STL:"STL",AST:"AST",TO:"TO",BLK:"BLK",FOUL:"Foul"};
export const LIVE_EVENT_TYPES:ReadonlySet<string>=new Set(Object.keys(LIVE_EVENT_LABELS));
const FAST_BREAK_TYPES=new Set(["TWO_M","THREE_M"]),PAINT_TYPES=new Set(["TWO_M"]);
const PATCH_KEYS=new Set(["playerId","type","x","y","fastBreak","inPaint"]);
const MAX_REV=1_000_000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OPPONENT_PLAYER_ID=/^opponent-[0-9a-f-]{36}$/i;
const courtPoint=(x:unknown,y:unknown)=>Number.isInteger(x)&&(x as number)>=12&&(x as number)<=488&&Number.isInteger(y)&&(y as number)>=12&&(y as number)<=458;
const record=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};

export interface LiveEventPatchInput{playerId?:string;type?:string;x?:number;y?:number;fastBreak?:boolean;inPaint?:boolean}
export interface LiveEventEditRequest{scheduleId:string;gameId:string;eventId:string;expectedRev:number;remove:boolean;patch:LiveEventPatchInput}
export interface LiveEventPatch{type:string;label:string;x:number;y:number;fastBreak:boolean;inPaint:boolean;playerId?:string;playerName?:string}
export type Result<T>={ok:true;value:T}|{ok:false;error:string};
const fail=<T>(error:string):Result<T>=>({ok:false,error});
export const OPPONENT_REMOVED_ERROR="That opponent was removed from the roster. Pick another player.";

// Matches pt_hub_live_event_rev: a whole number from 0 to MAX_REV, otherwise 0.
export const liveEventRev=(event:Record<string,unknown>):number=>Number.isInteger(event.rev)&&Number(event.rev)>=0&&Number(event.rev)<=MAX_REV?Number(event.rev):0;
export const liveEventLabel=(type:string,fastBreak:boolean):string=>fastBreak&&type==="TWO_M"?"Fast Break 2":fastBreak&&type==="THREE_M"?"Fast Break 3":LIVE_EVENT_LABELS[type]||type;
export const editableLiveEvent=(event:Record<string,unknown>):boolean=>(event.team==="pt"||event.team==="opponent")&&LIVE_EVENT_TYPES.has(String(event.type));

// Request body: {scheduleId, gameId, eventId, expectedRev, delete?, patch?}. `remove` is accepted as a synonym of `delete`.
export function parseLiveEventEdit(body:Record<string,unknown>):Result<LiveEventEditRequest>{
 const scheduleId=typeof body.scheduleId==="string"?body.scheduleId:"",gameId=typeof body.gameId==="string"?body.gameId:"",eventId=typeof body.eventId==="string"?body.eventId:"";
 if(!uuid.test(scheduleId)||!uuid.test(gameId)||!uuid.test(eventId))return fail("Invalid Live Game entry edit");
 if(!Number.isInteger(body.expectedRev)||Number(body.expectedRev)<0||Number(body.expectedRev)>MAX_REV)return fail("Invalid entry revision");
 for(const key of ["delete","remove"])if(body[key]!==undefined&&typeof body[key]!=="boolean")return fail("Invalid Live Game entry edit");
 const remove=body.delete===true||body.remove===true;
 if(remove)return {ok:true,value:{scheduleId,gameId,eventId,expectedRev:Number(body.expectedRev),remove,patch:{}}};
 if(!body.patch||typeof body.patch!=="object"||Array.isArray(body.patch))return fail("Choose what to change in this entry");
 const raw=body.patch as Record<string,unknown>,keys=Object.keys(raw);
 if(!keys.length)return fail("Choose what to change in this entry");
 if(keys.some(key=>!PATCH_KEYS.has(key)))return fail("Invalid Live Game entry edit");
 const patch:LiveEventPatchInput={};
 if(raw.playerId!==undefined){if(typeof raw.playerId!=="string"||!(uuid.test(raw.playerId)||OPPONENT_PLAYER_ID.test(raw.playerId)))return fail("Invalid player");patch.playerId=raw.playerId}
 if(raw.type!==undefined){if(typeof raw.type!=="string"||!LIVE_EVENT_TYPES.has(raw.type))return fail("Unsupported entry type");patch.type=raw.type}
 if(raw.x!==undefined||raw.y!==undefined){if(!courtPoint(raw.x,raw.y))return fail("Invalid court location");patch.x=raw.x as number;patch.y=raw.y as number}
 for(const key of ["fastBreak","inPaint"] as const)if(raw[key]!==undefined){if(typeof raw[key]!=="boolean")return fail("Invalid Live Game entry edit");patch[key]=raw[key] as boolean}
 return {ok:true,value:{scheduleId,gameId,eventId,expectedRev:Number(body.expectedRev),remove,patch}};
}

// Builds the full patch sent to pt_hub_edit_live_game_event. `teamPlayers` maps the ids of players
// on the stored entry's team to display names; a new player must come from that map.
// `removedPlayers` holds opponents removed from the stored roster, which get their own reply.
export function buildLiveEventPatch(stored:Record<string,unknown>,input:LiveEventPatchInput,teamPlayers:ReadonlyMap<string,string>,removedPlayers:ReadonlySet<string>=new Set()):Result<LiveEventPatch>{
 const event=record(stored);
 if(!editableLiveEvent(event))return fail("This entry cannot be edited");
 const type=input.type??String(event.type);
 if(!LIVE_EVENT_TYPES.has(type))return fail("Unsupported entry type");
 const x=input.x??event.x,y=input.y??event.y;
 if(!courtPoint(x,y))return fail("Invalid court location");
 const fastBreak=FAST_BREAK_TYPES.has(type)&&(input.fastBreak??event.fastBreak===true);
 const inPaint=PAINT_TYPES.has(type)&&(input.inPaint??event.inPaint===true);
 const patch:LiveEventPatch={type,label:liveEventLabel(type,fastBreak),x:x as number,y:y as number,fastBreak,inPaint};
 if(input.playerId!==undefined&&input.playerId!==event.playerId){
  const sameTeamFormat=event.team==="pt"?uuid.test(input.playerId):OPPONENT_PLAYER_ID.test(input.playerId);
  const name=teamPlayers.get(input.playerId);
  if(event.team==="opponent"&&sameTeamFormat&&name===undefined&&removedPlayers.has(input.playerId))return fail(OPPONENT_REMOVED_ERROR);
  if(!sameTeamFormat||name===undefined)return fail("Choose a player from the same team");
  patch.playerId=input.playerId;patch.playerName=name;
 }
 return {ok:true,value:patch};
}

export interface EditFailure{status:number;error:string}
// Maps a database error raised by the edit function to the reply the coach sees.
export function liveEventEditFailure(message:string):EditFailure{
 if(message.includes("PTHUB_ENTRY_CHANGED"))return {status:409,error:"This entry changed on another device. Reload the entries and try again."};
 if(message.includes("PTHUB_ENTRY_GONE"))return {status:409,error:"This entry was already removed."};
 if(message.includes("PTHUB_OPPONENT_REMOVED"))return {status:409,error:OPPONENT_REMOVED_ERROR};
 if(message.includes("Invalid Live Game entry edit"))return {status:400,error:"This entry cannot be edited"};
 return {status:500,error:"Live Game entry could not be saved"};
}
