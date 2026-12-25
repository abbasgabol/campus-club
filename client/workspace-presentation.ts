export function memberProfileHref(username?: string): string | null {
  return username ? '#member:' + encodeURIComponent(username) : null;
}

export type SearchCategory = 'people' | 'communities' | 'projects' | 'posts' | 'requests' | 'events';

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
