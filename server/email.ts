import type { Config } from './config.js';

export async function sendInstitutionCode(config: Config, email: string, code: string, nonce: string) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(12_000),
    headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `campus-verify-${nonce}` },
    body: JSON.stringify({
      from: config.EMAIL_FROM, to: [email], subject: 'Your Campus Club verification code',
      text: `Your Campus Club verification code is ${code}. It expires in 10 minutes. Do not share this code. If you did not request it, ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;color:#243527;max-width:520px;margin:auto;padding:32px"><h1>a little hello.</h1><p>Verify your institution email to join Campus Club.</p><p style="font-size:36px;letter-spacing:8px;font-weight:bold">${code}</p><p>This code expires in 10 minutes. Never share it with anyone.</p><p>If you didn’t request this code, you can ignore this email.</p></div>`,
    }),
  });
  if (!response.ok) throw new Error('EMAIL_DELIVERY_FAILED');
}
