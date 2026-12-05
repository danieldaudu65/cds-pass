/**
 * EMAIL (feedback alerts to the CDS Pass admin)
 * --------------------------------------------------------------------------------------
 * A tiny SMTP sender with no extra packages, made for Gmail (works on Google Cloud Run:
 * port 465 is allowed there; only port 25 is blocked).
 *
 * Set these on the server (Cloud Run → Edit & deploy new revision → Variables & secrets):
 *   SMTP_USER       the Gmail address that sends, e.g. you@gmail.com
 *   SMTP_PASS       a Gmail "App password" (Google Account → Security → 2-Step Verification →
 *                   App passwords). NOT your normal Gmail password.
 *   FEEDBACK_EMAIL  where feedback goes (optional; defaults to SMTP_USER)
 *   SMTP_HOST       optional, default smtp.gmail.com
 *   SMTP_PORT       optional, default 465 (secure)
 *
 * If SMTP_USER or SMTP_PASS is missing, emails are simply skipped (no errors) and feedback is
 * still saved for Admin → Feedback.
 * ====================================================================================== */
import { connect, type TLSSocket } from 'tls';

export const mailConfigured = () => !!(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
/** Subject/name with non-English characters or emoji, encoded so every mail app shows it. */
const encodeHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

interface Mail {
  to: string;
  subject: string;
  text: string;
  replyTo?: string | null;
}

/** Sends one plain-text email. Resolves true when sent, false when email isn't set up. Throws on SMTP errors. */
export async function sendMail(m: Mail): Promise<boolean> {
  if (!mailConfigured()) return false;
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.replace(/\s+/g, ''); // Google shows app passwords with spaces
  const host = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT) || 465;

  const socket: TLSSocket = connect({ host, port, servername: host });
  socket.setEncoding('utf8');
  socket.setTimeout(20_000);

  let buffer = '';
  const waiters: ((line: string) => void)[] = [];
  const failures: ((e: Error) => void)[] = [];
  const fail = (e: Error) => failures.splice(0).forEach((f) => f(e));
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    // A reply is complete when a line reads "250 ..." (code + space); "250-..." means more lines follow.
    let idx: number;
    while ((idx = buffer.search(/^\d{3} .*\r?\n/m)) !== -1) {
      const end = buffer.indexOf('\n', idx) + 1;
      const reply = buffer.slice(0, end);
      buffer = buffer.slice(end);
      waiters.shift()?.(reply);
      failures.shift();
    }
  });
  socket.on('timeout', () => {
    fail(new Error('Email server took too long'));
    socket.destroy();
  });
  socket.on('error', (e) => fail(e));

  const expect = (codes: number[]) =>
    new Promise<string>((resolve, reject) => {
      waiters.push((reply) => {
        const lastLine = reply.trim().split(/\r?\n/).pop() ?? '';
        const code = Number(lastLine.slice(0, 3));
        if (codes.includes(code)) resolve(reply);
        else reject(new Error(`Email server said: ${lastLine.slice(0, 200)}`));
      });
      failures.push(reject);
    });
  const send = (line: string, codes: number[]) => {
    const p = expect(codes);
    socket.write(`${line}\r\n`);
    return p;
  };

  try {
    await expect([220]);
    await send('EHLO cdspass.app', [250]);
    await send('AUTH LOGIN', [334]);
    await send(b64(user), [334]);
    await send(b64(pass), [235]);
    await send(`MAIL FROM:<${user}>`, [250]);
    await send(`RCPT TO:<${m.to}>`, [250, 251]);
    await send('DATA', [354]);

    // The body is sent base64-encoded, so no line can start with "." (no dot-stuffing needed).
    const body = m.text.replace(/\r?\n/g, '\r\n');
    const headers = [
      `From: ${encodeHeader('CDS Pass')} <${user}>`,
      `To: <${m.to}>`,
      ...(m.replyTo ? [`Reply-To: <${m.replyTo}>`] : []),
      `Subject: ${encodeHeader(m.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
    ].join('\r\n');
    const encoded = (b64(body).match(/.{1,76}/g) ?? []).join('\r\n');
    await send(`${headers}\r\n\r\n${encoded}\r\n.`, [250]);
    await send('QUIT', [221]).catch(() => undefined);
    return true;
  } finally {
    socket.end();
  }
}

/** Where feedback emails go. */
export const feedbackInbox = () => process.env.FEEDBACK_EMAIL?.trim() || process.env.SMTP_USER?.trim() || '';
