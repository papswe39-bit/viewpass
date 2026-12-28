import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';

type ChallengePayload = {
  email: string;
  codeHash: string;
  expiresAt: number;
};

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseJsonBody(body: unknown): Record<string, unknown> | null {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof body === 'object' ? (body as Record<string, unknown>) : null;
}

function verifyChallengeToken(
  token: string,
  expectedEmail: string,
  inputCode: string,
  secret: string
): { valid: boolean; error?: string } {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { valid: false, error: 'Invalid verification challenge' };
  }

  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeEqualStr(sigB64, expectedSig)) {
    return { valid: false, error: 'Invalid verification signature' };
  }

  let payload: ChallengePayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, error: 'Malformed verification challenge' };
  }

  if (
    !payload?.email ||
    !payload?.codeHash ||
    typeof payload.expiresAt !== 'number'
  ) {
    return { valid: false, error: 'Invalid challenge payload' };
  }

  if (payload.email.trim().toLowerCase() !== expectedEmail) {
    return { valid: false, error: 'Email does not match verification request' };
  }

  if (Date.now() > payload.expiresAt) {
    return { valid: false, error: 'Verification code has expired' };
  }

  const inputHash = crypto
    .createHmac('sha256', secret)
    .update(`${expectedEmail}:${inputCode.trim()}`)
    .digest('hex');

  if (!timingSafeEqualStr(payload.codeHash, inputHash)) {
    return { valid: false, error: 'Invalid verification code' };
  }

  return { valid: true };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const secret = process.env.AUTH_OTP_SECRET;
  if (!secret) {
    return res.status(500).json({ ok: false, error: 'Server auth secret is missing' });
  }

  const body = parseJsonBody(req.body);
  if (!body) {
    return res.status(400).json({ ok: false, error: 'Invalid JSON request body' });
  }

  const email = String(body.email || '').trim().toLowerCase();
  const code = String(body.code || '').trim();
  const challengeToken = String(body.challengeToken || '').trim();

  if (!email || !/^\d{6}$/.test(code) || !challengeToken) {
    return res.status(400).json({
      ok: false,
      error: 'Email, 6-digit code, and verification token are required',
    });
  }

  const result = verifyChallengeToken(challengeToken, email, code, secret);
  if (!result.valid) {
    return res.status(401).json({ ok: false, error: result.error || 'Verification failed' });
  }

  const verifiedAt = Date.now();
  const sessionToken = crypto
    .createHmac('sha256', secret)
    .update(`session:${email}:${verifiedAt}`)
    .digest('base64url');

  return res.status(200).json({
    ok: true,
    emailVerified: true,
    email,
    verifiedAt,
    sessionToken,
  });
}