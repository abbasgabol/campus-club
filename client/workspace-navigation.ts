export const workspaceNavigation = [
  ['home', 'home', 'Home'],
  ['discover', 'search', 'Discover'],
  ['connections', 'connections', 'Connections'],
  ['collaborate', 'collaborate', 'Collaborate'],
  ['teams', 'teams', 'Team rooms'],
  ['projects', 'projects', 'Projects'],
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
};

export function workspaceViewLabel(view: string) {
  return workspaceViewLabels[view] || 'Member profile';
}
