import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { VAPID_KEY } from '../lib/appConfig';
import { isStandalone, platform } from '../lib/install';
import { enableNotifications, pushState } from '../lib/messaging';
import { toast } from '../lib/toast';
import { Button } from './ui';

type Mode = 'ask' | 'blocked' | 'install';

const LATER_KEY = 'cdspass:alertsLater';

/**
 * Pops up every time the app opens (and right after sign-up) while alerts are off,
 * so nobody misses "It's your turn". "Later" hides it until the next time the app is opened.
 */
export function AlertsPrompt() {
  const { user, profile } = useAuth();
  const uid = user?.uid;
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!uid || !profile || !VAPID_KEY.trim()) return;
    let stop = false;
    try {
      if (sessionStorage.getItem(LATER_KEY) === uid) return;
    } catch {
      /* ignore */
    }
    const t = setTimeout(async () => {
      const state = await pushState(uid);
      if (stop) return;
      if (state === 'enabled') return;
      if (state === 'granted') {
        // Allowed before but this phone's token isn't saved: fix it quietly.
        try {
          await enableNotifications(uid);
        } catch {
          /* ignore — Profile still has the button */
        }
        return;
      }
      if (state === 'default') return setMode('ask');
      if (state === 'denied') return setMode('blocked');
      // Unsupported: on iPhone that means "not added to the home screen yet".
      if (platform() === 'ios' && !isStandalone()) setMode('install');
    }, 1500);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [uid, profile]);

  function later() {
    try {
      if (uid) sessionStorage.setItem(LATER_KEY, uid);
    } catch {
      /* ignore */
    }
    setMode(null);
  }

  async function turnOn() {
    if (!uid) return;
    setBusy(true);
    try {
      await enableNotifications(uid);
      navigator.vibrate?.([80, 60, 80]);
      toast('Alerts are on 🔔', 'success', 'Your phone will buzz when your batch is called.');
      setMode(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/blocked/i.test(msg)) setMode('blocked');
      else {
        toast('Could not turn on alerts', 'error', msg);
        later();
      }
    } finally {
      setBusy(false);
    }
  }

  const android = platform() === 'android';

  return (
    <AnimatePresence>
      {mode && (
        <motion.div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-3 sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="alerts-title"
            initial={{ y: 60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 60, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 26 }}
            className="w-full max-w-md overflow-hidden rounded-[28px] bg-card text-ink shadow-lift"
          >
            <div className="hero-green px-6 pb-6 pt-7 text-center text-white">
              <motion.span
                className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gold text-3xl"
                animate={{ rotate: [0, -14, 12, -8, 6, 0] }}
                transition={{ duration: 1.1, repeat: Infinity, repeatDelay: 1.6 }}
              >
                🔔
              </motion.span>
              <h2 id="alerts-title" className="mt-4 font-display text-xl font-extrabold">
                {mode === 'install' ? 'Add CDS Pass to your Home Screen' : mode === 'blocked' ? 'Alerts are blocked' : 'Turn on alerts'}
              </h2>
              <p className="mt-1 text-sm text-green-mid">So your phone buzzes when your batch is called, even when the app is closed.</p>
            </div>

            <div className="space-y-4 p-5">
              {mode === 'ask' && (
                <>
                  <ul className="space-y-2 text-sm">
                    <li>✅ “It's your turn” the moment your batch is called</li>
                    <li>✅ Meeting open, dues reminders and exco messages</li>
                    <li>✅ No need to keep staring at the app</li>
                  </ul>
                  <Button variant="gold" loading={busy} onClick={turnOn}>
                    Turn on alerts
                  </Button>
                  <p className="text-center text-xs text-muted">When your phone asks, tap “Allow”.</p>
                </>
              )}

              {mode === 'blocked' && (
                <>
                  <p className="text-sm">Your phone said “Block” before, so CDS Pass can't ask again. Turn it back on like this:</p>
                  <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                    {android ? (
                      <>
                        <li>Open your phone <b>Settings</b> → <b>Apps</b> → <b>CDS Pass</b> (or Chrome).</li>
                        <li>Tap <b>Notifications</b> and switch them <b>on</b>.</li>
                        <li>Come back here and tap <b>I've done it</b>.</li>
                      </>
                    ) : platform() === 'ios' ? (
                      <>
                        <li>Open <b>Settings</b> → <b>Notifications</b> → <b>CDS Pass</b>.</li>
                        <li>Switch <b>Allow Notifications</b> on.</li>
                        <li>Come back here and tap <b>I've done it</b>.</li>
                      </>
                    ) : (
                      <>
                        <li>Click the 🔒 lock beside the website address.</li>
                        <li>Set <b>Notifications</b> to <b>Allow</b>.</li>
                        <li>Tap <b>I've done it</b>.</li>
                      </>
                    )}
                  </ol>
                  <Button variant="gold" loading={busy} onClick={turnOn}>
                    I've done it
                  </Button>
                </>
              )}

              {mode === 'install' && (
                <>
                  <p className="text-sm">On iPhone, alerts only work after you add CDS Pass to your Home Screen:</p>
                  <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                    <li>
                      Tap the <b>Share</b> button <span aria-hidden>⬆️</span> at the bottom of Safari.
                    </li>
                    <li>
                      Tap <b>Add to Home Screen</b>, then <b>Add</b>.
                    </li>
                    <li>Open CDS Pass from your Home Screen and turn on alerts.</li>
                  </ol>
                </>
              )}

              <button onClick={later} className="w-full py-2 text-sm font-bold text-muted">
                Later
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
