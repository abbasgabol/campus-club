import { z } from 'zod';

const envSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  APP_URL: z.string().url(),
  OTP_SECRET: z.string().min(32),
  BREVO_API_KEY: z.string().min(10),
  EMAIL_FROM: z.string().trim().refine(value => {
    const match = value.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
    return z.string().email().safeParse(match ? match[2] : value).success;
  }, 'Use a valid sender email address, optionally formatted as Campus Club <email@domain.com>.'),
  PASSWORD_RESET_TEST_EMAIL: z.string().trim().email().optional(),
  GOOGLE_AUTH_ENABLED: z.enum(['true', 'false']).default('false'),
  GITHUB_AUTH_ENABLED: z.enum(['true', 'false']).default('false'),
});
export type Config = z.infer<typeof envSchema>;
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config | null {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) return null;
  const config = parsed.data;
  const app = new URL(config.APP_URL);
  if (app.pathname !== '/' || app.search || app.hash || app.username || app.password) return null;
  if (app.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(app.hostname)) return null;
  if (new URL(config.SUPABASE_URL).protocol !== 'https:' && process.env.NODE_ENV === 'production') return null;
  config.APP_URL = app.origin;
  return config;
}
