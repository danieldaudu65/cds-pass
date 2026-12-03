/**
 * MONGODB STAND-IN FOR FIRESTORE (admin pages only)
 * --------------------------------------------------------------------------------------
 * While CDS Pass is switched to MongoDB, the admin handlers get this object instead of Firestore.
 * It reads the copy in `fs_docs` (mirror.ts) and supports the parts of the Firestore API the admin
 * handlers use: doc/collection/where/orderBy/limit/count/get, getAll, batch, runTransaction.
 *
 * Every write made here is also put in `fs_pending`, in order, so it can be copied back into
 * Firestore once Firestore works again (dbMode.ts → copyBack).
 * ====================================================================================== */
import { randomBytes } from 'crypto';
import type { Document, Filter, Sort } from 'mongodb';
import { FieldPath, GeoPoint, Timestamp } from 'firebase-admin/firestore';
import { mongoCollection } from './mongo';
import { applyToMirror, isPlainMap, isTimestamp, mirrorCollection, sentinelOf, toMongo, type MirrorDoc, type WriteKind, type WriteOp } from './mirror';

export const PENDING_COLLECTION = 'fs_pending';

/* ---------------------------------------------------------------- values back to Firestore shapes */

function fromMongo(v: unknown, store: MongoFirestore): unknown {
  if (v === null || v === undefined || typeof v !== 'object') return v;
  if (v instanceof Date) return Timestamp.fromDate(v);
  if (Buffer.isBuffer(v)) return v;
  if (Array.isArray(v)) return v.map((x) => fromMongo(x, store));
  const o = v as Record<string, unknown>;
  if (typeof o.__ref === 'string' && Object.keys(o).length === 1) return store.doc(o.__ref);
  if (Array.isArray(o.__geo) && Object.keys(o).length === 1) return new GeoPoint(Number(o.__geo[0]), Number(o.__geo[1]));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = fromMongo(x, store);
  return out;
}

/* ---------------------------------------------------------------- pending writes (for copy-back) */

/** JSON that keeps Dates, document references and FieldValues, for the copy-back queue. */
export function encodePending(v: unknown, now: Date): unknown {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== 'object') return v;
  const s = sentinelOf(v);
  if (s) return s.fv === 'serverTimestamp' ? { __date: now.toISOString() } : { __fv: s.fv, ...(s.fv === 'increment' ? { n: s.n } : {}), ...('v' in s ? { v: s.v.map((x) => encodePending(x, now)) } : {}) };
  if (v instanceof Date) return { __date: v.toISOString() };
  if (isTimestamp(v)) return { __date: v.toDate().toISOString() };
  const m = toMongo(v);
  if (m && typeof m === 'object' && !Array.isArray(m) && !isPlainMap(v)) return m; // refs, geo points
  if (Array.isArray(v)) return v.map((x) => encodePending(x, now));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = encodePending(x, now);
  return out;
}

async function recordPending(ops: WriteOp[], by: string) {
  if (!ops.length) return;
  const now = new Date();
  const col = await mongoCollection<Document>(PENDING_COLLECTION);
  // Stored as JSON text so map keys with dots (update paths like "kinds.broadcast") are kept as they are.
  await col.insertMany(
    ops.map((o, i) => ({
      at: now,
      seq: now.getTime() * 1000 + i,
      by,
      kind: o.kind,
      path: o.path,
      merge: !!o.merge,
      data: o.data ? JSON.stringify(encodePending(o.data, now)) : null,
    })),
    { ordered: true },
  );
}

/* ---------------------------------------------------------------- errors like Firestore's */

function fsError(code: number, message: string) {
  return Object.assign(new Error(message), { code });
}

/* ---------------------------------------------------------------- snapshots */

