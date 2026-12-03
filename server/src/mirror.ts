/**
 * MONGODB COPY OF FIRESTORE ("mirror")
 * --------------------------------------------------------------------------------------
 * Every write the server makes to Firestore is also applied to MongoDB (collection `fs_docs`),
 * after Firestore has accepted it. That keeps a ready copy for the admin pages to use when Firestore
 * hits its daily limit (see dbMode.ts). It costs no extra Firestore reads.
 *
 *   fs_docs   { _id: "groups/abc/sessions/2026-12-03", _col, _cid, _docId, _parent, _ts, d: {…fields} }
 *
 * A full copy ("backfill") reads every document once and fills/refreshes the mirror.
 * Phones also write a few fields of their own profile directly (phone, photo, alert tokens); those
 * reach the mirror on the next full copy.
 * ====================================================================================== */
import type { AnyBulkWriteOperation, Document } from 'mongodb';
import { mongoCollection } from './mongo';

/** Collections that are never copied: door-code secrets, logs (already in MongoDB), device hashes. */
export const MIRROR_SKIP = new Set(['private', 'logs', 'devices']);
/** Sub-collections copied by a full copy (top-level collections are found automatically). */
export const MIRROR_SUBCOLLECTIONS = ['sessions', 'attendees', 'dues', 'status', 'payments', 'broadcasts', 'messages', 'phoneRequests'];

export const MIRROR_COLLECTION = 'fs_docs';

/** A document in `fs_docs`. Its _id is the Firestore path (text), not a MongoDB ObjectId. */
export interface MirrorDoc extends Document {
  _id: string;
}

export type WriteKind = 'set' | 'create' | 'update' | 'delete';
export interface WriteOp {
  kind: WriteKind;
  path: string;
  data?: Record<string, unknown>;
  merge?: boolean;
}

/* ---------------------------------------------------------------- value helpers */

export type Sentinel =
  | { fv: 'serverTimestamp' }
  | { fv: 'delete' }
  | { fv: 'increment'; n: number }
  | { fv: 'arrayUnion'; v: unknown[] }
  | { fv: 'arrayRemove'; v: unknown[] };

/** Reads a Firestore FieldValue (serverTimestamp, increment, …) without depending on its class. */
export function sentinelOf(v: unknown): Sentinel | null {
  if (!v || typeof v !== 'object') return null;
  const name = (v as { methodName?: unknown }).methodName;
  if (typeof name !== 'string' || !name.startsWith('FieldValue.')) return null;
  const o = v as { operand?: number; elements?: unknown[] };
  switch (name) {
    case 'FieldValue.serverTimestamp':
      return { fv: 'serverTimestamp' };
    case 'FieldValue.delete':
      return { fv: 'delete' };
    case 'FieldValue.increment':
      return { fv: 'increment', n: Number(o.operand ?? 0) };
    case 'FieldValue.arrayUnion':
      return { fv: 'arrayUnion', v: o.elements ?? [] };
    case 'FieldValue.arrayRemove':
      return { fv: 'arrayRemove', v: o.elements ?? [] };
  }
  throw new Error(`Unsupported Firestore value ${name}`);
}

export const isTimestamp = (v: unknown): v is { toDate(): Date } =>
  !!v && typeof v === 'object' && typeof (v as any).toDate === 'function' && 'nanoseconds' in (v as any) && 'seconds' in (v as any);
const isDocRef = (v: unknown): v is { path: string } =>
  !!v && typeof v === 'object' && typeof (v as any).path === 'string' && typeof (v as any).collection === 'function' && 'id' in (v as any);
const isGeoPoint = (v: unknown): v is { latitude: number; longitude: number } =>
  !!v && typeof v === 'object' && typeof (v as any).latitude === 'number' && typeof (v as any).longitude === 'number' && typeof (v as any).isEqual === 'function';

