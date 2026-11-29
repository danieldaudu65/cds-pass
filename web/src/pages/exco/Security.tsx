import { motion } from 'framer-motion';
import { useCallback, useEffect, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button, ErrorBox, Field, Page, Pill, TopBar } from '../../components/ui';
import { api, type SecurityOverview } from '../../lib/api';
import { errorText } from '../../lib/firebase';
import { toast } from '../../lib/toast';

const when = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

/**
 * Tight security for excos: new-phone requests and members with cheat strikes.
 * Everyone on the exco can look; only the main exco can approve, clear or unlock.
 */
export default function Security() {
  const [data, setData] = useState<SecurityOverview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [stateCode, setStateCode] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.securityOverview({}));
      setError('');
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    try {
      await fn();
      toast(done, 'success');
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy('');
    }
  }

  const main = !!data?.isMain;

  return (
    <>
      <TopBar title="Security" back="/exco" sub="New phones and cheat attempts" />
      <Page className="space-y-4">
        <ErrorBox>{error}</ErrorBox>
        {!data && !error && <div className="card h-28 animate-pulse" />}

        {data && (
          <>
            <div className={`rounded-3xl p-4 ${data.tightSecurity ? 'hero-green text-white' : 'bg-card shadow-card'}`}>
              <div className="flex items-center justify-between">
                <p className="font-display text-lg font-bold">🔒 Tight security</p>
                <Pill tone={data.tightSecurity ? 'white' : 'muted'}>{data.tightSecurity ? 'ON' : 'OFF'}</Pill>
              </div>
              <p className={`mt-1 text-sm ${data.tightSecurity ? 'text-green-mid' : 'text-muted'}`}>
                {data.tightSecurity
                  ? `One phone = one check-in per meeting. After ${data.strikeLimit} strike${data.strikeLimit === 1 ? '' : 's'}, a person can't get a number before No. ${data.lateLaneFrom}.`
                  : 'Switched off by CDS Pass. Phones are not being checked right now.'}
              </p>
            </div>

            {!main && <p className="rounded-2xl bg-gold-bg px-4 py-3 text-sm text-gold-text">You can see this list. Only the main exco can approve or clear.</p>}

            {/* New phone requests */}
            <section className="card space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-bold">New phone requests</p>
                {data.requests.length > 0 && <Pill tone="warn">{data.requests.length}</Pill>}
              </div>
              {data.requests.length === 0 ? (
                <p className="text-sm text-muted">No requests. When someone changes their phone, they appear here.</p>
              ) : (
                <ul className="space-y-2">
                  {data.requests.map((r) => (
                    <li key={r.uid} className="rounded-2xl bg-paper p-3">
                      <div className="flex items-center gap-3">
                        <Avatar src={r.photoURL} name={r.fullName} size={44} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold">{r.fullName}</p>
                          <p className="text-xs text-muted">
                            {r.stateCode} · {when(r.at)}
                          </p>
                        </div>
                      </div>
                      {main && (
                        <div className="mt-3 grid grid-cols-2 gap-2">
                          <Button
                            variant="outline"
                            loading={busy === `no-${r.uid}`}
                            onClick={() => run(`no-${r.uid}`, () => api.resolvePhoneChange({ uid: r.uid, approve: false }), 'Request declined')}
                          >
                            Decline
                          </Button>
                          <Button
                            loading={busy === `yes-${r.uid}`}
                            onClick={() => run(`yes-${r.uid}`, () => api.resolvePhoneChange({ uid: r.uid, approve: true }), `${r.fullName.split(' ')[0]} can use the new phone`)}
                          >
                            Approve
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted">Only approve if you have seen the person (with their NYSC ID card) holding the new phone.</p>
            </section>

            {/* Flagged */}
            <section className="card space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-bold">Flagged members</p>
                {data.flagged.length > 0 && <Pill tone="bad">{data.flagged.length}</Pill>}
              </div>
              {data.flagged.length === 0 ? (
                <p className="text-sm text-muted">Nobody has tried to cheat the queue. 🎉</p>
              ) : (
                <ul className="space-y-2">
                  {data.flagged.map((f) => (
                    <li key={f.uid} className="rounded-2xl bg-paper p-3">
                      <button className="flex w-full items-center gap-3 text-left" onClick={() => setOpen(open === f.uid ? null : f.uid)}>
                        <Avatar src={f.photoURL} name={f.fullName} size={44} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold">{f.fullName}</p>
                          <p className="text-xs text-muted">{f.stateCode}</p>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <Pill tone={f.lateLane ? 'bad' : 'warn'}>
                            {f.strikes} strike{f.strikes === 1 ? '' : 's'}
                          </Pill>
                          {f.lateLane && <span className="text-[11px] font-bold text-bad">🐢 Late lane</span>}
                        </div>
                      </button>
                      {open === f.uid && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="mt-3 space-y-2">
                          <ul className="space-y-1.5">
                            {f.history.map((h, i) => (
                              <li key={i} className="rounded-xl bg-card px-3 py-2 text-xs">
                                <span className="font-bold">{when(h.at)}</span> · {h.reason}
                              </li>
                            ))}
                          </ul>
                          {main && (
                            <Button
                              variant="outline"
                              loading={busy === `clear-${f.uid}`}
                              onClick={() =>
                                confirm(`Clear all strikes for ${f.fullName}? They will get normal numbers again.`) &&
                                run(`clear-${f.uid}`, () => api.clearStrikes({ uid: f.uid }), 'Strikes cleared')
                              }
                            >
                              Clear strikes (forgive)
                            </Button>
                          )}
                        </motion.div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted">
                A strike is given when a phone that already got a number tries to scan in another account. Both people get a strike (at most one a day).
              </p>
            </section>

            {main && (
              <section className="card space-y-3">
                <p className="font-bold">Unlink someone's phone</p>
                <p className="text-sm text-muted">Lost phone and can't send a request? Unlink it, and their next scan links the account to the phone they use.</p>
                <Field label="State code" placeholder="LA/26B/1234" value={stateCode} onChange={(e) => setStateCode(e.target.value.toUpperCase())} />
                <Button
                  variant="outline"
                  disabled={stateCode.trim().length < 8}
                  loading={busy === 'unlock'}
                  onClick={() =>
                    run(
                      'unlock',
                      async () => {
                        await api.unlockPhone({ stateCode: stateCode.trim() });
                        setStateCode('');
                      },
                      'Phone unlinked',
                    )
                  }
                >
                  Unlink phone
                </Button>
              </section>
            )}
          </>
        )}
      </Page>
    </>
  );
}