class DocSnap {
  constructor(
    public readonly ref: DocRef,
    private readonly raw: Document | null,
    private readonly store: MongoFirestore,
  ) {}
  get id() {
    return this.ref.id;
  }
  get exists() {
    return !!this.raw;
  }
  data(): Record<string, any> | undefined {
    return this.raw ? (fromMongo(this.raw.d ?? {}, this.store) as Record<string, any>) : undefined;
  }
  get(field: string | FieldPath) {
    let cur: any = this.data();
    for (const k of String(field).split('.')) cur = cur?.[k];
    return cur;
  }
  get updateTime() {
    return this.raw?._ts instanceof Date ? Timestamp.fromDate(this.raw._ts) : undefined;
  }
  get createTime() {
    return this.updateTime;
  }
  get readTime() {
    return Timestamp.now();
  }
}

class QuerySnap {
  constructor(public readonly docs: DocSnap[]) {}
  get empty() {
    return this.docs.length === 0;
  }
  get size() {
    return this.docs.length;
  }
  forEach(cb: (d: DocSnap) => void) {
    this.docs.forEach(cb);
  }
}

/* ---------------------------------------------------------------- references and queries */

type Op = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not-in' | 'array-contains' | 'array-contains-any';

function isDocumentIdField(field: unknown) {
  if (field === '__name__') return true;
  try {
    return field instanceof FieldPath && field.isEqual(FieldPath.documentId());
  } catch {
    return false;
  }
}

function fieldKey(field: string | FieldPath): string {
  return isDocumentIdField(field) ? '_docId' : `d.${String(field)}`;
}

function condition(op: Op, value: unknown): unknown {
  const v = toMongo(value);
  switch (op) {
    case '==':
      return { $eq: v };
    case '!=':
      return { $ne: v, $exists: true };
    case '<':
      return { $lt: v };
    case '<=':
      return { $lte: v };
    case '>':
      return { $gt: v };
    case '>=':
      return { $gte: v };
    case 'in':
      return { $in: v as unknown[] };
    case 'not-in':
      return { $nin: v as unknown[], $exists: true };
    case 'array-contains':
      return { $elemMatch: { $eq: v } };
    case 'array-contains-any':
      return { $elemMatch: { $in: v as unknown[] } };
  }
  throw fsError(3, `Unsupported query operator ${op}`);
}

class Query {
  constructor(
    protected readonly store: MongoFirestore,
    protected readonly base: Filter<MirrorDoc>,
    protected readonly filters: Filter<MirrorDoc>[] = [],
    protected readonly order: [string, 1 | -1][] = [],
    protected readonly max: number | null = null,
  ) {}
  protected clone(changes: { filters?: Filter<MirrorDoc>[]; order?: [string, 1 | -1][]; max?: number | null }) {
    return new Query(this.store, this.base, changes.filters ?? this.filters, changes.order ?? this.order, changes.max === undefined ? this.max : changes.max);
  }
  where(field: string | FieldPath, op: Op, value: unknown): Query {
    const key = fieldKey(field);
    const val = key === '_docId' && typeof value === 'string' && value.includes('/') ? value.split('/').pop() : key === '_docId' && value && typeof value === 'object' && 'id' in (value as object) ? (value as { id: string }).id : value;
    const cond = key === '_docId' && Array.isArray(val) ? condition(op, val.map((x) => (typeof x === 'string' ? x.split('/').pop() : (x as { id: string }).id))) : condition(op, val);
    return this.clone({ filters: [...this.filters, { [key]: cond } as Filter<MirrorDoc>] });
  }
  orderBy(field: string | FieldPath, dir: 'asc' | 'desc' = 'asc'): Query {
    return this.clone({ order: [...this.order, [fieldKey(field), dir === 'desc' ? -1 : 1]] });
  }
  limit(n: number): Query {
    return this.clone({ max: n });
  }
  private filter(): Filter<MirrorDoc> {
    return this.filters.length ? { $and: [this.base, ...this.filters] } : this.base;
  }
  async get(): Promise<QuerySnap> {
    const col = await mirrorCollection();
    const sort: Sort = Object.fromEntries([...this.order, ...(this.order.some(([k]) => k === '_docId') ? [] : ([['_docId', 1]] as const))]);
    let cursor = col.find(this.filter()).sort(sort);
    if (this.max != null) cursor = cursor.limit(this.max);
    const rows = await cursor.toArray();
    return new QuerySnap(rows.map((r) => new DocSnap(this.store.doc(String(r._id)), r, this.store)));
  }
  count() {
    return {
      get: async () => {
        const col = await mirrorCollection();
        const n = await col.countDocuments(this.filter(), this.max != null ? { limit: this.max } : {});
        return { data: () => ({ count: n }) };
      },
    };
  }
  /** Not used by the admin pages; listed so a mistake fails with a clear message. */
  onSnapshot(): never {
    throw fsError(12, 'Live updates are not available while CDS Pass is using MongoDB.');
  }
}

