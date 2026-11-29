import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button, Checkbox, Icon, Page, Pill, TopBar } from '../../components/ui';
import { useExcoDay } from '../../hooks/useExco';
import { api } from '../../lib/api';
import { errorText } from '../../lib/firebase';
import { tagLabel } from '../../lib/rules';
import { toast } from '../../lib/toast';

const UNDO_SECONDS = 15;

/**
 * Batch "Passed": after a group has thumbprinted, tick them (or type "first 20") and mark them
 * all passed in one tap. An Undo button stays for a few seconds.
 */
export default function MarkPassed() {
  const { group, attendees, open, stats } = useExcoDay();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [firstN, setFirstN] = useState('');
  const [busy, setBusy] = useState<'' | 'first' | 'picked' | 'undo'>('');
  const [undo, setUndo] = useState<{ uids: string[]; label: string; left: number } | null>(null);
  const [showDone, setShowDone] = useState(false);

  const list = useMemo(
    () =>
      [...(attendees ?? [])].sort(
        (a, b) => Number(a.status === 'done') - Number(b.status === 'done') || Number(b.priority) - Number(a.priority) || a.number - b.number,
      ),
    [attendees],
  );
  const waiting = list.filter((a) => a.status === 'waiting');
  const shown = showDone ? list : waiting;

  // Count the undo window down.
  useEffect(() => {
    if (!undo) return;
    if (undo.left <= 0) return setUndo(null);
    const t = setTimeout(() => setUndo((u) => (u ? { ...u, left: u.left - 1 } : u)), 1000);
    return () => clearTimeout(t);
  }, [undo]);

  // Drop ticks for people who were marked (by anyone) in the meantime.
  useEffect(() => {
    const ok = new Set(waiting.map((a) => a.uid));
    setPicked((p) => {
      const next = new Set([...p].filter((u) => ok.has(u)));
      return next.size === p.size ? p : next;
    });
  }, [waiting]);

  const n = Number(firstN);
  const firstCount = n > 0 ? waiting.filter((a) => a.number <= n).length : 0;

  async function markFirst() {
    if (!(n > 0)) return;
    if (!confirm(`Mark everyone from No. 1 to ${n} as passed (${firstCount} people still waiting)?`)) return;
    setBusy('first');
    try {
      const r = await api.markPassedBulk({ firstN: n });
      navigator.vibrate?.(60);
      toast(`${r.count} marked passed`, 'success', `No. 1 – ${n}`);
      setUndo({ uids: r.marked, label: `No. 1 – ${n}`, left: UNDO_SECONDS });
      setFirstN('');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy('');
    }
  }

  async function markPicked() {
    const uids = [...picked];
    if (!uids.length) return;
    setBusy('picked');
    try {
      const r = await api.markPassedBulk({ uids });
      navigator.vibrate?.(60);
      toast(`${r.count} marked passed`, 'success');
      setUndo({ uids: r.marked, label: `${r.count} people`, left: UNDO_SECONDS });
      setPicked(new Set());
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy('');
    }
  }

  async function doUndo() {
    if (!undo) return;
    setBusy('undo');
    try {
      const r = await api.undoPassedBulk({ uids: undo.uids });
      toast(`Undone: ${r.count} back to waiting`, 'info');
      setUndo(null);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy('');
    }
  }

  const toggle = (uid: string, v: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (v) next.add(uid);
      else next.delete(uid);
      return next;
    });

  return (
    <>
      <TopBar title="Mark passed" back="/exco" sub={group?.name} />
      <Page className="space-y-4">
        {!open && (
          <div className="rounded-2xl bg-gold-bg px-4 py-3 text-sm font-semibold text-gold-text">Open today's meeting first. Marking only works while the meeting is open.</div>
        )}

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-card p-3 shadow-card">
            <p className="text-2xl font-extrabold">{stats.present}</p>
            <p className="text-[11px] font-semibold text-muted">Checked in</p>
          </div>
          <div className="rounded-2xl bg-green-light p-3">
            <p className="text-2xl font-extrabold text-green">{stats.done}</p>
            <p className="text-[11px] font-semibold text-muted">Passed</p>
          </div>
          <div className="rounded-2xl bg-gold-bg p-3">
            <p className="text-2xl font-extrabold text-gold-text">{stats.waiting}</p>
            <p className="text-[11px] font-semibold text-muted">Waiting</p>
          </div>
        </div>

        {/* First N */}
        <div className="card space-y-3">
          <p className="font-bold">Mark the first ___ as passed</p>
          <div className="flex items-end gap-2">
            <label className="flex-1">
              <span className="mb-1 block text-xs font-semibold text-muted">Up to number</span>
              <input
                inputMode="numeric"
                value={firstN}
                onChange={(e) => setFirstN(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="20"
                aria-label="Mark everyone up to this number"
                className="input h-14 text-center text-2xl font-extrabold"
              />
            </label>
            <Button full={false} className="h-14 px-5" disabled={!open || !(n > 0) || firstCount === 0} loading={busy === 'first'} onClick={markFirst}>
              Mark
            </Button>
          </div>
          <p className="text-xs text-muted">
            {n > 0 ? (firstCount ? `${firstCount} people from No. 1 to ${n} are still waiting.` : `Everyone up to No. ${n} is already passed.`) : 'Type 20 to mark numbers 1–20 in one tap.'}
          </p>
        </div>

        {/* Pick */}
        <div className="card !p-0">
          <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
            <p className="font-bold">Or tick people</p>
            <div className="flex gap-2">
              {waiting.length > 0 && (
                <button
                  onClick={() => setPicked(picked.size === waiting.length ? new Set() : new Set(waiting.map((a) => a.uid)))}
                  className="h-9 rounded-xl bg-green-light px-3 text-xs font-bold text-green"
                >
                  {picked.size === waiting.length ? 'Untick all' : 'Tick all'}
                </button>
              )}
              <button onClick={() => setShowDone((v) => !v)} className="h-9 rounded-xl bg-paper px-3 text-xs font-bold text-muted">
                {showDone ? 'Hide passed' : 'Show passed'}
              </button>
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="px-4 pb-5 text-sm text-muted">{attendees?.length ? 'Everyone has passed. 🎉' : 'Nobody has checked in yet.'}</p>
          ) : (
            <ul className="divide-y divide-line">
              {shown.map((a) => {
                const done = a.status === 'done';
                return (
                  <li key={a.uid} className={`px-4 py-2.5 ${done ? 'opacity-55' : ''}`}>
                    {done ? (
                      <div className="flex items-center gap-3">
                        <span className="w-6" />
                        <span className={`w-10 text-center font-extrabold ${a.priority ? 'text-warn' : 'text-green'}`}>{tagLabel(a)}</span>
                        <Avatar src={a.photoURL} name={a.fullName} size={34} />
                        <p className="min-w-0 flex-1 truncate text-sm font-bold">{a.fullName}</p>
                        <Pill tone="green">Passed</Pill>
                      </div>
                    ) : (
                      <Checkbox checked={picked.has(a.uid)} onChange={(v) => toggle(a.uid, v)} className="items-center">
                        <span className="flex items-center gap-3">
                          <span className={`w-10 text-center font-extrabold ${a.priority ? 'text-warn' : 'text-green'}`}>{tagLabel(a)}</span>
                          <Avatar src={a.photoURL} name={a.fullName} size={34} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-bold">{a.fullName}</span>
                            <span className="block text-xs text-muted">{a.stateCode}</span>
                          </span>
                        </span>
                      </Checkbox>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="h-16" />
      </Page>

      {/* Bottom action bar */}
      <AnimatePresence>
        {(picked.size > 0 || undo) && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-30 mx-auto w-full max-w-md px-4 lg:bottom-6"
          >
            {undo ? (
              <div className="flex items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-paper shadow-lift">
                <Icon name="check" />
                <p className="flex-1 text-sm font-bold">{undo.label} marked passed</p>
                <button onClick={doUndo} disabled={busy === 'undo'} className="rounded-xl bg-gold px-3 py-2 text-sm font-extrabold text-[#3d2e00]">
                  {busy === 'undo' ? '…' : `Undo (${undo.left})`}
                </button>
              </div>
            ) : (
              <Button disabled={!open} loading={busy === 'picked'} onClick={markPicked}>
                Mark {picked.size} passed
              </Button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
