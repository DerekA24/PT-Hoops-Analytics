// Run with: deno test supabase/functions/pt-hub/live-event-edit_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { buildLiveEventPatch, liveEventEditFailure, liveEventLabel, liveEventRev, parseLiveEventEdit } from "./live-event-edit.ts";

const S="aaaaaaaa-0000-4000-8000-000000000001",G="bbbbbbbb-0000-4000-8000-000000000001",E="cccccccc-0000-4000-8000-000000000001";
const P1="11111111-1111-4111-8111-000000000001",P2="11111111-1111-4111-8111-000000000002";
const O1="opponent-22222222-2222-4222-8222-000000000001",O2="opponent-22222222-2222-4222-8222-000000000002";
const base={scheduleId:S,gameId:G,eventId:E,expectedRev:0};
const stored={id:E,playerId:P1,playerName:"Alpha One",team:"pt",type:"TWO_M",label:"2pt Make",x:250,y:120,fastBreak:false,inPaint:true,recordedAt:"2026-12-05T19:00:00.000Z",source:"live-game"};
const errorOf=(r:{ok:boolean;error?:string})=>r.ok?"":r.error;

Deno.test("parse accepts an edit and a removal", ()=>{
 const edit=parseLiveEventEdit({...base,patch:{type:"TWO_X",x:30,y:40,fastBreak:false}});
 assertEquals(edit.ok&&edit.value,{...base,remove:false,patch:{type:"TWO_X",x:30,y:40,fastBreak:false}});
 const removal=parseLiveEventEdit({...base,expectedRev:3,delete:true,patch:{type:"nonsense"}});
 assertEquals(removal.ok&&removal.value,{...base,expectedRev:3,remove:true,patch:{}});
 const synonym=parseLiveEventEdit({...base,remove:true});
 assertEquals(synonym.ok&&synonym.value.remove,true);
});

Deno.test("parse refuses malformed requests", ()=>{
 const cases:[Record<string,unknown>,string][]=[
  [{...base,scheduleId:"x",patch:{type:"TWO_X"}},"Invalid Live Game entry edit"],
  [{...base,expectedRev:-1,patch:{type:"TWO_X"}},"Invalid entry revision"],
  [{...base,expectedRev:1.5,patch:{type:"TWO_X"}},"Invalid entry revision"],
  [{...base,expectedRev:"0",patch:{type:"TWO_X"}},"Invalid entry revision"],
  [{...base,delete:"yes"},"Invalid Live Game entry edit"],
  [{...base},"Choose what to change in this entry"],
  [{...base,patch:{}},"Choose what to change in this entry"],
  [{...base,patch:{team:"opponent"}},"Invalid Live Game entry edit"],
  [{...base,patch:{recordedAt:"2020-01-01T00:00:00Z"}},"Invalid Live Game entry edit"],
  [{...base,patch:{rev:9}},"Invalid Live Game entry edit"],
  [{...base,patch:{type:"RESET_SCORE"}},"Unsupported entry type"],
  [{...base,patch:{playerId:"not-a-player"}},"Invalid player"],
  [{...base,patch:{x:5,y:40}},"Invalid court location"],
  [{...base,patch:{x:40}},"Invalid court location"],
  [{...base,patch:{x:40.5,y:40}},"Invalid court location"],
  [{...base,patch:{fastBreak:"true"}},"Invalid Live Game entry edit"],
 ];
 for(const [body,error] of cases)assertEquals(errorOf(parseLiveEventEdit(body)),error,JSON.stringify(body));
});

Deno.test("build derives the label and clears flags that do not apply", ()=>{
 const none=new Map<string,string>();
 assertEquals(buildLiveEventPatch(stored,{type:"TWO_X"},none),{ok:true,value:{type:"TWO_X",label:"2pt Miss",x:250,y:120,fastBreak:false,inPaint:false}});
 assertEquals(buildLiveEventPatch(stored,{fastBreak:true},none),{ok:true,value:{type:"TWO_M",label:"Fast Break 2",x:250,y:120,fastBreak:true,inPaint:true}});
 assertEquals(buildLiveEventPatch(stored,{type:"THREE_M",fastBreak:true,inPaint:true,x:30,y:40},none),{ok:true,value:{type:"THREE_M",label:"Fast Break 3",x:30,y:40,fastBreak:true,inPaint:false}});
 assertEquals(buildLiveEventPatch(stored,{type:"AST",fastBreak:true,inPaint:true},none),{ok:true,value:{type:"AST",label:"AST",x:250,y:120,fastBreak:false,inPaint:false}});
 assertEquals(buildLiveEventPatch(stored,{type:"FT_M",fastBreak:true},none),{ok:true,value:{type:"FT_M",label:"Free Throw Make",x:250,y:120,fastBreak:false,inPaint:false}});
 assertEquals(liveEventLabel("OREB",false),"ORB");
});