class CollectionRef extends Query {
  constructor(
    store: MongoFirestore,
    public readonly path: string,
  ) {
    super(store, { _col: path });
  }
  get id() {
    return this.path.split('/').pop()!;
  }
  get parent() {
    const parts = this.path.split('/');
    return parts.length > 1 ? this.store.doc(parts.slice(0, -1).join('/')) : null;
  }
  doc(id?: string) {
    return this.store.doc(`${this.path}/${id ?? randomBytes(15).toString('base64url').slice(0, 20)}`);
  }
  async add(data: Record<string, unknown>) {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }
}

class DocRef {
  constructor(
    private readonly store: MongoFirestore,
    public readonly path: string,
  ) {
    if (path.split('/').length % 2) throw fsError(3, `Not a document path: ${path}`);
  }
  get id() {
    return this.path.split('/').pop()!;
  }
  get parent() {
    return this.store.collection(this.path.split('/').slice(0, -1).join('/'));
  }
  get firestore() {
    return this.store;
  }
  collection(id: string) {
    return this.store.collection(`${this.path}/${id}`);
  }
  isEqual(other: { path?: string }) {
    return other?.path === this.path;
  }
  async get() {
    const col = await mirrorCollection();
    return new DocSnap(this, await col.findOne({ _id: this.path as any }), this.store);
  }
  set(data: Record<string, unknown>, options?: { merge?: boolean; mergeFields?: unknown[] }) {
    return this.store.write([{ kind: 'set', path: this.path, data, merge: !!(options?.merge || options?.mergeFields) }]);
  }
  create(data: Record<string, unknown>) {
    return this.store.write([{ kind: 'create', path: this.path, data }]);
  }
  update(first: Record<string, unknown> | string | FieldPath, ...rest: unknown[]) {
    return this.store.write([{ kind: 'update', path: this.path, data: updateData(first, rest) }]);
  }
  delete() {
    return this.store.write([{ kind: 'delete', path: this.path }]);
  }
  listCollections() {
    return Promise.resolve([]);
  }
  onSnapshot(): never {
    throw fsError(12, 'Live updates are not available while CDS Pass is using MongoDB.');
  }
}

function updateData(first: Record<string, unknown> | string | FieldPath, rest: unknown[]): Record<string, unknown> {
  if (isPlainMap(first)) return first;
  const pairs = [first, ...rest];
  const data: Record<string, unknown> = {};
  for (let i = 0; i + 1 < pairs.length; i += 2) data[String(pairs[i])] = pairs[i + 1];
  return data;
}

