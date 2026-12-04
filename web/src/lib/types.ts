import type { Timestamp } from 'firebase/firestore';

export type Role = 'member' | 'exco';
export type MemberStatus = 'pending' | 'approved' | 'rejected';

export interface Profile {
  uid: string;
  stateCode: string;
  fullName: string;
  phone: string;
  photoURL: string | null;
  groupId: string;
  role: Role;
  status: MemberStatus;
  fcmTokens?: string[];
  createdAt?: Timestamp;
  /** Set when an exco removed this person from the group (status becomes 'rejected'). */
  removedReason?: string;
  removedByName?: string;
  removedAt?: Timestamp;
}

export interface Group {
  id: string;
  createdBy: string;
  mainExcoUid?: string | null;
  mainExcoStateCode?: string | null;
  name: string;
  lga: string;
  state: string;
  joinCode: string;
  batchSize: number;
  venue: { lat: number; lng: number; radiusM: number } | null;
  payout?: { bankName: string; accountName: string; last4: string } | null;
}

export interface Dues {
  id: string;
  title: string;
  amountKobo: number;
  /** Collection date (YYYY-MM-DD). */
  dueDate: string | null;
  /** Members must pay before they can get a number, from the collection date. */
  requiredForCheckIn?: boolean;
  active: boolean;
  createdAt?: Timestamp;
}

/** groups/{gid}/dues/{duesId}/status/{uid} */
export interface DuesStatus {
  uid: string;
  status: 'paid' | 'cash_pending' | 'disputed';
  method: 'online' | 'cash';
  amountKobo: number;
  reference: string;
  fullName: string;
  stateCode: string;
  recordedByName?: string;
  paidAt?: Timestamp;
  recordedAt?: Timestamp;
}

export interface Payment {
  id: string;
  reference: string;
  uid: string;
  duesId: string;
  duesTitle: string;
  amountKobo: number;
  feeKobo: number;
  paystackKobo?: number;
  totalKobo: number;
  method: 'online' | 'cash';
  status: 'pending' | 'paid' | 'awaiting_member' | 'disputed';
  recordedByName?: string;
  createdAt?: Timestamp;
  paidAt?: Timestamp;
}

export type Batch =
  | { kind: 'priority'; seq: number; calledAt?: Timestamp }
  | { kind: 'regular'; seq: number; from: number; to: number; calledAt?: Timestamp };

export interface Session {
  id: string;
  status: 'open' | 'closed';
  nextNumber?: number;
  nextPriority?: number;
  lastTo: number;
  batchSeq: number;
  batch: Batch | null;
  /** Goes up when the main exco gives a number by hand; the door screen fetches a new code. */
  doorEpoch?: number;
  /** Meeting started on paper: numbers 1 … paperUpTo are for the paper list; the app starts at paperUpTo + 1. */
  paperUpTo?: number;
}

export interface Attendee {
  uid: string;
  number: number;
  priority: boolean;
  pNumber: number | null;
  status: 'waiting' | 'done';
  /** 'paper': entered by an exco from the paper list (meeting started on paper). */
  method: 'self' | 'offline' | 'card' | 'manual' | 'paper';
  /** Paper list: the number they had from the app before an exco moved them to their paper number. */
  movedFrom?: number;
  checkedInAt?: Timestamp;
  doneAt?: Timestamp;
  doneBy?: string;
  doneByName?: string;
  /** Marked passed in a batch ("Mark passed" / "first N"). */
  doneBulk?: boolean;
  /** Tight security: got a later number because of cheat strikes. */
  lateLane?: boolean;
  fullName: string;
  stateCode: string;
  photoURL: string | null;
}

export interface PublicMember {
  uid: string;
  fullName: string;
  stateCode: string;
  photoURL: string | null;
  status: MemberStatus;
  role: Role;
}

export type TableResult = 'your_turn' | 'not_turn' | 'already_done' | 'not_checked_in' | 'not_started';

export interface TableCheckResponse {
  result: TableResult;
  member: PublicMember;
  batch: Batch | null;
  number?: number;
  priority?: boolean;
  pNumber?: number | null;
  doneAt?: number | null;
}

export interface LogEntry {
  id: string;
  at?: Timestamp;
  atMs?: number | null;
  by: string;
  action: string;
  target?: string;
  stateCode?: string;
  [k: string]: unknown;
}

/** One person's place in one CDS group (people can be in several, e.g. their CDS + General CDS). */
export interface Membership {
  id?: string;
  gid: string;
  uid: string;
  groupName: string;
  fullName: string;
  stateCode: string;
  phone: string | null;
  photoURL: string | null;
  role: Role;
  status: MemberStatus;
  createdAt?: Timestamp;
  approvedAt?: Timestamp;
  /** Set when an exco removed this person from the group (status becomes 'rejected'). */
  removedReason?: string;
  removedByName?: string;
  removedAt?: Timestamp;
}

/** What a member's tag shows. 'expired' = the meeting it belonged to has been closed. */
export type TagStatus = 'none' | 'waiting' | 'turn' | 'done' | 'expired';
