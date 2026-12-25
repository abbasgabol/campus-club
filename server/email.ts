import type { Config } from './config.js';

function providerFailure(status: number, body: unknown) {
  const value = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const rawCode = value.code ?? value.errorCode;
  const providerCode = typeof rawCode === 'string' ? rawCode.replace(/[^a-zA-Z0-9_. -]/g, '').slice(0, 80) : undefined;
  return Object.assign(new Error('EMAIL_DELIVERY_FAILED'), { providerStatus: status, providerCode });
}
async function responseFailure(response: Response) {
  let body: unknown;
  try { body = await response.json(); } catch { body = undefined; }
  return providerFailure(response.status, body);
}

export async function sendInstitutionCode(config: Config, email: string, code: string, nonce: string) {
  const senderMatch = config.EMAIL_FROM.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  const sender = senderMatch
    ? { name: senderMatch[1], email: senderMatch[2] }
    : { name: 'Campus Club', email: config.EMAIL_FROM.trim() };
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST', signal: AbortSignal.timeout(12_000),
    headers: { 'api-key': config.BREVO_API_KEY, 'Content-Type': 'application/json', 'IdempotencyKey': `campus-verify-${nonce}` },
    body: JSON.stringify({
      sender, to: [{ email }], subject: 'Your Campus Club verification code',
      textContent: `Your Campus Club verification code is ${code}. It expires in 10 minutes. Do not share this code. If you did not request it, ignore this email.`,
      htmlContent: `<div style="font-family:Arial,sans-serif;color:#243527;max-width:520px;margin:auto;padding:32px"><h1>a little hello.</h1><p>Verify your institution email to join Campus Club.</p><p style="font-size:36px;letter-spacing:8px;font-weight:bold">${code}</p><p>This code expires in 10 minutes. Never share it with anyone.</p><p>If you didn’t request this code, you can ignore this email.</p></div>`,
    }),
  });
  if (!response.ok) throw await responseFailure(response);
}

export async function sendTransactionalAlert(config: Config, email: string, subject: string, text: string) {
  const match=config.EMAIL_FROM.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  const sender=match?{name:match[1],email:match[2]}:{name:'Campus Club',email:config.EMAIL_FROM.trim()};
  const safe=text.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
  const response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',signal:AbortSignal.timeout(10000),headers:{'api-key':config.BREVO_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({sender,to:[{email}],subject,textContent:text,htmlContent:`<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:32px;color:#253323"><p>${safe}</p><p>Open Campus Club to continue.</p></div>`})});
  if(!response.ok) throw await responseFailure(response);
}
