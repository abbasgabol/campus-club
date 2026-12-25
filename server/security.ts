import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export function institutionalDomain(email: string): string | null {
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return null;
  const domain = parsed.data.split('@')[1];
  return domain.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+edu(?:\.[a-z]{2})?$/.test(domain) ? domain : null;
}
export const passwordSchema = z.string().min(12, 'Use at least 12 characters.').max(128);
const labels = z.array(z.string().trim().min(1).max(32)).max(12).transform(values =>
  [...new Set(values.map(value => value.toLowerCase()))]);
export const profileSchema = z.object({
  avatarKey: z.string().regex(/^Memoji-(?:0[1-9]|1\d|2[0-6])\.png$/).optional(),
  name: z.string().trim().min(2).max(80),
  username: z.string().trim().regex(/^[a-zA-Z0-9_]{3,24}$/),
  role: z.enum(['developer', 'designer', 'marketer', 'entrepreneur', 'exploring']),
  headline: z.string().trim().max(100), bio: z.string().trim().max(600),
  skills: labels, interests: labels, lookingFor: labels,
  availability: z.number().int().min(0).max(40), discoverable: z.boolean(),
  university: z.string().trim().max(180), degree: z.string().trim().max(120),
  graduationYear: z.number().int().min(1950).max(2120).nullable(), city: z.string().trim().max(100),
  socialLinks: z.object({ github: z.string().url().startsWith('https://').or(z.literal('')), linkedin: z.string().url().startsWith('https://').or(z.literal('')), website: z.string().url().startsWith('https://').or(z.literal('')) }).strict(),
}).strict();

export const generateOtp = () => randomInt(0, 1_000_000).toString().padStart(6, '0');
export const digest = (secret: string, ...parts: string[]) => createHmac('sha256', secret)
  .update(JSON.stringify(parts)).digest('hex');

export function signTicket(secret: string, userId: string, sessionToken: string, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ userId, expires: now + 10 * 60_000, session: digest(secret, sessionToken) })).toString('base64url');
  return `${payload}.${digest(secret, 'recovery', payload)}`;
}
export function verifyTicket(secret: string, ticket: string, userId: string, sessionToken: string, now = Date.now()) {
  try {
    const [payload, signature, extra] = ticket.split('.');
    const expected = Buffer.from(digest(secret, 'recovery', payload));
    const actual = Buffer.from(signature || '');
    if (extra || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.userId === userId && data.expires > now && data.session === digest(secret, sessionToken);
  } catch { return false; }
}

export function avatarType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (Buffer.from(bytes.slice(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (Buffer.from(bytes.slice(0, 4)).toString() === 'RIFF' && Buffer.from(bytes.slice(8, 12)).toString() === 'WEBP') return 'image/webp';
  return null;
}
