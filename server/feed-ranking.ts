type Candidate = { id: string; author_id: string; created_at: string };
type ProfileSignals = { skills?: string[] | null; interests?: string[] | null };
type Signals = {
  viewer: ProfileSignals;
  authors: Map<string, ProfileSignals>;
  followed: Set<string>;
  openCallOwners: Set<string>;
  now: number;
};

export function rankForYou<T extends Candidate>(posts: T[], signals: Signals) {
  const normalize = (values?: string[] | null) => new Set((values || []).map(v => v.trim().toLowerCase()).filter(Boolean));
  const skills = normalize(signals.viewer.skills), interests = normalize(signals.viewer.interests);
  return posts.map(post => {
    const ageDays = Math.max(0, (signals.now - (Date.parse(post.created_at) || 0)) / 86400000);
    const author = signals.authors.get(post.author_id);
    const sharedSkills = [...normalize(author?.skills)].filter(s => skills.has(s)).length;
    const sharedInterests = [...normalize(author?.interests)].filter(s => interests.has(s)).length;
    const reasons: string[] = [];
    let score = 4 / (1 + ageDays / 3);
    if (signals.followed.has(post.author_id)) { score += 3; reasons.push('you follow this member'); }
    if (sharedSkills) { score += Math.min(sharedSkills, 3) * 1.2; reasons.push('shared skills'); }
    if (sharedInterests) { score += Math.min(sharedInterests, 3); reasons.push('shared interests'); }
    if (signals.openCallOwners.has(post.author_id)) { score += 1; reasons.push('author has an open teammate call'); }
    if (ageDays <= 3) reasons.push('recent update');
    return { ...post, _score: score, _reasons: reasons.length ? reasons : ['recent activity'] };
  }).sort((a, b) => b._score - a._score || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}
