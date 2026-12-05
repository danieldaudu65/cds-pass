import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/Avatar';
import { ExcoHeader } from '../../components/ExcoHeader';
import { MemberCard } from '../../components/MemberCard';
import { QRScan } from '../../components/QRScan';
import { Button, ErrorBox, Icon, Page, Pill, Select } from '../../components/ui';
import { dateTime, downloadSheet } from '../../lib/exportSheet';
import { whatsappLink } from '../../lib/whatsapp';
import { useMe } from '../../hooks/useAuth';
import { useGroup, useGroupMembers } from '../../hooks/useLive';
import { api } from '../../lib/api';
import { errorText } from '../../lib/firebase';
import { parseQR } from '../../lib/rules';
import { toast } from '../../lib/toast';
import type { Profile } from '../../lib/types';

type Filter = 'pending' | 'approved' | 'excos' | 'removed';

/** Quick reasons for removing someone (an exco can also type their own). */
const REMOVE_REASONS = ['Approved by mistake', 'Not in this CDS', 'Duplicate account', 'Wrong details'];
type Sort = 'name' | 'newest' | 'code';

/** "LA/26B/1142" → "26B" (the NYSC batch). */
const batchOf = (stateCode: string) => stateCode.split('/')[1] ?? '';
const timeOf = (m: Profile) => {
  const t = (m as unknown as { createdAt?: { toMillis?: () => number } }).createdAt;
  return typeof t?.toMillis === 'function' ? t.toMillis() : 0;
};

