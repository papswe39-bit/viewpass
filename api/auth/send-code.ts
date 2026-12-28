import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const COOLDOWN_MS = 60 * 1000; // 60s cooldown per email
const MAX_PER_IP_PER_HOUR = 15; // max 15 requests per IP per hour
const HOUR_MS = 60 * 60 * 1000;

type RateEntry = { count: number; resetAt: number };
const ipRateMap = new Map<string, RateEntry>();
const emailCooldownMap = new Map<string, number>();

type ChallengePayload = {
  email: string;
  codeHash: string;
  expiresAt: number;
};

function getClientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function signChallengeToken(
  email: string,
  code: string,
  expiresAt: number,
  secret: string
): string {
  const normalizedEmail = email.toLowerCase().trim();
  const codeHash = crypto
    .createHmac('sha256', secret)
    .update(`${normalizedEmail}:${code.trim()}`)
    .digest('hex');

  const payload: ChallengePayload = {
    email: normalizedEmail,
    codeHash,
    expiresAt,
  };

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

function buildViewPassEmailHtml(code: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>ViewPass — Verification Code</title>
  </head>
  <body style="margin:0;padding:0;background-color:#070b12;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070b12;padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:460px;background-color:#0e1522;border:1px solid #1e2d44;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="height:4px;background:linear-gradient(90deg,#059669,#10b981,#34d399);font-size:0;line-height:0;">&nbsp;</td>
            </tr>
            <tr>
              <td style="padding:26px 26px 10px 26px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td style="background-color:rgba(16,185,129,0.14);border:1px solid rgba(52,211,153,0.35);border-radius:999px;padding:6px 12px;">
                      <span style="color:#34d399;font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;">
                        ● ViewPass
                      </span>
                    </td>
                  </tr>
                </table>
                <h1 style="margin:18px 0 6px 0;font-size:22px;line-height:1.3;font-weight:700;color:#f9fafb;">
                  Verification Code
                </h1>
                <p style="margin:0;font-size:13px;line-height:1.6;color:#94a3b8;">
                  Use the 6-digit code below to complete your ViewPass account sign-in or registration.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 26px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070b12;border:1px solid #263752;border-radius:14px;">
                  <tr>
                    <td align="center" style="padding:20px 12px;">
                      <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#64748b;margin-bottom:8px;">
                        One-Time Code
                      </div>
                      <div style="font-size:34px;line-height:1.1;font-weight:800;letter-spacing:0.28em;color:#34d399;font-variant-numeric:tabular-nums;">
                        ${code}
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 26px 26px 26px;">
                <p style="margin:0 0 8px 0;font-size:12px;line-height:1.6;color:#cbd5e1;">
                  This code expires in <strong style="color:#ffffff;">10 minutes</strong>.
                </p>
                <p style="margin:0;font-size:11px;line-height:1.6;color:#64748b;">
                  If you did not request this verification email, you can safely ignore it.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const secret = process.env.AUTH_OTP_SECRET;
  const gmailUser = process.env.GMAIL_USER?.trim();
  const gmailAppPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '');

  if (!secret || !gmailUser || !gmailAppPassword) {
    return res.status(500).json({ ok: false, error: 'Auth email service is not configured' });
  }

  const body = parseJsonBody(req.body);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ ok: false, error: 'Invalid email address' });
  }

  const now = Date.now();
  const ip = getClientIp(req);

  const ipEntry = ipRateMap.get(ip);
  if (!ipEntry || ipEntry.resetAt <= now) {
    ipRateMap.set(ip, { count: 1, resetAt: now + HOUR_MS });
  } else {
    if (ipEntry.count >= MAX_PER_IP_PER_HOUR) {
      return res.status(429).json({ ok: false, error: 'Too many requests. Try again later.' });
    }
    ipEntry.count += 1;
  }

  const lastSent = emailCooldownMap.get(email) || 0;
  if (now - lastSent < COOLDOWN_MS) {
    return res.status(429).json({
      ok: false,
      error: 'Please wait 60 seconds before requesting another code.',
    });
  }

  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = now + 10 * 60 * 1000;
  const challengeToken = signChallengeToken(email, code, expiresAt, secret);

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: gmailUser,
      pass: gmailAppPassword,
    },
  });

  try {
    await transporter.sendMail({
      from: `ViewPass <${gmailUser}>`,
      to: email,
      subject: 'ViewPass — Verification Code',
      text: `Your ViewPass verification code is: ${code}\nExpires in: 10 minutes.`,
      html: buildViewPassEmailHtml(code),
    });
  } catch (err) {
    console.error('Gmail SMTP error:', err);
    return res.status(502).json({ ok: false, error: 'Failed to send verification email' });
  }

  emailCooldownMap.set(email, now);

  return res.status(200).json({
    ok: true,
    expiresAt,
    challengeToken,
  });
}