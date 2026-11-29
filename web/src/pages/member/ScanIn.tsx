import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRScan } from '../../components/QRScan';
import { Button, ErrorBox, Icon, Page, TopBar } from '../../components/ui';
import { useMyDay } from '../../hooks/useMyDay';
import { api } from '../../lib/api';
import { getDeviceId, getPosition } from '../../lib/device';
import { errorText } from '../../lib/firebase';
import { savePending } from '../../lib/offlineQueue';
import { parseQR } from '../../lib/rules';
import { toast } from '../../lib/toast';

export default function ScanIn() {
  const nav = useNavigate();
  const { me, att, tag, group } = useMyDay();
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** Set when the server refuses because dues are not paid: shows the red "pay first" screen. */
  const [unpaid, setUnpaid] = useState('');
  /** Tight security refused the scan: 'locked' = account is on another phone, 'shared' = phone already used today. */
  const [blocked, setBlocked] = useState<{ kind: 'locked' | 'shared'; text: string } | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [requested, setRequested] = useState(false);

  async function askNewPhone() {
    setRequesting(true);
    try {
      const r = await api.requestPhoneChange({ deviceId: getDeviceId() });
      setRequested(true);
      toast(r.already ? 'This phone is already approved' : 'Request sent', 'success', r.already ? 'Scan the door code again.' : 'Your main exco will approve it. You will get an alert.');
      if (r.already) setBlocked(null);
    } catch (e) {
      toast('Could not send the request', 'error', errorText(e));
    } finally {
      setRequesting(false);
    }
  }

  async function send(c: string, gid?: string) {
    if (busy) return;
    setError('');
    if (gid && gid !== me.groupId) return setError('That code is for a different CDS group.');
    setBusy(true);
    const scannedAt = Date.now();
    const pos = group?.venue ? await getPosition() : null;
    const payload = { code: c, gid, ...(pos ?? {}), deviceId: getDeviceId() };

    if (!navigator.onLine) {
      savePending({ ...payload, scannedAt });
      setBusy(false);
      toast('Scan saved', 'info', "No data right now. We'll send it as soon as you're back online.");
      return nav('/home');
    }
    try {
      const r = await api.checkIn(payload);
      navigator.vibrate?.([80, 60, 80]);
      toast(
        r.already ? `You're already No. ${r.number}` : `You're No. ${r.number}`,
        r.lateLane ? 'info' : 'success',
        r.lateLane
          ? 'You got a later number because of earlier attempts to cheat the queue. Talk to your main exco if this is a mistake.'
          : 'Sit down. We will buzz you when your batch is called.',
      );
      nav('/tag');
    } catch (e) {
      const msg = errorText(e);
      if (/internet/i.test(msg)) {
        savePending({ ...payload, scannedAt });
        toast('Scan saved', 'info', "We'll send it when your connection is back.");
        nav('/home');
      } else if (/^Phone locked/i.test(msg)) {
        navigator.vibrate?.([200, 100, 200]);
        setBlocked({ kind: 'locked', text: msg.replace(/^Phone locked:\s*/i, '') });
      } else if (/^Phone already used/i.test(msg)) {
        navigator.vibrate?.([200, 100, 200, 100, 200]);
        setBlocked({ kind: 'shared', text: msg.replace(/^Phone already used:\s*/i, '') });
      } else if (/^Dues not paid/i.test(msg)) {
        navigator.vibrate?.([200, 100, 200]);
        setUnpaid(msg.replace(/^Dues not paid:\s*/i, ''));
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  function onScan(text: string) {
    const q = parseQR(text);
    if (q?.type === 'door') void send(q.code, q.gid);
    else setError('That is not a CDS Pass door code. Scan the code on the exco’s screen.');
  }

  if (blocked) {
    return (
      <>
        <TopBar title="Scan in" back="/home" />
        <Page className="space-y-4">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="rounded-[30px] bg-bad p-6 text-center text-white shadow-lift"
          >
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-white/15 text-3xl">{blocked.kind === 'locked' ? '📱' : '🚫'}</span>
            <p className="mt-4 font-display text-2xl font-extrabold">
              {blocked.kind === 'locked' ? 'This is not your usual phone' : 'This phone has been used today'}
            </p>
            <p className="mt-2 text-sm text-white/90">{blocked.text}</p>
            <p className="mt-3 text-xs font-semibold text-white/80">No number has been given.</p>
          </motion.div>
          {blocked.kind === 'locked' ? (
            requested ? (
              <div className="card text-sm">
                <p className="font-bold">Request sent ✓</p>
                <p className="text-muted">Your main exco will approve your new phone. When you get the alert, scan the door code again.</p>
              </div>
            ) : (
              <Button variant="gold" loading={requesting} onClick={askNewPhone}>
                I changed my phone
              </Button>
            )
          ) : (
            <div className="card text-sm">
              <p className="font-bold">Each person scans with their own phone</p>
              <p className="text-muted">If your phone is off or dead, go to the main exco at the door with your NYSC ID card. They can give you a number.</p>
            </div>
          )}
          <Button variant="outline" onClick={() => setBlocked(null)}>
            Back
          </Button>
        </Page>
      </>
    );
  }

  if (unpaid) {
    return (
      <>
        <TopBar title="Scan in" back="/home" />
        <Page className="space-y-4">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="rounded-[30px] bg-bad p-6 text-center text-white shadow-lift"
          >
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-white/15">
              <Icon name="card" size={32} />
            </span>
            <p className="mt-4 font-display text-2xl font-extrabold">Please pay your dues</p>
            <p className="mt-2 text-sm text-white/90">{unpaid}</p>
            <p className="mt-3 text-xs font-semibold text-white/80">No number has been given yet.</p>
          </motion.div>
          <Button variant="gold" onClick={() => nav('/dues')}>
            <Icon name="card" /> Pay online now
          </Button>
          <div className="card text-sm">
            <p className="font-bold">Paying cash?</p>
            <p className="text-muted">Give the cash to an exco. Once they tap “Paid (cash)” on your name, scan the door code again.</p>
          </div>
          <Button variant="outline" onClick={() => setUnpaid('')}>
            I've paid, scan again
          </Button>
        </Page>
      </>
    );
  }

  if (att) {
    return (
      <>
        <TopBar title="Scan in" back="/home" />
        <Page className="grid place-items-center text-center">
          <div className="card w-full">
            <p className="text-sm text-muted">You're already checked in today</p>
            <p className="text-7xl font-extrabold text-green">{tag}</p>
            <Button className="mt-4" onClick={() => nav('/tag')}>
              Open my tag
            </Button>
          </div>
        </Page>
      </>
    );
  }

  return (
    <>
      <TopBar title="Scan in" back="/home" sub="Point your camera at the code on the exco's screen" />
      <Page className="space-y-4">
        <AnimatePresence mode="wait">
          {!typing ? (
            <motion.div key="cam" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <QRScan onResult={onScan} paused={busy} className="aspect-square w-full shadow-lift" />
            </motion.div>
          ) : (
            <motion.div key="type" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="card space-y-4">
              <p className="font-bold">Type the 6-digit code under the QR</p>
              <input
                autoFocus
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                aria-label="6-digit door code"
                className="input h-20 text-center text-4xl font-extrabold tracking-[0.35em]"
              />
              <Button loading={busy} disabled={code.length !== 6} onClick={() => send(code)}>
                Check in
              </Button>
              <p className="text-center text-xs text-muted">The code changes every 30 seconds. Type the one you see now.</p>
            </motion.div>
          )}
        </AnimatePresence>

        <ErrorBox>{error}</ErrorBox>
        {busy && !typing && <p className="text-center font-semibold text-green">Checking you in…</p>}

        <button
          onClick={() => {
            setTyping((t) => !t);
            setError('');
          }}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-card font-bold text-green shadow-card"
        >
          <Icon name={typing ? 'camera' : 'keypad'} />
          {typing ? 'Use the camera instead' : "Camera not working? Type the code"}
        </button>

        <p className="px-2 text-center text-sm text-muted">
          Phone dead or no camera at all? Go to the exco at the door with your NYSC ID card.
          {group?.venue ? ' Location must be on so we can confirm you are at the venue.' : ''}
        </p>
      </Page>
    </>
  );
}