export default function Members() {
  const me = useMe();
  const group = useGroup(me.groupId);
  const members = useGroupMembers(me.groupId);
  const mainUid = group?.mainExcoUid ?? group?.createdBy;
  const isMainExco = mainUid === me.uid;
  const [filter, setFilter] = useState<Filter>('pending');
  const [search, setSearch] = useState('');
  const [batch, setBatch] = useState<string>('all');
  const [noPhotoOnly, setNoPhotoOnly] = useState(false);
  const [sort, setSort] = useState<Sort>('name');
  const [selected, setSelected] = useState<Profile | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState('');

  // Opening someone from far down a long list: bring their card into view.
  useEffect(() => {
    if (selected) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [selected]);

  const counts = useMemo(
    () => ({
      pending: members?.filter((m) => m.status === 'pending').length ?? 0,
      approved: members?.filter((m) => m.status === 'approved').length ?? 0,
      excos: members?.filter((m) => m.role === 'exco').length ?? 0,
      removed: members?.filter((m) => m.status === 'rejected').length ?? 0,
    }),
    [members],
  );

  // Members in the current tab, before the batch / photo filters (used for the chip counts).
  const inTab = useMemo(
    () =>
      (members ?? []).filter((m) =>
        filter === 'pending'
          ? m.status === 'pending'
          : filter === 'excos'
            ? m.role === 'exco'
            : filter === 'removed'
              ? m.status === 'rejected'
              : m.status === 'approved',
      ),
    [members, filter],
  );

  // Batches that actually exist in this tab, e.g. [["26A", 12], ["26B", 30]].
  const batches = useMemo(() => {
    const c = new Map<string, number>();
    for (const m of inTab) {
      const b = batchOf(m.stateCode);
      if (b) c.set(b, (c.get(b) ?? 0) + 1);
    }
    return [...c.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [inTab]);

  const list = useMemo(() => {
    // Search ignores slashes and spaces, so "26b1142", "26B/1142" and "1142" all find LA/26B/1142.
    const q = search.trim().toLowerCase().replace(/[\s/-]/g, '');
    const rows = inTab
      .filter((m) => batch === 'all' || batchOf(m.stateCode) === batch)
      .filter((m) => !noPhotoOnly || !m.photoURL)
      .filter(
        (m) =>
          !q ||
          m.fullName.toLowerCase().replace(/\s/g, '').includes(q) ||
          m.stateCode.toLowerCase().replace(/[\s/-]/g, '').includes(q) ||
          (m.phone ?? '').replace(/\D/g, '').includes(q.replace(/^0/, '')),
      );
    return [...rows].sort((a, b) =>
      sort === 'newest' ? timeOf(b) - timeOf(a) : sort === 'code' ? a.stateCode.localeCompare(b.stateCode, undefined, { numeric: true }) : a.fullName.localeCompare(b.fullName),
    );
  }, [inTab, batch, noPhotoOnly, search, sort]);

  const filtersOn = batch !== 'all' || noPhotoOnly || search.trim() !== '';

  async function run(label: string, fn: () => Promise<unknown>, done: string) {
    setError('');
    setBusy(label);
    try {
      await fn();
      toast(done, 'success', selected?.fullName);
      setSelected(null);
      setRemoving(false);
      setReason('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  function resetPin() {
    if (!selected) return;
    const pin = prompt(`New 6-digit PIN for ${selected.fullName}:\n(Only after checking their NYSC ID card)`);
    if (pin == null) return;
    if (!/^\d{6}$/.test(pin)) return setError('The PIN must be 6 digits.');
    void run('pin', () => api.resetPin({ uid: selected.uid, pin }), 'PIN reset. Tell them their new PIN privately.');
  }

  return (
    <>
      <ExcoHeader title="Members" sub={`${counts.approved} approved · ${counts.pending} waiting`}>
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/10 p-1">
          {(['pending', 'approved', 'excos'] as Filter[]).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`relative h-11 rounded-xl text-sm font-bold capitalize ${filter === f ? 'text-brand' : 'text-white'}`}>
              {filter === f && <motion.span layoutId="mem-tab" className="absolute inset-0 rounded-xl bg-white" />}
              <span className="relative">
                {f === 'pending' ? 'To approve' : f} ({counts[f]})
              </span>
            </button>
          ))}
        </div>
      </ExcoHeader>

      <Page className="space-y-4">
        {/* No "wait": the person's card must never depend on the list finishing an exit animation. */}
        <AnimatePresence initial={false}>
          {selected ? (
            <motion.div key="sel">
              <MemberCard
                member={selected}
                tone={selected.status === 'pending' ? 'warn' : selected.status === 'rejected' ? 'bad' : 'neutral'}
                headline={
                  selected.status === 'pending'
                    ? 'Check their NYSC ID card'
                    : selected.status === 'rejected'
                      ? selected.removedReason
                        ? 'Removed from this CDS'
                        : 'Not approved'
                      : selected.role === 'exco'
                        ? 'Exco'
                        : 'Member'
                }
                detail={
                  selected.status === 'pending'
                    ? 'Name, state code and face must match the card.'
                    : selected.status === 'rejected' && selected.removedReason
                      ? `Reason: ${selected.removedReason}${selected.removedByName ? ` · by ${selected.removedByName}` : ''}`
                      : selected.phone
                }
              >
                {selected.status === 'pending' && (
                  <>
                    <Button loading={busy === 'approve'} onClick={() => run('approve', () => api.approveMember({ uid: selected.uid, approve: true }), 'Approved')}>
                      <Icon name="check" /> Approve
                    </Button>
                    <Button variant="danger" loading={busy === 'reject'} onClick={() => run('reject', () => api.approveMember({ uid: selected.uid, approve: false }), 'Rejected')}>
                      <Icon name="x" /> Reject
                    </Button>
                  </>
                )}
                {selected.status === 'approved' && selected.uid !== me.uid && isMainExco && (
                  <Button
                    variant="outline"
                    loading={busy === 'role'}
                    onClick={() =>
                      run(
                        'role',
                        () => api.setRole({ uid: selected.uid, role: selected.role === 'exco' ? 'member' : 'exco' }),
                        selected.role === 'exco' ? 'Removed as exco' : 'Made exco',
                      )
                    }
                  >
                    {selected.role === 'exco' ? 'Remove as exco' : 'Make exco'}
                  </Button>
                )}
                {selected.status === 'approved' && selected.uid !== me.uid && group && !isMainExco && (
                  <p className="rounded-xl bg-line px-3 py-2 text-sm text-muted">
                    Only the main exco who created this CDS group can change exco roles.
                  </p>
                )}
                {selected.status === 'approved' && (
                  <Button variant="ghost" loading={busy === 'pin'} onClick={resetPin}>
                    Reset PIN
                  </Button>
                )}
                {selected.status === 'rejected' && (
                  <Button loading={busy === 'approve'} onClick={() => run('approve', () => api.approveMember({ uid: selected.uid, approve: true }), 'Approved again')}>
                    <Icon name="check" /> Approve again
                  </Button>
                )}
                {selected.status === 'approved' &&
                  selected.uid !== me.uid &&
                  selected.uid !== mainUid &&
                  (selected.role !== 'exco' || isMainExco) &&
                  (removing ? (
                    <div className="space-y-2 rounded-2xl border-2 border-bad/40 p-3 text-left">
                      <p className="text-sm font-bold">Why are you removing {selected.fullName}?</p>
                      <div className="flex flex-wrap gap-2">
                        {REMOVE_REASONS.map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setReason(r)}
                            className={`rounded-full px-3 py-1.5 text-xs font-bold ${reason === r ? 'bg-bad text-white' : 'bg-line text-ink'}`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      <textarea
                        className="input min-h-[72px] py-3"
                        maxLength={200}
                        placeholder="Or type the reason"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        aria-label="Reason for removing"
                      />
                      <p className="text-xs text-muted">They’ll see this reason. They also lose today’s place in the queue if they’re still waiting.</p>
                      <Button
                        variant="danger"
                        disabled={reason.trim().length < 3}
                        loading={busy === 'remove'}
                        onClick={() =>
                          run('remove', () => api.removeMember({ uid: selected.uid, reason: reason.trim() }), 'Removed from this CDS')
                        }
                      >
                        Remove {selected.fullName.split(' ')[0]}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setRemoving(false);
                          setReason('');
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button variant="outline" className="!border-bad !text-bad" onClick={() => setRemoving(true)}>
                      Remove from this CDS
                    </Button>
                  ))}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSelected(null);
                    setRemoving(false);
                    setReason('');
                  }}
                >
                  Back to list
                </Button>
              </MemberCard>
            </motion.div>
          ) : scanning ? (
            <motion.div key="scan" className="space-y-3">
              <QRScan
                className="aspect-square w-full"
                onResult={(t) => {
                  const q = parseQR(t);
                  const m = q?.type === 'member' ? members?.find((x) => x.uid === q.uid) : undefined;
                  if (m) {
                    setSelected(m);
                    setScanning(false);
                  } else setError('That code is not a member of your CDS group.');
                }}
              />
              <Button variant="outline" onClick={() => setScanning(false)}>
                Close camera
              </Button>
            </motion.div>
          ) : (
            <motion.div key="list" className="space-y-3">
              {filter === 'removed' ? (
                <div className="flex items-center justify-between gap-2 rounded-2xl bg-bad-bg px-4 py-3">
                  <p className="text-sm font-bold text-bad">Removed &amp; not approved ({counts.removed})</p>
                  <button type="button" onClick={() => setFilter('approved')} className="text-sm font-bold text-green">
                    ← Back
                  </button>
                </div>
              ) : (
                counts.removed > 0 && (
                  <button type="button" onClick={() => setFilter('removed')} className="text-sm font-bold text-muted underline">
                    Removed &amp; not approved ({counts.removed}) →
                  </button>
                )
              )}
              <div className="flex gap-2">
                <input className="input flex-1" placeholder="Search name, state code or phone" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search members" />
                <button onClick={() => setScanning(true)} aria-label="Scan member code" className="grid h-14 w-14 place-items-center rounded-2xl bg-green text-white">
                  <Icon name="scan" />
                </button>
                <button
                  aria-label="Download this list for Excel"
                  disabled={!list.length}
                  onClick={() => {
                    downloadSheet(
                      `members-${filter}-${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })}`,
                      ['Full name', 'State code', 'Batch', 'Phone', 'Role', 'Status', 'Has photo', 'Joined'],
                      list.map((m) => [
                        m.fullName,
                        m.stateCode,
                        m.stateCode.split('/')[1] ?? '',
                        m.phone,
                        m.role === 'exco' ? 'Exco' : 'Member',
                        m.status,
                        m.photoURL ? 'Yes' : 'No',
                        dateTime((m as unknown as { createdAt?: { toDate: () => Date } }).createdAt),
                      ]),
                    );
                    toast(`${list.length} ${list.length === 1 ? 'person' : 'people'} downloaded`, 'success', 'Open it in Excel or Google Sheets.');
                  }}
                  className="grid h-14 w-14 place-items-center rounded-2xl bg-green-light text-lg font-extrabold text-green disabled:opacity-40"
                >
                  ⬇
                </button>
                <Link
                  to="/exco/gallery"
                  aria-label="Photo gallery (PDF)"
                  title="Photo gallery (PDF)"
                  className="grid h-14 w-14 place-items-center rounded-2xl bg-gold-bg text-xl"
                >
                  🖼️
                </Link>
              </div>

              {/* Batch chips (26A, 26B, 26C …), no-photo filter and sort */}
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                {[['all', inTab.length] as [string, number], ...batches].map(([b, n]) => (
                  <button
                    key={b}
                    onClick={() => setBatch(b)}
                    className={`h-10 shrink-0 rounded-full px-4 text-sm font-bold transition-colors ${
                      batch === b ? 'bg-green text-white' : 'bg-card text-ink shadow-card'
                    }`}
                  >
                    {/* Plain highlight: a sliding (layoutId) highlight here could stall the list's exit animation
                        after a batch was picked, so tapping a person froze the page. */}
                    <span>
                      {b === 'all' ? 'All batches' : `Batch ${b}`} <span className="opacity-70">{n}</span>
                    </span>
                  </button>
                ))}
                <button
                  onClick={() => setNoPhotoOnly((v) => !v)}
                  className={`h-10 shrink-0 rounded-full px-4 text-sm font-bold ${noPhotoOnly ? 'bg-warn text-white' : 'bg-card text-warn shadow-card'}`}
                >
                  No photo
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted">
                  {list.length} {list.length === 1 ? 'person' : 'people'}
                  {filtersOn && (
                    <button
                      onClick={() => {
                        setBatch('all');
                        setNoPhotoOnly(false);
                        setSearch('');
                      }}
                      className="ml-2 font-bold text-green"
                    >
                      Clear filters
                    </button>
                  )}
                </span>
                <Select<Sort>
                  size="sm"
                  className="w-40"
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: 'name', label: 'Name A–Z' },
                    { value: 'code', label: 'State code' },
                    { value: 'newest', label: 'Newest first' },
                  ]}
                />
              </div>

              {members === undefined ? (
                <div className="card h-40 animate-pulse" />
              ) : list.length === 0 ? (
                <div className="card text-center text-sm text-muted">
                  {filtersOn ? 'Nobody matches these filters.' : filter === 'pending' ? 'Nobody is waiting for approval.' : 'No members here yet.'}
                </div>
              ) : (
                <ul className="card divide-y divide-line !p-0">
                  {list.map((m) => (
                    <li key={m.uid} className="flex items-center">
                      <button onClick={() => setSelected(m)} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left">
                        <Avatar src={m.photoURL} name={m.fullName} size={44} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold">{m.fullName}</p>
                          <p className="text-xs text-muted">
                            {m.stateCode}
                            {!m.photoURL && <span className="font-bold text-warn"> · No photo yet</span>}
                          </p>
                        </div>
                        {m.role === 'exco' && <Pill>Exco</Pill>}
                        {m.status === 'pending' && <Pill tone="warn">Pending</Pill>}
                      </button>
                      {(() => {
                        const wa = m.uid === me.uid ? null : whatsappLink(
                          m.phone,
                          `Hello ${m.fullName.split(' ')[0]}, this is ${me.fullName.split(' ')[0]} from ${group?.name ?? 'our CDS'} (CDS Pass). I would like to ask you a few questions.`,
                        );
                        return wa ? (
                          <a
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Message ${m.fullName} on WhatsApp`}
                            title="Message on WhatsApp"
                            className="mr-3 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#25D366]/15 text-[#128C4A] transition active:scale-90 dark:text-[#25D366]"
                          >
                            {/* chat bubble with phone */}
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                              <path d="M3 21l1.65-4.95A8.5 8.5 0 1 1 8 19.6L3 21z" />
                              <path d="M9.5 9.2c.3 1.6 1.7 3.2 3.3 3.9l.9-.9a.6.6 0 0 1 .7-.1l1.3.6a.6.6 0 0 1 .3.7c-.3 1-1.2 1.5-2.2 1.3-2.6-.5-4.8-2.7-5.2-5.3-.2-1 .4-1.9 1.3-2.2a.6.6 0 0 1 .7.3l.6 1.3a.6.6 0 0 1-.1.7l-.9.9z" fill="currentColor" stroke="none" />
                            </svg>
                          </a>
                        ) : null;
                      })()}
                    </li>
                  ))}
                </ul>
              )}

              <Link to="/exco/cards" className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-card font-bold text-green shadow-card">
                <Icon name="print" /> Print QR cards (for members without smartphones)
              </Link>
            </motion.div>
          )}
        </AnimatePresence>
        <ErrorBox>{error}</ErrorBox>
      </Page>
    </>
  );
}
