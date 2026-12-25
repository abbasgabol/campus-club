import { createServerClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { Context } from 'hono';
import type { Config } from './config.js';

export function sessionClient(c: Context, config: Config) {
  return createServerClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: { httpOnly: true, secure: config.APP_URL.startsWith('https:'), sameSite: 'lax', path: '/' },
    cookies: {
      getAll: () => parseCookieHeader(c.req.header('Cookie') ?? '').map(cookie => ({name: cookie.name, value: cookie.value ?? ''})),
      setAll: cookies => cookies.forEach(({ name, value, options }) => {
        c.header('Set-Cookie', serializeCookieHeader(name, value, { ...options, httpOnly: true, secure: config.APP_URL.startsWith('https:'), sameSite: 'lax', path: '/' }), { append: true });
      }),
    },
  });
}
export function serviceClient(config: Config) {
  return createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
export async function credentialsMatch(config: Config, email: string, password: string) {
  const verifier=createClient(config.SUPABASE_URL,config.SUPABASE_PUBLISHABLE_KEY,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
  const {data,error}=await verifier.auth.signInWithPassword({email,password});
  await verifier.auth.signOut({scope:'local'});
  return !error && Boolean(data.user);
}
