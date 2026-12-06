// Run with: deno test supabase/functions/pt-hub/live-sync_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { liveSyncFailure } from "./live-sync.ts";

Deno.test("merge errors map to replies the page can act on", ()=>{
 assertEquals(liveSyncFailure("Live Game has too many events").status,400);
 assertEquals(liveSyncFailure("Schedule is too large").status,413);
 assertEquals(liveSyncFailure("Game is not on the shared schedule").status,404);
 assertEquals(liveSyncFailure("Game record does not match the scheduled game").status,409);
 assertEquals(liveSyncFailure("connection reset"),{status:500,error:"Live Game could not be saved"});
});

Deno.test("removed limits are no longer reported as refusals", ()=>{
 // The merge stores removals only for what the stored game holds, so it never raises these.
 for(const code of ["PTHUB_TOO_MANY_OPPONENTS","PTHUB_TOO_MANY_REMOVALS"])assertEquals(liveSyncFailure(code).status,500);
});
