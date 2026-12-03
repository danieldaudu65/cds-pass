import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/Avatar';
import { ExcoHeader } from '../../components/ExcoHeader';
import { Button, ErrorBox, Page, Pill } from '../../components/ui';
import { useExcoDay } from '../../hooks/useExco';
import { useGroupMembers } from '../../hooks/useLive';
import { api } from '../../lib/api';
import { errorText } from '../../lib/firebase';
import { toast } from '../../lib/toast';
import type { Attendee, Profile } from '../../lib/types';

/**
 * Any exco: the meeting started on paper before the app.
 *  1. Set where the app's numbers start (e.g. 20). Everyone who scans in from now gets 20, 21, 22 …
 *  2. Copy the paper list in: tap a number (1–19), find the person, give it to them.
 */
export default function PaperList() {
  const { me, session, open, attendees } = useExcoDay();
  const members = useGroupMembers(me.groupId);
  const paperUpTo = session?.paperUpTo ?? 0;

  // Highest number the app itself has handed out (not counting the paper list).
  const highestApp = useMemo(
    () => Math.max(0, ...(attendees ?? []).filter((a) => a.method !== 'paper' && !(paperUpTo && a.number <= paperUpTo)).map((a) => a.number)),
    [attendees, paperUpTo],
  );
  const byNumber = useMemo(() => {
    const m = new Map<number, Attendee>();
    (attendees ?? []).forEach((a) => m.set(a.number, a));
    return m;
  }, [attendees]);
  const byUid = useMemo(() => new Map((attendees ?? []).map((a) => [a.uid, a])), [attendees]);

  const [from, setFrom] = useState('');
  const [saving, setSaving] = useState(false);
  const [startError, setStartError] = useState('');

  const [slot, setSlot] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const filled = useMemo(() => {
    let n = 0;
    for (let i = 1; i <= paperUpTo; i++) if (byNumber.has(i)) n++;
    return n;
  }, [byNumber, paperUpTo]);
  const firstEmpty = (after = 0) => {
    for (let i = after + 1; i <= paperUpTo; i++) if (!byNumber.has(i)) return i;
    for (let i = 1; i <= after && i <= paperUpTo; i++) if (!byNumber.has(i)) return i;
    return null;
  };

  // Start on the first empty paper number.
  useEffect(() => {
    if (paperUpTo && slot === null && attendees) setSlot(firstEmpty());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperUpTo, attendees]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/[\s/-]/g, '');
    if (!q) return [];
    return (members ?? [])
      .filter((m) => m.status === 'approved')
      .filter((m) => m.fullName.toLowerCase().replace(/\s/g, '').includes(q) || m.stateCode.toLowerCase().replace(/[\s/-]/g, '').includes(q))
      .slice(0, 20);
  }, [members, search]);

  async function saveStart() {
    const n = Math.round(Number(from));
    setStartError('');
    if (!Number.isFinite(n) || n < 2) {
      setStartError('Enter the first number the app should give (e.g. 20).');
      return;
    }
    if (!confirm(`Start app numbers at No. ${n}?\n\nEveryone who scans in from now gets ${n}, ${n + 1}, ${n + 2} … and numbers 1–${n - 1} are kept for the paper list.`)) return;
    setSaving(true);
    try {
      const r = await api.setStartNumber({ from: n });
      toast(`App numbers now start at No. ${r.from}`, 'success', `Fill in 1–${r.paperUpTo} from the paper list below.`);
      setFrom('');
      setSlot(null);
    } catch (e) {
      setStartError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function give(move = false) {
    if (!picked || !slot) return;
    setError('');
    setBusy(true);
    try {
      const r = await api.givePaperNumber({ uid: picked.uid, number: slot, move });
      navigator.vibrate?.([60, 40, 60]);
      toast(
        r.already ? `${picked.fullName} already has No. ${r.number}` : `${picked.fullName} is No. ${r.number}`,
        'success',
        r.was && r.was !== r.number ? `Moved from No. ${r.was}.` : undefined,
      );
      setPicked(null);
      setSearch('');
      setSlot(firstEmpty(slot));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(a: Attendee) {
    if (!confirm(`Take No. ${a.number} back from ${a.fullName}?`)) return;
    setBusy(true);
    setError('');
    try {
      await api.removePaperNumber({ uid: a.uid });
      toast(`No. ${a.number} is free again`, 'success');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const slotHolder = slot ? byNumber.get(slot) : undefined;
  const pickedHas = picked ? byUid.get(picked.uid) : undefined;

  return (
    <>
      <ExcoHeader title="Paper list" sub="Meeting started on paper? Keep everyone's paper number." />
      <Page className="space-y-4">
        {!open ? (
          <div className="card text-center">
            <p className="font-bold">Today's meeting is not open</p>
            <Link to="/exco" className="mt-3 inline-block font-bold text-green">
              Open it from Today →
            </Link>
          </div>
        ) : (
          <>
            {/* Step 1: where the app's numbers start */}
            <div className="card space-y-3">
              <p className="font-bold">1. Where should app numbers start?</p>
              {paperUpTo ? (
                <p className="rounded-2xl bg-green-light px-4 py-3 text-sm text-green">
                  App numbers start at <b>No. {paperUpTo + 1}</b>. Numbers <b>1–{paperUpTo}</b> are for the paper list.
                </p>
              ) : (
                <p className="text-sm text-muted">
                  If the last name on the paper is No. 19, enter <b>20</b>. Everyone who scans in from now gets 20, 21, 22 … and you fill in 1–19 below.
                </p>
              )}
              {highestApp > 0 && <p className="text-xs text-muted">The app has already given numbers up to No. {highestApp}.</p>}
              <div className="flex gap-2">
                <input
                  className="input flex-1"
                  type="number"
                  inputMode="numeric"
                  min={Math.max(2, highestApp + 1)}
                  placeholder={paperUpTo ? `Change (now ${paperUpTo + 1})` : 'e.g. 20'}
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  aria-label="First number the app gives"
                />
                <Button full={false} loading={saving} onClick={saveStart}>
                  {paperUpTo ? 'Change' : 'Set'}
                </Button>
              </div>
              <ErrorBox>{startError}</ErrorBox>
            </div>

            {/* Step 2: copy the paper list in */}
            {paperUpTo > 0 && (
              <div className="card space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold">2. Fill in the paper list</p>
                  <Pill tone={filled === paperUpTo ? 'green' : 'gold'}>
                    {filled} of {paperUpTo} filled
                  </Pill>
                </div>
                <p className="text-sm text-muted">Tap a number, then find the person who wrote it on the paper.</p>
                <div className="grid grid-cols-6 gap-2 sm:grid-cols-10">
                  {Array.from({ length: paperUpTo }, (_, i) => i + 1).map((n) => {
                    const a = byNumber.get(n);
                    const on = slot === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        onClick={() => {
                          setSlot(n);
                          setPicked(null);
                          setError('');
                        }}
                        title={a ? a.fullName : `No. ${n} is free`}
                        className={`h-11 rounded-xl text-sm font-extrabold transition ${
                          on ? 'ring-2 ring-gold ring-offset-2 ring-offset-card' : ''
                        } ${a ? 'bg-green text-white' : 'border-2 border-dashed border-line text-muted'}`}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {paperUpTo > 0 && slot && (
              <div className="card space-y-3">
                <p className="font-display text-lg font-extrabold">No. {slot}</p>
                {slotHolder ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <Avatar src={slotHolder.photoURL} name={slotHolder.fullName} size={52} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold">{slotHolder.fullName}</p>
                        <p className="text-xs text-muted">
                          {slotHolder.stateCode}
                          {slotHolder.method === 'paper' ? ' · paper list' : ' · scanned in'}
                          {slotHolder.movedFrom ? ` · was No. ${slotHolder.movedFrom}` : ''}
                        </p>
                      </div>
                      <Pill tone={slotHolder.status === 'done' ? 'green' : 'muted'}>{slotHolder.status === 'done' ? 'Done' : 'Waiting'}</Pill>
                    </div>
                    <ErrorBox>{error}</ErrorBox>
                    {slotHolder.method === 'paper' && slotHolder.status === 'waiting' && (
                      <Button variant="outline" loading={busy} onClick={() => remove(slotHolder)}>
                        Wrong person? Take No. {slot} back
                      </Button>
                    )}
                  </div>
                ) : (
                  <>
                    <input
                      className="input"
                      placeholder="Search name or state code"
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPicked(null);
                        setError('');
                      }}
                      aria-label="Search members"
                    />
                    {!search && <p className="text-sm text-muted">Type the name on the paper, or their state code (e.g. 26B/1142).</p>}
                    {search && members === undefined && <div className="h-14 animate-pulse rounded-2xl bg-line" />}
                    {search && members && list.length === 0 && <p className="text-sm text-muted">No approved member matches.</p>}
                    <ul className="divide-y divide-line">
                      {list.map((m) => {
                        const a = byUid.get(m.uid);
                        return (
                          <li key={m.uid}>
                            <button
                              onClick={() => {
                                setPicked(m);
                                setError('');
                              }}
                              className={`flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left ${picked?.uid === m.uid ? 'bg-green-light' : ''}`}
                            >
                              <Avatar src={m.photoURL} name={m.fullName} size={44} />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-bold">{m.fullName}</p>
                                <p className="text-xs text-muted">{m.stateCode}</p>
                              </div>
                              {a ? <Pill>No. {a.number}</Pill> : <Pill tone="muted">No number</Pill>}
                            </button>
                          </li>
                        );
                      })}
                    </ul>

                    <AnimatePresence>
                      {picked && (
                        <motion.div initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3 border-t border-line pt-3">
                          <div className="flex items-center gap-3">
                            <Avatar src={picked.photoURL} name={picked.fullName} size={56} />
                            <div className="min-w-0">
                              <p className="font-display text-lg font-extrabold">{picked.fullName}</p>
                              <p className="text-sm text-muted">{picked.stateCode}</p>
                            </div>
                          </div>
                          <ErrorBox>{error}</ErrorBox>
                          {!pickedHas ? (
                            <Button loading={busy} onClick={() => give(false)}>
                              Give No. {slot}
                            </Button>
                          ) : pickedHas.status === 'done' ? (
                            <p className="text-center text-sm font-bold text-muted">Already thumbprinted with No. {pickedHas.number}.</p>
                          ) : pickedHas.method === 'paper' ? (
                            <p className="text-center text-sm font-bold text-muted">
                              Already No. {pickedHas.number} from the paper list. Tap No. {pickedHas.number} above to take it back first.
                            </p>
                          ) : (
                            <>
                              <p className="rounded-2xl bg-gold-bg px-4 py-3 text-sm text-gold-text">
                                They scanned in already and got No. {pickedHas.number}. Change it to their paper number?
                              </p>
                              <Button variant="gold" loading={busy} onClick={() => give(true)}>
                                Change No. {pickedHas.number} to No. {slot}
                              </Button>
                            </>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </Page>
    </>
  );
}