class Batch {
  private ops: WriteOp[] = [];
  constructor(private readonly store: MongoFirestore) {}
  private add(kind: WriteKind, ref: DocRef, data?: Record<string, unknown>, merge?: boolean) {
    this.ops.push({ kind, path: ref.path, data, merge });
    return this;
  }
  set(ref: DocRef, data: Record<string, unknown>, options?: { merge?: boolean; mergeFields?: unknown[] }) {
    return this.add('set', ref, data, !!(options?.merge || options?.mergeFields));
  }
  create(ref: DocRef, data: Record<string, unknown>) {
    return this.add('create', ref, data);
  }
  update(ref: DocRef, first: Record<string, unknown> | string, ...rest: unknown[]) {
    return this.add('update', ref, updateData(first, rest));
  }
  delete(ref: DocRef) {
    return this.add('delete', ref);
  }
  async commit() {
    await this.store.write(this.ops);
    return this.ops.map(() => ({ writeTime: Timestamp.now() }));
  }
}

/* ---------------------------------------------------------------- the stand-in itself */

export class MongoFirestore {
  /** Who is acting, saved with each queued write. */
  constructor(private readonly by: () => string = () => 'admin') {}

  doc(path: string) {
    return new DocRef(this, path.replace(/^\/+|\/+$/g, ''));
  }
  collection(path: string) {
    return new CollectionRef(this, path.replace(/^\/+|\/+$/g, ''));
  }
  collectionGroup(id: string) {
    return new Query(this, { _cid: id });
  }
  async getAll(...args: unknown[]) {
    const refs = args.filter((a): a is DocRef => a instanceof DocRef);
    if (!refs.length) return [];
    const col = await mirrorCollection();
    const rows = await col.find({ _id: { $in: refs.map((r) => r.path) as any[] } }).toArray();
    const byId = new Map(rows.map((r) => [String(r._id), r]));
    return refs.map((r) => new DocSnap(r, byId.get(r.path) ?? null, this));
  }
  batch() {
    return new Batch(this);
  }
  bulkWriter(): never {
    throw fsError(12, 'Bulk writes are not available while CDS Pass is using MongoDB.');
  }
  async listCollections() {
    const col = await mirrorCollection();
    const ids: string[] = await col.distinct('_cid', { _parent: '' });
    return ids.map((id) => this.collection(id));
  }
  /** Not atomic like Firestore, but the admin pages only use simple read-then-write transactions. */
  async runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    const tx = new Transaction(this);
    const result = await fn(tx);
    await this.write(tx.ops);
    return result;
  }

  /** Applies writes to the MongoDB copy and queues them for copy-back into Firestore. */
  async write(ops: WriteOp[]) {
    if (!ops.length) return;
    const col = await mirrorCollection();
    for (const o of ops) {
      if (o.kind === 'create' && (await col.countDocuments({ _id: o.path as any }, { limit: 1 }))) {
        throw fsError(6, `Document already exists: ${o.path}`);
      }
      if (o.kind === 'update' && !(await col.countDocuments({ _id: o.path as any }, { limit: 1 }))) {
        throw fsError(5, `No document to update: ${o.path}`);
      }
    }
    await recordPending(ops, this.by());
    // Writes to skipped collections (e.g. logs) are only queued for Firestore; the copy never holds them.
    await applyToMirror(ops);
  }
}

class Transaction {
  ops: WriteOp[] = [];
  constructor(private readonly store: MongoFirestore) {}
  get(refOrQuery: DocRef | Query) {
    return refOrQuery.get();
  }
  getAll(...refs: DocRef[]) {
    return this.store.getAll(...refs);
  }
  set(ref: DocRef, data: Record<string, unknown>, options?: { merge?: boolean; mergeFields?: unknown[] }) {
    this.ops.push({ kind: 'set', path: ref.path, data, merge: !!(options?.merge || options?.mergeFields) });
    return this;
  }
  create(ref: DocRef, data: Record<string, unknown>) {
    this.ops.push({ kind: 'create', path: ref.path, data });
    return this;
  }
  update(ref: DocRef, first: Record<string, unknown> | string, ...rest: unknown[]) {
    this.ops.push({ kind: 'update', path: ref.path, data: updateData(first, rest) });
    return this;
  }
  delete(ref: DocRef) {
    this.ops.push({ kind: 'delete', path: ref.path });
    return this;
  }
}
