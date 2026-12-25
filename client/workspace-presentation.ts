export function memberProfileHref(username?: string): string | null {
  return username ? '#member:' + encodeURIComponent(username) : null;
}

export async function optimisticChange<T>(apply: () => void, request: () => Promise<T>, rollback: () => void): Promise<T> {
  apply();
  try {
    return await request();
  } catch (error) {
    rollback();
    throw error;
  }
}

export function groupThreadComments<T extends {id:string;parentId?:string|null}>(comments:T[]) {
  const roots=comments.filter(comment=>!comment.parentId);
  const ids=new Set(roots.map(comment=>comment.id));
  const groups=roots.map(comment=>({comment,replies:comments.filter(reply=>reply.parentId===comment.id)}));
  for(const comment of comments) if(comment.parentId&&!ids.has(comment.parentId)) groups.push({comment,replies:[]});
  return groups;
}

export function pollPercentages(options:string[], counts:Record<string,number> = {}) {
  const total=options.reduce((sum,option)=>sum+(counts[option]||0),0);
  return options.map(option=>({option,count:counts[option]||0,percent:total?Math.round((counts[option]||0)*100/total):0}));
}

export type SearchCategory = 'people' | 'communities' | 'projects' | 'posts' | 'requests' | 'events';

export function notificationDestination(type: unknown, id: unknown): string {
  if (typeof id !== 'string' || !id) return '#notifications';
  const key = encodeURIComponent(id);
  if (type === 'post') return '#post:' + key;
  if (type === 'conversation') return '#messages:' + key;
  if (type === 'request') return '#collaborate:' + key;
  if (type === 'pitch') return '#collaborate:pitch:' + key;
  if (type === 'connection') return '#connections';
  return '#notifications';
}

export function searchResultDetails(category: SearchCategory, item: Record<string, unknown>) {
  const destinations: Record<SearchCategory, string> = {
    people: '#connections', communities: '#communities', projects: '#projects',
    posts: '#home', requests: '#collaborate', events: '#events',
  };
  return {
    title: String(item.title || item.name || (category === 'posts' ? 'Community post' : 'Result')),
    description: String(item.description || item.tagline || item.idea || item.body || ''),
    destination: destinations[category],
  };
}

export function friendlyTime(value: string, now = Date.now()): string {
  const date = new Date(value);
  const elapsed = now - date.getTime();
  if (!Number.isFinite(elapsed)) return 'time unavailable';
  const minutes = Math.max(0, Math.floor(elapsed / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} d ago`;
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}
