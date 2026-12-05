import { motion } from 'framer-motion';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Checkbox, ErrorBox, Page, TopBar } from '../components/ui';
import { useAuth } from '../hooks/useAuth';
import { api, type FeedbackKind } from '../lib/api';
import { errorText } from '../lib/firebase';
import { toast } from '../lib/toast';

const KINDS: { id: FeedbackKind; emoji: string; label: string; hint: string }[] = [
  { id: 'idea', emoji: '💡', label: 'Idea', hint: 'What should CDS Pass add or do better?' },
  { id: 'problem', emoji: '🐞', label: 'Problem', hint: 'What went wrong? What were you trying to do, and on which screen?' },
  { id: 'praise', emoji: '🎉', label: 'Praise', hint: 'What do you love about CDS Pass?' },
  { id: 'other', emoji: '💬', label: 'Other', hint: 'Tell us anything.' },
];

/** Members (and excos) send ideas, problems or praise straight to the CDS Pass admins. */
export default function Feedback() {
  const nav = useNavigate();
  const { profile } = useAuth();
  const back = profile?.status === 'approved' ? '/profile' : '/pending';
  const [kind, setKind] = useState<FeedbackKind>('idea');
  const [message, setMessage] = useState('');
  const [contactOk, setContactOk] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const k = KINDS.find((x) => x.id === kind)!;

  async function send() {
    setError('');
    if (message.trim().length < 5) return setError('Please write a little more.');
    setBusy(true);
    try {
      await api.sendFeedback({ kind, message: message.trim(), contactOk, page: document.referrer ? new URL(document.referrer).pathname : '' });
      setSent(true);
      toast('Thank you! 🙏', 'success', 'The CDS Pass admins will read it.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TopBar title="Send feedback" back={back} sub="Straight to the CDS Pass admins" />
      <Page className="space-y-4">
        {sent ? (
          <motion.div initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="card space-y-4 text-center">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-green-light text-3xl">🙏</span>
            <p className="font-display text-xl font-extrabold">Thank you!</p>
            <p className="text-sm text-muted">
              Your {k.label.toLowerCase()} has reached the CDS Pass admins.{contactOk ? ' If we need more details, we may call or WhatsApp you.' : ''}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setSent(false);
                  setMessage('');
                }}
              >
                Send another
              </Button>
              <Button onClick={() => nav(back)}>Done</Button>
            </div>
          </motion.div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2">
              {KINDS.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => setKind(x.id)}
                  aria-pressed={kind === x.id}
                  className={`flex flex-col items-center gap-1 rounded-2xl py-3 text-xs font-bold transition active:scale-95 ${
                    kind === x.id ? 'bg-green text-white shadow-card' : 'bg-card text-ink shadow-card'
                  }`}
                >
                  <span className="text-2xl">{x.emoji}</span>
                  {x.label}
                </button>
              ))}
            </div>

            <div className="card space-y-3">
              <label className="block">
                <span className="mb-1 block text-sm font-bold">{k.hint}</span>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value.slice(0, 2000))}
                  rows={7}
                  placeholder="Type here…"
                  className="input min-h-[160px] resize-y py-3 leading-relaxed"
                />
              </label>
              <p className="text-right text-[11px] text-muted">{message.length}/2000</p>
              <Checkbox checked={contactOk} onChange={setContactOk} className="rounded-2xl bg-paper p-3 text-sm">
                <span className="font-bold">The admins can contact me about this</span>
                <span className="block text-xs text-muted">We'll share your phone number with the admins only for this message.</span>
              </Checkbox>
              <ErrorBox>{error}</ErrorBox>
              <Button variant="gold" loading={busy} disabled={message.trim().length < 5} onClick={send}>
                Send to the admins
              </Button>
            </div>
            <p className="text-center text-xs text-muted">Your name and state code are sent with your message, so the admins know who it's from.</p>
          </>
        )}
      </Page>
    </>
  );
}
