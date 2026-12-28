import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type ChallengePayload = {
  email: string;
  codeHash: string;
  expiresAt: number;
};

function signChallenge(payload: ChallengePayload, secret: string): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function parseJsonBody(body: unknown): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const secret = process.env.AUTH_OTP_SECRET;
  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.AUTH_FROM_EMAIL?.trim();

  if (!secret || !resendKey) {
    return res.status(500).json({ ok: false, error: 'Auth email service is not configured' });
  }

  if (!fromEmail || fromEmail.endsWith('@resend.dev')) {
    return res.status(500).json({
      ok: false,
      error: 'Configure a verified AUTH_FROM_EMAIL domain to avoid spam delivery',
    });
  }

  const body = parseJsonBody(req.body);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ ok: false, error: 'Invalid email address' });
  }

  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = Date.now() + 10 * 60 * 1000;
  const codeHash = crypto
    .createHmac('sha256', secret)
    .update(`${email}:${code}`)
    .digest('hex');

  const challengeToken = signChallenge({ email, codeHash, expiresAt }, secret);

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `ViewPass <${fromEmail}>`,
      to: [email],
      subject: 'ViewPass — Verification code',
      text: `Your ViewPass verification code is: ${code}\nThis code expires in 10 minutes.`,
      html: `
        <div style="font-family:Inter,Arial,sans-serif;background:#071414;color:#f4f7f6;padding:24px;border-radius:12px;">
          <h2 style="margin:0 0 12px;color:#eab308;">ViewPass</h2>
          <p style="margin:0 0 12px;">Your 6-digit verification code is:</p>
          <div style="font-size:28px;font-weight:800;letter-spacing:6px;padding:12px 16px;background:#0c1f1e;border:1px solid rgba(16,185,129,0.4);border-radius:8px;display:inline-block;">${code}</div>
          <p style="margin:14px 0 0;font-size:12px;color:#a7f3d0;">Expires in 10 minutes. If you did not request this, ignore this email.</p>
        </div>
      `,
    }),
  });

  if (!response.ok) {
    const providerError = await response.text().catch(() => '');
    console.error('Resend API error:', response.status, providerError);
    return res.status(502).json({ ok: false, error: 'Failed to send verification email' });
  }

  return res.status(200).json({
    ok: true,
    expiresAt,
    challengeToken,
  });
}