/** A plain map (not a Date, Timestamp, array, reference, buffer or FieldValue). */
export function isPlainMap(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  if (v instanceof Date || Buffer.isBuffer(v) || v instanceof Uint8Array) return false;
  if (isTimestamp(v) || isDocRef(v) || isGeoPoint(v) || sentinelOf(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Firestore value → MongoDB value. Timestamps become Dates. FieldValues are handled by the caller. */
export function toMongo(v: unknown): unknown {
  if (v === undefined || v === null || typeof v !== 'object') return v;
  if (v instanceof Date) return v;
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return Buffer.from(v);
  if (isTimestamp(v)) return v.toDate();
  if (isDocRef(v)) return { __ref: v.path };
  if (isGeoPoint(v)) return { __geo: [v.latitude, v.longitude] };
  if (Array.isArray(v)) return v.map(toMongo);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = toMongo(x);
  return out;
}

/** Full document body for create / set without merge: FieldValues are worked out right away. */
export function resolveForReplace(data: Record<string, unknown>, now: Date): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    const s = sentinelOf(v);
    if (s) {
      if (s.fv === 'delete') continue;
      out[k] = s.fv === 'serverTimestamp' ? now : s.fv === 'increment' ? s.n : s.fv === 'arrayUnion' ? s.v.map(toMongo) : [];
    } else if (isPlainMap(v)) out[k] = resolveForReplace(v, now);
    else out[k] = toMongo(v);
  }
  return out;
}

interface MongoUpdate {
  $set: Record<string, unknown>;
  $unset: Record<string, ''>;
  $inc: Record<string, number>;
  $addToSet: Record<string, { $each: unknown[] }>;
  $pullAll: Record<string, unknown[]>;
}

function emptyUpdate(): MongoUpdate {
  return { $set: {}, $unset: {}, $inc: {}, $addToSet: {}, $pullAll: {} };
}

function hasSentinelInside(v: unknown): boolean {
  if (sentinelOf(v)) return true;
  return isPlainMap(v) && Object.values(v).some(hasSentinelInside);
}

function addField(u: MongoUpdate, path: string, v: unknown, now: Date, deep: boolean) {
  if (v === undefined) return;
  const s = sentinelOf(v);
  if (s) {
    if (s.fv === 'delete') u.$unset[path] = '';
    else if (s.fv === 'serverTimestamp') u.$set[path] = now;
    else if (s.fv === 'increment') u.$inc[path] = (u.$inc[path] ?? 0) + s.n;
    else if (s.fv === 'arrayUnion') u.$addToSet[path] = { $each: s.v.map(toMongo) };
    else u.$pullAll[path] = s.v.map(toMongo);
    return;
  }
  if (isPlainMap(v) && (deep || hasSentinelInside(v)) && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) addField(u, `${path}.${k}`, x, now, deep);
    return;
  }
  u.$set[path] = isPlainMap(v) ? resolveForReplace(v, now) : toMongo(v);
}

/**
 * set(…, {merge:true}) merges nested maps field by field; update() replaces each named field (keys may be
 * dotted paths). Both become one MongoDB update on the `d.` fields.
 */
export function buildMongoUpdate(op: WriteOp, now: Date): Document {
  const u = emptyUpdate();
  const deep = op.kind === 'set'; // merge
  for (const [k, v] of Object.entries(op.data ?? {})) addField(u, `d.${k}`, v, now, deep);
  const out: Document = {};
  for (const [key, val] of Object.entries(u)) if (Object.keys(val).length) out[key] = val;
  return out;
}

export function pathInfo(path: string) {
  const parts = path.split('/');
  if (parts.length < 2 || parts.length % 2) throw new Error(`Not a document path: ${path}`);
  return {
    _col: parts.slice(0, -1).join('/'),
    _cid: parts[parts.length - 2],
    _docId: parts[parts.length - 1],
    _parent: parts.slice(0, -2).join('/'),
  };
}

export const skippedPath = (path: string) => path.split('/').some((seg, i) => i % 2 === 0 && MIRROR_SKIP.has(seg));

