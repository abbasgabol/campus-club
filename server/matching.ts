export interface MatchProfile {
  skills: string[]; interests: string[]; looking_for: string[]; availability: number; institution_name?: string;
}
/** Deterministic, explainable compatibility. Does not use private email, gender, or prestige. */
export function matchPeople(viewer: MatchProfile, candidate: MatchProfile) {
  const common = (a: string[], b: string[]) => [...new Set(a)].filter(x => b.includes(x));
  const interests = common(viewer.interests, candidate.interests);
  const helpsYou = common(viewer.looking_for, candidate.skills);
  const helpsThem = common(candidate.looking_for, viewer.skills);
  const availability = viewer.availability > 0 && candidate.availability > 0
    ? Math.min(viewer.availability, candidate.availability) / Math.max(viewer.availability, candidate.availability) : 0;
  const differentCampus = Boolean(viewer.institution_name && candidate.institution_name && viewer.institution_name !== candidate.institution_name);
  const score = Math.min(40, interests.length * 10) + Math.min(35, (helpsYou.length + helpsThem.length) * 12) + Math.round(availability * 20) + (differentCampus ? 5 : 0);
  const reasons: string[] = [];
  if (interests.length) reasons.push(`You both like ${interests.slice(0, 2).join(' and ')}`);
  if (helpsYou.length) reasons.push(`Brings ${helpsYou.slice(0, 2).join(' and ')} to your team`);
  if (helpsThem.length) reasons.push(`Your ${helpsThem[0]} skills could help`);
  if (availability >= 0.7) reasons.push('Similar time to collaborate');
  if (differentCampus) reasons.push('A connection beyond your campus');
  return { matchScore: score, matchReasons: reasons.length ? reasons.slice(0, 3) : ['A new perspective to explore'] };
}
