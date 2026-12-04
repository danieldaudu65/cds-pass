/**
 * CDS Pass API server (Express). Runs on Render or Google Cloud Run (server/Dockerfile); locally with `npm run dev`.
 *
 *   POST /api/<action>      { data }  →  { result }   (same actions the app already uses)
 *   POST /paystack/webhook             Paystack payment events
 *   GET  /health                       for Render and keep-awake pings
 */
import cors from 'cors';
import express, { type Request, type Response } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { HttpsError, type Callable, type RawEndpoint } from './compat';
import * as handlers from './handlers';
import { backfillIfEmpty, backupEnabled, getMode, inMongo, isQuotaError, maybeAutoReturn, reportQuota, startDbTimers } from './dbMode';
import { uploadRouter } from './upload';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

const configuredOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const origins = [...new Set([...configuredOrigins, 'https://cdspass.name.ng'])];
app.use(cors({ origin: origins, maxAge: 86400 }));

// Profile photos → Cloudinary (multipart upload, so this goes before express.json)
app.use('/upload', uploadRouter);

app.get('/health', (_req, res) => {
  res.json({ ok: true, time: Date.now() });
});

// Paystack needs the exact raw body to check its signature.
app.post('/paystack/webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req: Request, res: Response) => {
  const raw = req.body as Buffer;
  const r = req as Request & { rawBody?: Buffer };
  r.rawBody = raw;
  try {
    r.body = JSON.parse(raw.toString('utf8'));
  } catch {
    r.body = {};
  }
  try {
    await (handlers.paystackWebhook as RawEndpoint).handler(r, res);
  } catch (err) {
    console.error('webhook error', err);
    if (!res.headersSent) res.status(500).send('error');
  }
});

app.use(express.json({ limit: '200kb' }));

const STATUS: Record<string, number> = {
  'invalid-argument': 400,
  'failed-precondition': 400,
  'out-of-range': 400,
  unauthenticated: 401,
  'permission-denied': 403,
  'not-found': 404,
  'already-exists': 409,
  aborted: 409,
  'resource-exhausted': 429,
  unimplemented: 501,
  unavailable: 503,
  'deadline-exceeded': 504,
};

/**
 * Automatic dues reminders. cron-job.org calls this twice a day (e.g. 07:00 and 18:00 Lagos):
 *   GET /cron/reminders?key=<CRON_SECRET>
 */
app.get('/cron/reminders', async (req: Request, res: Response) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.query.key !== secret) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  try {
    res.json(await handlers.runDuesReminders());
  } catch (e) {
    console.error('[cron/reminders]', e);
    res.status(500).json({ error: 'failed' });
  }
});

/**
 * Firestore ⇄ MongoDB timer check (also runs every 5 minutes while the server is awake).
 * cron-job.org can call it every 30 minutes so the switch-back happens even after Render was asleep:
 *   GET /cron/db-check?key=<CRON_SECRET>
 */
app.get('/cron/db-check', async (req: Request, res: Response) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.query.key !== secret) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  await maybeAutoReturn();
  const m = await getMode(true);
  res.json({ mode: m.mode, auto: m.auto, retryAt: m.retryAt });
});

const LIMIT_MESSAGE = 'CDS Pass has reached its database limit for today. Please try again in a few hours.';

const actions = handlers as unknown as Record<string, Callable | RawEndpoint | undefined>;

app.post('/api/:name', async (req: Request, res: Response) => {
  const fn = actions[req.params.name];
  if (!fn || !('__callable' in fn)) {
    res.status(404).json({ error: { status: 'not-found', message: 'Unknown action.' } });
    return;
  }

  let auth: { uid: string; token: Record<string, unknown> } | undefined;
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const decoded = await getAuth().verifyIdToken(header.slice(7));
      auth = { uid: decoded.uid, token: decoded as unknown as Record<string, unknown> };
    } catch {
      res.status(401).json({ error: { status: 'unauthenticated', message: 'Your login has expired. Please log in again.' } });
      return;
    }
  }

  // Admin pages run on the MongoDB copy while Firestore is switched off for them (dbMode.ts).
  // So does the public spotlight on the opening screen (read-only: names, photos, roles).
  const name = req.params.name;
  const isAdmin = name.startsWith('admin') || name === 'spotlight';
  const by = (auth?.token?.email as string | undefined)?.split('@')[0] ?? 'admin';
  let onMongo = isAdmin && backupEnabled() && (await getMode()).mode === 'mongo';
  if (isAdmin && onMongo) void maybeAutoReturn();

  // Maintenance mode (switched on in Admin mode): only the admin team can use the app meanwhile.
  try {
    const gate = () => handlers.maintenanceGate(name, auth?.token?.email as string | undefined);
    const blocked = onMongo ? await inMongo(gate, by) : await gate();
    if (blocked) {
      res.status(503).json({ error: { status: 'unavailable', message: blocked } });
      return;
    }
  } catch (e) {
    if (isQuotaError(e)) await reportQuota(`maintenance check (${name})`);
    else console.error('[maintenance check]', e);
  }

  const call = () => fn.handler({ data: req.body?.data ?? {}, auth, rawRequest: req });
  try {
    let result: unknown;
    if (onMongo) {
      result = await inMongo(call, by);
    } else {
      try {
        result = await call();
      } catch (e) {
        if (!isQuotaError(e)) throw e;
        await reportQuota(name);
        onMongo = isAdmin && backupEnabled() && (await getMode(true)).mode === 'mongo';
        if (!onMongo) throw new HttpsError('unavailable', LIMIT_MESSAGE);
        console.warn(`[${name}] Firestore limit reached; running on MongoDB instead.`);
        result = await inMongo(call, by);
      }
    }
    res.json({ result: result ?? null });
  } catch (e) {
    if (isQuotaError(e)) {
      res.status(503).json({ error: { status: 'unavailable', message: LIMIT_MESSAGE } });
      return;
    }
    if (e instanceof HttpsError) {
      res.status(STATUS[e.code] ?? 400).json({ error: { status: e.code, message: e.message } });
      return;
    }
    console.error(`[${name}]`, e);
    res.status(500).json({ error: { status: 'internal', message: 'Something went wrong on the server. Please try again.' } });
  }
});

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => {
  console.log(`CDS Pass API listening on :${port}`);
  // One-time move to "multiple CDS per member" (does nothing after the first successful run).
  handlers.migrateMemberships().catch((e) => console.error('[migrate] memberships failed', e));
  // Firestore ⇄ MongoDB (off unless DB_BACKUP=on): copies back any changes still waiting, and,
  // when the backup is on, runs the switch-back timer and fills the MongoDB copy once.
  startDbTimers();
  void backfillIfEmpty();
  console.log(`Allowed websites: ${origins.join(', ')}`);
});
