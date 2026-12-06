// Pure helpers for the anonymous Live Game sync. No I/O.

export interface SyncFailure{status:number;error:string}
// Maps a database error raised by pt_hub_merge_live_game to the reply the Live Game page shows.
// Limits are 4xx so the page stops retrying a request that can never succeed.
export function liveSyncFailure(message:string):SyncFailure{
 if(message.includes("Live Game has too many events"))return {status:400,error:"This game already has 2000 entries, the most one game can hold."};
 if(message.includes("Schedule is too large"))return {status:413,error:"The shared schedule is full, so this game could not be saved. Ask a coach to check the schedule."};
 if(message.includes("Game is not on the shared schedule"))return {status:404,error:"Game is not on the shared schedule"};
 if(message.includes("Game record does not match the scheduled game"))return {status:409,error:"Game record does not match the scheduled game"};
 return {status:500,error:"Live Game could not be saved"};
}