/** One write → MongoDB bulk operation on `fs_docs`. */
export function toBulkOp(op: WriteOp, now = new Date()): AnyBulkWriteOperation<MirrorDoc> {
  const meta = { ...pathInfo(op.path), _ts: now };
  if (op.kind === 'delete') return { deleteOne: { filter: { _id: op.path } } };
  if (op.kind === 'create' || (op.kind === 'set' && !op.merge)) {
    return { replaceOne: { filter: { _id: op.path }, replacement: { ...meta, d: resolveForReplace(op.data ?? {}, now) }, upsert: true } };
  }
  const update = buildMongoUpdate(op, now);
  update.$set = { ...(update.$set ?? {}), ...meta };
  return { updateOne: { filter: { _id: op.path }, update, upsert: true } };
}

export async function mirrorCollection() {
  const col = await mongoCollection<MirrorDoc>(MIRROR_COLLECTION);
  if (!indexesMade) {
    indexesMade = true;
    await Promise.all([col.createIndex({ _col: 1, _docId: 1 }), col.createIndex({ _cid: 1 })]).catch((e) => {
      indexesMade = false;
      console.error('[mirror] could not create indexes', e);
    });
  }
  return col;
}
let indexesMade = false;

/** Applies writes to the mirror, in order. */
export async function applyToMirror(ops: WriteOp[], now = new Date()) {
  const wanted = ops.filter((o) => !skippedPath(o.path));
  if (!wanted.length) return;
  const col = await mirrorCollection();
  await col.bulkWrite(wanted.map((o) => toBulkOp(o, now)), { ordered: true });
}

/* ---------------------------------------------------------------- live copy of server writes */

export const mirrorStats = {
  applied: 0,
  failed: 0,
  dropped: 0,
  lastAppliedAt: null as Date | null,
  lastError: null as string | null,
};

const MAX_QUEUE = 5000;
let queue: WriteOp[][] = [];
let draining = false;

function enqueue(ops: WriteOp[]) {
  if (!ops.length) return;
  if (queue.length >= MAX_QUEUE) {
    mirrorStats.dropped += ops.length;
    return;
  }
  queue.push(ops);
  if (!draining) void drain();
}

async function drain() {
  draining = true;
  while (queue.length) {
    const batch = queue.splice(0, 50).flat();
    try {
      await applyToMirror(batch);
      mirrorStats.applied += batch.length;
      mirrorStats.lastAppliedAt = new Date();
    } catch (e) {
      mirrorStats.failed += batch.length;
      mirrorStats.lastError = (e as Error).message ?? String(e);
      console.error('[mirror] MongoDB copy failed', e);
    }
  }
  draining = false;
}

