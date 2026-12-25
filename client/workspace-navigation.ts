export const workspaceNavigation = [
  ['home', 'home', 'Home'],
  ['discover', 'search', 'Discover'],
  ['connections', 'connections', 'Connections'],
  ['collaborate', 'collaborate', 'Collaborate'],
  ['teams', 'teams', 'Team rooms'],
  ['projects', 'projects', 'Projects'],
  ['saved', 'bookmark', 'Saved'],
  ['communities', 'spaces', 'Spaces'],
  ['mentorship', 'mentorship', 'Mentorship'],
  ['events', 'events', 'Events'],
  ['messages', 'messages', 'Messages'],
  ['notifications', 'activity', 'Activity'],
  ['settings', 'settings', 'Settings'],
] as const;

export const workspaceViewLabels: Record<string, string> = {
  ...Object.fromEntries(workspaceNavigation.map(([view, , label]) => [view, label])),
  profile: 'Your profile',
  admin: 'Administration',
  search: 'Search',
  experience: 'Experience',
  post: 'Post',
};

export function workspaceViewLabel(view: string) {
  if (view.startsWith('post:')) return workspaceViewLabels.post;
  if (view.startsWith('space:')) return workspaceViewLabels.communities;
  if (view.startsWith('follow-list:')) return 'Connections';
  return workspaceViewLabels[view] || 'Member profile';
}
