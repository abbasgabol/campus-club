export function memberProfileHref(username?: string): string | null {
  return username ? '#member:' + encodeURIComponent(username) : null;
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
