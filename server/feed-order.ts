export function sortFeedEntries<T extends {created_at:string;_repost?:{created_at:string}}>(entries:T[]):T[] {
  return [...entries].sort((a,b)=>(b._repost?.created_at||b.created_at).localeCompare(a._repost?.created_at||a.created_at));
}