Deno.test("build only moves an entry to a player on the same team", ()=>{
 const pt=new Map([[P2,"Bravo Two"]]),opponents=new Map([[O2,"Opp Two"]]);
 assertEquals(buildLiveEventPatch(stored,{playerId:P2},pt),{ok:true,value:{type:"TWO_M",label:"2pt Make",x:250,y:120,fastBreak:false,inPaint:true,playerId:P2,playerName:"Bravo Two"}});
 assertEquals(errorOf(buildLiveEventPatch(stored,{playerId:O2},opponents)),"Choose a player from the same team");
 assertEquals(errorOf(buildLiveEventPatch(stored,{playerId:"11111111-1111-4111-8111-000000000009"},pt)),"Choose a player from the same team");
 const opponentEvent={...stored,team:"opponent",playerId:O1};
 assertEquals(errorOf(buildLiveEventPatch(opponentEvent,{playerId:P2},pt)),"Choose a player from the same team");
 const moved=buildLiveEventPatch(opponentEvent,{playerId:O2},opponents);
 assertEquals(moved.ok&&[moved.value.playerId,moved.value.playerName],[O2,"Opp Two"]);
 const same=buildLiveEventPatch(stored,{playerId:P1,type:"TWO_X"},new Map());
 assertEquals(same.ok&&"playerId" in same.value,false);
});

Deno.test("moving an entry onto a removed opponent says the player was removed", ()=>{
 const opponentEvent={...stored,team:"opponent",playerId:O1},removed=new Set([O2]);
 assertEquals(errorOf(buildLiveEventPatch(opponentEvent,{playerId:O2},new Map(),removed)),"That opponent was removed from the roster. Pick another player.");
 assertEquals(errorOf(buildLiveEventPatch(opponentEvent,{playerId:"opponent-22222222-2222-4222-8222-000000000009"},new Map(),removed)),"Choose a player from the same team");
 assertEquals(errorOf(buildLiveEventPatch(stored,{playerId:O2},new Map(),removed)),"Choose a player from the same team");
 assertEquals(liveEventEditFailure("P0001: PTHUB_OPPONENT_REMOVED"),{status:409,error:"That opponent was removed from the roster. Pick another player."});
});

Deno.test("revisions outside the accepted range count as 0, like the database", ()=>{
 for(const rev of [1e20,-3,2.5,"7",1_000_001])assertEquals(liveEventRev({rev}),0,String(rev));
 assertEquals(liveEventRev({rev:1_000_000}),1_000_000);
 assertEquals(liveEventRev({rev:4}),4);
});

Deno.test("build refuses entries that are not editable", ()=>{
 assertEquals(errorOf(buildLiveEventPatch({...stored,type:"RESET_SCORE"},{type:"TWO_M"},new Map())),"This entry cannot be edited");
 assertEquals(errorOf(buildLiveEventPatch({...stored,team:"red"},{type:"TWO_M"},new Map())),"This entry cannot be edited");
 assertEquals(errorOf(buildLiveEventPatch({...stored,x:2},{type:"TWO_X"},new Map())),"Invalid court location");
});

Deno.test("database errors map to coach-facing replies", ()=>{
 assertEquals(liveEventEditFailure('P0001: PTHUB_ENTRY_CHANGED'),{status:409,error:"This entry changed on another device. Reload the entries and try again."});
 assertEquals(liveEventEditFailure('PTHUB_ENTRY_GONE'),{status:409,error:"This entry was already removed."});
 assertEquals(liveEventEditFailure('Invalid Live Game entry edit').status,400);
 assertEquals(liveEventEditFailure('connection reset').status,500);
});
