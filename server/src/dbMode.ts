/**
 * FIRESTORE ⇄ MONGODB SWITCH (admin pages): OFF BY DEFAULT
 * --------------------------------------------------------------------------------------
 * Since the project moved to Firebase's Blaze plan, Firestore no longer stops at a daily limit,
 * so this backup is switched off (no copying into MongoDB, no switching, no admin buttons).
 * Set DB_BACKUP=on on the server to turn the automatic backup back on.
 * While off, any admin changes still waiting from an earlier switch are copied back into
 * Firestore by themselves (retireBackup), then nothing else runs.
 *
 *  firestore  normal. Every server write is also copied into MongoDB (mirror.ts).
 *  mongo      the admin handlers run on the MongoDB copy (mongoStore.ts). Their writes are queued
 *             in `fs_pending` and copied back into Firestore when switching back.
 *
 * Switching over:
 *  - automatic: the first time Firestore answers "quota exceeded" (RESOURCE_EXHAUSTED).
 *  - manual: Admin → Controls → Database.
 * Switching back:
 *  - automatic switches retry after Firestore's daily reset (midnight US Pacific ≈ 08:00/09:00 Lagos),
 *    then every 30 minutes, from a 5-minute timer, the /cron/db-check endpoint and admin requests.
 *  - manual switches stay until an admin switches back.
 *  Switching back first copies every queued admin change into Firestore.
 *
 * State lives in MongoDB `fs_state` (Firestore may be the thing that's down).
 * ====================================================================================== */