/** Waits until queued copies are written (used before switching to MongoDB). */
export async function mirrorIdle(timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs;
  while ((draining || queue.length) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
}

function opFromBatchCall(kind: WriteKind, ref: { path: string }, args: unknown[]): WriteOp {
  if (kind === 'delete') return { kind, path: ref.path };
  if (kind === 'update') {
    const [first, ...rest] = args;
    if (isPlainMap(first)) return { kind, path: ref.path, data: first };
    // update(ref, 'field', value, 'field2', value2, …)
    const data: Record<string, unknown> = {};
    const pairs = [first, ...rest];
    for (let i = 0; i + 1 < pairs.length; i += 2) data[String(pairs[i])] = pairs[i + 1];
    return { kind, path: ref.path, data };
  }
  const opts = args[1] as { merge?: boolean; mergeFields?: unknown[] } | undefined;
  return { kind, path: ref.path, data: (args[0] ?? {}) as Record<string, unknown>, merge: !!(opts?.merge || opts?.mergeFields) };
}

let suppress: () => boolean = () => false;

/**
 * Hooks Firestore's WriteBatch (every set/update/delete/add, batch and transaction goes through it) so each
 * successful commit is copied into MongoDB. `shouldSkip()` lets copy-back turn it off for its own writes.
 */
export function installMirror(firestore: { batch(): object }, shouldSkip: () => boolean) {
  suppress = shouldSkip;
  const proto = Object.getPrototypeOf(firestore.batch()) as Record<string, any>;
  if (proto.__cdsMirror) return;
  proto.__cdsMirror = true;
  for (const kind of ['create', 'set', 'update', 'delete'] as const) {
    const original = proto[kind];
    proto[kind] = function (this: any, ref: { path: string }, ...args: unknown[]) {
      const result = original.call(this, ref, ...args);
      try {
        (this.__mirrorOps ??= []).push(opFromBatchCall(kind, ref, args));
      } catch (e) {
        console.error('[mirror] could not record write', e);
      }
      return result;
    };
  }
  const originalReset = proto._reset;
  proto._reset = function (this: any, ...args: unknown[]) {
    this.__mirrorOps = [];
    return originalReset.apply(this, args);
  };
  const originalCommit = proto._commit;
  proto._commit = async function (this: any, ...args: unknown[]) {
    const ops: WriteOp[] = [...(this.__mirrorOps ?? [])];
    this.__mirrorOps = [];
    const skip = suppress();
    const result = await originalCommit.apply(this, args);
    if (!skip) enqueue(ops);
    return result;
  };
}

/* ---------------------------------------------------------------- full copy */

export interface BackfillState {
  running: boolean;
  startedAt: Date | null;
  finishedAt: Date | null;
  docs: number;
  removed: number;
  error: string | null;
}

export const backfillState: BackfillState = { running: false, startedAt: null, finishedAt: null, docs: 0, removed: 0, error: null };

type FsDoc = { ref: { path: string }; data(): Record<string, unknown> | undefined };
type FsQuery = { limit(n: number): FsQuery; startAfter(d: unknown): FsQuery; get(): Promise<{ docs: FsDoc[] }> };
interface FsLike {
  listCollections(): Promise<{ id: string }[]>;
  collection(p: string): FsQuery;
  collectionGroup(id: string): FsQuery;
}

/** Reads every Firestore document once (1 read each) and refreshes the MongoDB copy. */
export async function runBackfill(firestore: FsLike, onDone?: (s: BackfillState) => Promise<void>) {
  if (backfillState.running) return backfillState;
  const runId = `bf_${Date.now()}`;
  Object.assign(backfillState, { running: true, startedAt: new Date(), finishedAt: null, docs: 0, removed: 0, error: null });
  const startedAt = backfillState.startedAt!;
  (async () => {
    const col = await mirrorCollection();
    const copyQuery = async (q: FsQuery) => {
      let last: FsDoc | null = null;
      for (;;) {
        const page: { docs: FsDoc[] } = await (last ? q.startAfter(last) : q).limit(300).get();
        if (!page.docs.length) break;
        const ops = page.docs
          .filter((d: FsDoc) => !skippedPath(d.ref.path))
          .map((d: FsDoc) => {
            const now = new Date();
            const replacement = { ...pathInfo(d.ref.path), _ts: now, _bf: runId, d: resolveForReplace(d.data() ?? {}, now) };
            const bulk: AnyBulkWriteOperation<MirrorDoc> = { replaceOne: { filter: { _id: d.ref.path }, replacement, upsert: true } };
            return bulk;
          });
        if (ops.length) await col.bulkWrite(ops, { ordered: false });
        backfillState.docs += ops.length;
        last = page.docs[page.docs.length - 1];
        if (page.docs.length < 300) break;
      }
    };
    const top = (await firestore.listCollections()).map((c) => c.id).filter((id) => !MIRROR_SKIP.has(id));
    for (const id of top) await copyQuery(firestore.collection(id));
    for (const id of MIRROR_SUBCOLLECTIONS) await copyQuery(firestore.collectionGroup(id));
    // Documents deleted from Firestore since they were copied (and not touched by a live copy since).
    const gone = await col.deleteMany({ _cid: { $in: [...top, ...MIRROR_SUBCOLLECTIONS] }, _bf: { $ne: runId }, _ts: { $lt: startedAt } });
    backfillState.removed = gone.deletedCount ?? 0;
  })()
    .catch((e) => {
      backfillState.error = (e as Error).message ?? String(e);
      console.error('[mirror] full copy failed', e);
    })
    .finally(async () => {
      backfillState.running = false;
      backfillState.finishedAt = new Date();
      console.log(`[mirror] full copy finished: ${backfillState.docs} docs, ${backfillState.removed} removed, error=${backfillState.error}`);
      await onDone?.(backfillState).catch((e) => console.error('[mirror] could not save full-copy result', e));
    });
  return backfillState;
}
