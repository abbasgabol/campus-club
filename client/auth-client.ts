type Result = { data: any; error: null | { message: string; code?: string } };
async function request(path: string, body?: unknown): Promise<Result> {
  try {
    const response = await fetch(`/api/auth/${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) return { data: null, error: { message: data.error || 'Please try again.', code: data.code } };
    return { data, error: null };
  } catch { return { data: null, error: { message: 'Couldn’t reach Campus Club. Check your connection and try again.' } }; }
}
export const authClient = {
  signUp: { email: (body: { name: string; email: string; password: string; callbackURL?: string }) => request('sign-up/email', body) },
  signIn: {
    email: (body: { email: string; password: string; callbackURL?: string }) => request('sign-in/email', body),
    social: async (body: { provider: string; callbackURL?: string; errorCallbackURL?: string }) => {
      const result = await request('sign-in/social', { provider: body.provider });
      if (result.data?.url) location.assign(result.data.url);
      return result;
    },
  },
  signOut: () => request('sign-out', {}),
  getSession: () => request('session'),
  requestPasswordReset: (body: { email: string; redirectTo?: string }) => request('request-password-reset', body),
  acceptRecovery: (body: { tokenHash: string } | { code: string } | { accessToken: string; refreshToken: string }) => request('recovery', body),
  resetPassword: (body: { newPassword: string; token?: string }) => request('reset-password', body),
};