import { AsyncLocalStorage } from 'async_hooks';
import type { Document } from 'mongodb';
import { FieldValue, GeoPoint, Timestamp, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from './compat';
import { mongoCollection, mongoConfigured } from './mongo';
import { backfillState, installMirror, mirrorCollection, mirrorIdle, mirrorStats, runBackfill } from './mirror';
import { MongoFirestore, PENDING_COLLECTION } from './mongoStore';

export type DbMode = 'firestore' | 'mongo';
export interface ModeState {
  mode: DbMode;
  /** true = switched automatically; switches back by itself after the daily reset. */
  auto: boolean;
  reason: string | null;
  since: Date | null;
  retryAt: Date | null;
  by: string | null;
}

interface Ctx {
  mongo?: boolean;
  noMirror?: boolean;
  by?: string;
}
const als = new AsyncLocalStorage<Ctx>();

const STATE = 'fs_state';
const DEFAULT_STATE: ModeState = { mode: 'firestore', auto: false, reason: null, since: null, retryAt: null, by: null };

/** The backup only runs when DB_BACKUP=on (and MongoDB is set up). */
export const backupEnabled = () => mongoConfigured() && process.env.DB_BACKUP === 'on';

let real: Firestore | null = null;
const realDb = () => (real ??= getFirestore());
const mongoDb = new MongoFirestore(() => als.getStore()?.by ?? 'admin');

/**
 * The `db` the handlers use. Normally Firestore; inside inMongo(…) it is the MongoDB stand-in.
 * Also starts copying every Firestore write into MongoDB.
 */
export function routedDb(firestore: Firestore): Firestore {
  real = firestore;
  if (backupEnabled()) installMirror(firestore, () => !!als.getStore()?.noMirror);
  return new Proxy(firestore, {
    get(target, prop) {
      const t: any = als.getStore()?.mongo ? mongoDb : target;
      const v = Reflect.get(t, prop);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

/** Runs fn with the handlers' `db` pointing at MongoDB. */
export function inMongo<T>(fn: () => T, by = 'admin'): T {
  return als.run({ mongo: true, by }, fn);
}

export const usingMongoHere = () => !!als.getStore()?.mongo;

/* ---------------------------------------------------------------- quota errors */

/** Firestore's "daily limit reached" error (gRPC code 8 RESOURCE_EXHAUSTED). Our own HttpsErrors don't count. */
export function isQuotaError(e: unknown): boolean {
  if (!e || e instanceof HttpsError) return false;
  const err = e as { code?: unknown; message?: unknown; details?: unknown };
  if (err.code === 8) return true;
  return /RESOURCE_EXHAUSTED|quota (exceeded|exhausted)/i.test(`${err.message ?? ''} ${err.details ?? ''}`);
}

/* ---------------------------------------------------------------- state */

let cache: { at: number; value: ModeState } | null = null;

async function stateCol() {
  return mongoCollection<Document>(STATE);
}

export async function getMode(fresh = false): Promise<ModeState> {
  if (!mongoConfigured()) return DEFAULT_STATE;
  if (!fresh && cache && Date.now() - cache.at < 10_000) return cache.value;
  try {
    const doc = await (await stateCol()).findOne({ _id: 'mode' as any });
    const value: ModeState = doc ? { ...DEFAULT_STATE, ...(doc as unknown as ModeState) } : DEFAULT_STATE;
    cache = { at: Date.now(), value };
    return value;
  } catch (e) {
    console.error('[db-mode] could not read the switch; staying on Firestore', e);
    return cache?.value ?? DEFAULT_STATE;
  }
}

async function saveMode(value: ModeState) {
  await (await stateCol()).updateOne({ _id: 'mode' as any }, { $set: value }, { upsert: true });
  cache = { at: Date.now(), value };
}

async function saveInfo(id: string, value: Record<string, unknown>) {
  await (await stateCol()).updateOne({ _id: id as any }, { $set: value }, { upsert: true });
}

/** Next midnight in Los Angeles (when Firebase's free daily limits reset). */
export function nextPacificMidnight(now = Date.now()): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  const y = Number(parts.year);
  const m = Number(parts.month) - 1;
  const d = Number(parts.day) + 1;
  // LA is UTC-8 (winter) or UTC-7 (summer): try both and keep the one that is midnight there.
  for (const offsetH of [8, 7]) {
    const t = Date.UTC(y, m, d, offsetH);
    const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(new Date(t));
    if (Number(hour) === 0) return new Date(t);
  }
  return new Date(Date.UTC(y, m, d, 8));
}

/* ---------------------------------------------------------------- switching */

export async function switchToMongo(opts: { auto: boolean; reason: string; by: string }) {
  if (!mongoConfigured()) throw new HttpsError('failed-precondition', 'MongoDB is not set up on the server (MONGODB_URI).');
  const now = await getMode(true);
  if (now.mode === 'mongo') {
    // An admin choosing MongoDB by hand turns an automatic switch into a manual one (no auto switch-back).
    if (opts.auto || !now.auto) return now;
    const manual: ModeState = { ...now, auto: false, retryAt: null, reason: opts.reason, by: opts.by };
    await saveMode(manual);
    return manual;
  }
  await mirrorIdle(5_000);
  const value: ModeState = {
    mode: 'mongo',
    auto: opts.auto,
    reason: opts.reason,
    since: new Date(),
    retryAt: opts.auto ? new Date(nextPacificMidnight().getTime() + 5 * 60_000) : null,
    by: opts.by,
  };
  await saveMode(value);
  console.warn(`[db-mode] switched to MongoDB (${opts.auto ? 'automatic' : `by ${opts.by}`}): ${opts.reason}`);
  return value;
}

/** Called when any request hits Firestore's limit. */
export async function reportQuota(where: string) {
  if (!backupEnabled()) {
    console.error(`[db-mode] Firestore limit reached in ${where}; the MongoDB backup is off, so nothing to switch to.`);
    return;
  }
  try {
    await switchToMongo({ auto: true, reason: `Firestore daily limit reached (${where})`, by: 'automatic' });
  } catch (e) {
    console.error('[db-mode] could not switch to MongoDB', e);
  }
}

async function firestoreWorks(): Promise<boolean> {
  try {
    await Promise.race([
      realDb().doc('platform/config').get(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore did not answer in 10 s')), 10_000)),
    ]);
    return true;
  } catch (e) {
    console.warn('[db-mode] Firestore still not usable:', (e as Error).message);
    return false;
  }
}

/** Copies queued admin changes back, then points the admin pages at Firestore again. */
export async function switchToFirestore(by: string) {
  if (!(await firestoreWorks())) {
    throw new HttpsError('unavailable', 'Firestore is still over its daily limit. Try again after it resets.');
  }
  const result = await copyBack();
  if (result.remaining > 0) {
    throw new HttpsError('aborted', `Copied ${result.applied} changes back, but ${result.remaining} are still waiting (${result.error ?? 'Firestore stopped'}). Staying on MongoDB.`);
  }
  await saveMode({ ...DEFAULT_STATE, by });
  console.log(`[db-mode] back on Firestore (${by}); copied back ${result.applied} changes`);
  return result;
}

let autoRunning = false;

/** Timer step: switch back after the daily reset (automatic switches only); finish any leftover copy-back. */
export async function maybeAutoReturn() {
  if (!mongoConfigured() || autoRunning) return;
  autoRunning = true;
  try {
    if (!backupEnabled()) {
      await retireBackup();
      return;
    }
    const m = await getMode(true);
    if (m.mode === 'mongo' && m.auto && m.retryAt && new Date(m.retryAt).getTime() <= Date.now()) {
      try {
        await switchToFirestore('automatic (daily reset)');
      } catch (e) {
        console.warn('[db-mode] not switching back yet:', (e as Error).message);
        await saveMode({ ...m, retryAt: new Date(Date.now() + 30 * 60_000) });
      }
    } else if (m.mode === 'firestore' && (await pendingCount()) > 0) {
      await copyBack();
    }
  } catch (e) {
    console.error('[db-mode] timer step failed', e);
  } finally {
    autoRunning = false;
  }
}

let retired = false;

/**
 * Backup switched off: copy any admin changes still waiting into Firestore, point the admin pages back
 * at Firestore, then stop checking. Retries on the timer until Firestore accepts the changes.
 */
async function retireBackup() {
  if (retired) return;
  const [m, pending] = await Promise.all([getMode(true), pendingCount()]);
  if (m.mode === 'firestore' && pending === 0) {
    retired = true;
    if (timer) clearInterval(timer);
    return;
  }
  if (!(await firestoreWorks())) return;
  const r = pending ? await copyBack() : { applied: 0, remaining: 0 };
  if (r.remaining > 0) return;
  await saveMode({ ...DEFAULT_STATE, by: 'backup switched off' });
  retired = true;
  if (timer) clearInterval(timer);
  console.log(`[db-mode] MongoDB backup is off; copied ${r.applied} waiting change(s) back into Firestore.`);
}

let timer: NodeJS.Timeout | null = null;
export function startDbTimers() {
  if (timer || !mongoConfigured()) return;
  timer = setInterval(() => void maybeAutoReturn(), 5 * 60_000);
  timer.unref();
  void maybeAutoReturn();
}

/* ---------------------------------------------------------------- copy back into Firestore */

async function pendingCol() {
  return mongoCollection<Document>(PENDING_COLLECTION);
}

export async function pendingCount() {
  if (!mongoConfigured()) return 0;
  return (await pendingCol()).countDocuments({});
}

function decode(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(decode);
  const o = v as Record<string, any>;
  if (typeof o.__date === 'string') return Timestamp.fromDate(new Date(o.__date));
  if (typeof o.__ref === 'string') return realDb().doc(o.__ref);
  if (Array.isArray(o.__geo)) return new GeoPoint(Number(o.__geo[0]), Number(o.__geo[1]));
  switch (o.__fv) {
    case 'delete':
      return FieldValue.delete();
    case 'increment':
      return FieldValue.increment(Number(o.n ?? 0));
    case 'arrayUnion':
      return FieldValue.arrayUnion(...((o.v ?? []) as unknown[]).map(decode));
    case 'arrayRemove':
      return FieldValue.arrayRemove(...((o.v ?? []) as unknown[]).map(decode));
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = decode(x);
  return out;
}

export interface CopyBackResult {
  at: Date;
  applied: number;
  skipped: number;
  remaining: number;
  error: string | null;
}

let copying: Promise<CopyBackResult> | null = null;

/** Replays the queued admin changes into Firestore, oldest first. Stops at the first Firestore failure. */
export function copyBack(): Promise<CopyBackResult> {
  copying ??= (async () => {
    const col = await pendingCol();
    const items = await col.find({}).sort({ seq: 1, _id: 1 }).toArray();
    const result: CopyBackResult = { at: new Date(), applied: 0, skipped: 0, remaining: items.length, error: null };
    for (const p of items) {
      const ref = realDb().doc(String(p.path));
      const data = p.data ? (decode(JSON.parse(String(p.data))) as Record<string, any>) : {};
      try {
        // The MongoDB copy already has these changes, so don't copy them into it a second time.
        await als.run({ noMirror: true }, async () => {
          if (p.kind === 'delete') await ref.delete();
          else if (p.kind === 'update') await ref.update(data);
          else await ref.set(data, p.merge ? { merge: true } : {});
        });
        result.applied++;
      } catch (e) {
        const code = (e as { code?: unknown }).code;
        if (code === 5) {
          // NOT_FOUND: the document was deleted in the meantime; nothing to update.
          result.skipped++;
          console.warn(`[copy-back] skipped ${p.kind} ${p.path}: document no longer exists`);
        } else {
          result.error = (e as Error).message ?? String(e);
          console.error(`[copy-back] stopped at ${p.kind} ${p.path}`, e);
          break;
        }
      }
      await col.deleteOne({ _id: p._id });
      result.remaining--;
    }
    await saveInfo('copyBack', { ...result }).catch(() => undefined);
    return result;
  })().finally(() => {
    copying = null;
  });
  return copying;
}

/* ---------------------------------------------------------------- full copy + status */

export async function startBackfill(by: string) {
  if (!mongoConfigured()) throw new HttpsError('failed-precondition', 'MongoDB is not set up on the server (MONGODB_URI).');
  if ((await getMode()).mode === 'mongo' && !(await firestoreWorks())) {
    throw new HttpsError('unavailable', 'Firestore is over its limit right now, so it can’t be copied. Try after the daily reset.');
  }
  console.log(`[mirror] full copy started by ${by}`);
  await saveInfo('mirror', { lastBackfillTriedAt: new Date() });
  return runBackfill(realDb() as any, (s) =>
    saveInfo('mirror', { lastBackfillAt: s.finishedAt, lastBackfillDocs: s.docs, lastBackfillRemoved: s.removed, lastBackfillError: s.error, lastBackfillBy: by }),
  );
}

/** On start: if the copy has never been filled, fill it once (at most one try a day). */
export async function backfillIfEmpty() {
  if (!backupEnabled()) return;
  try {
    const info = await (await stateCol()).findOne({ _id: 'mirror' as any });
    if (info?.lastBackfillAt) return;
    if (info?.lastBackfillTriedAt && Date.now() - new Date(info.lastBackfillTriedAt).getTime() < 24 * 3600_000) return;
    if ((await getMode()).mode === 'mongo') return;
    await startBackfill('automatic (first start)');
  } catch (e) {
    console.error('[mirror] could not start the first full copy', e);
  }
}

export async function dbStatus() {
  const configured = mongoConfigured();
  if (!configured) return { mongoConfigured: false as const };
  const [mode, pending, docs, infos] = await Promise.all([
    getMode(true),
    pendingCount(),
    mirrorCollection().then((c) => c.estimatedDocumentCount()),
    stateCol().then((c) => c.find({ _id: { $in: ['mirror', 'copyBack'] as any[] } }).toArray()),
  ]);
  const info = Object.fromEntries(infos.map((d) => [String(d._id), d]));
  const ms = (d: unknown) => (d ? new Date(d as string).getTime() : null);
  return {
    mongoConfigured: true as const,
    mode: mode.mode,
    auto: mode.auto,
    reason: mode.reason,
    sinceMs: ms(mode.since),
    retryAtMs: ms(mode.retryAt),
    by: mode.by,
    nextResetMs: nextPacificMidnight().getTime(),
    pending,
    copy: {
      docs,
      lastFullCopyMs: ms(info.mirror?.lastBackfillAt),
      lastFullCopyDocs: (info.mirror?.lastBackfillDocs as number) ?? null,
      lastFullCopyError: (info.mirror?.lastBackfillError as string) ?? null,
      fullCopyRunning: backfillState.running,
      fullCopyProgress: backfillState.running ? backfillState.docs : null,
      liveCopied: mirrorStats.applied,
      liveFailed: mirrorStats.failed + mirrorStats.dropped,
      liveLastError: mirrorStats.lastError,
    },
    lastCopyBack: info.copyBack
      ? {
          atMs: ms(info.copyBack.at),
          applied: info.copyBack.applied as number,
          skipped: info.copyBack.skipped as number,
          remaining: info.copyBack.remaining as number,
          error: (info.copyBack.error as string) ?? null,
        }
      : null,
  };
}
