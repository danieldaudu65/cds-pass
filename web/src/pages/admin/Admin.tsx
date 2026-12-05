import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Button, Checkbox, ErrorBox, Field, Icon, Page, Pill, Select, Stat } from '../../components/ui';
import { usePlatformRole } from '../../hooks/usePlatform';
import { api, type AdminCardPerson, type FeedbackItem, type AdminConfig, type AdminSpotlightPerson, type AdminGroupRow, type AdminMemberRow, type AdminOverview } from '../../lib/api';
import { Avatar } from '../../components/Avatar';
import { downloadSheet, slug } from '../../lib/exportSheet';
import { errorText } from '../../lib/firebase';
import { naira } from '../../lib/money';
import { toast } from '../../lib/toast';
import { BarList, TrendChart } from './Charts';
import { ModeSwitch } from '../../components/PlatformChrome';

type Tab = 'overview' | 'groups' | 'controls' | 'message' | 'feedback' | 'team';

const HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14];
const KIND_LABEL: Record<string, string> = {
  checkin: 'Check-in numbers',
  'batch-call': 'Batch calls',
  'group-event': 'Meeting & dues news',
  'member-approved': 'Approvals',
  'pin-reset': 'PIN resets',
  batch: 'Batch calls',
  turn: 'Your turn',
  'dues-reminder': 'Dues reminders',
  dues: 'Dues news',
  cash: 'Cash recorded',
  message: 'Exco messages',
  broadcast: 'Admin broadcasts',
  approval: 'Approvals',
  alert: 'Other alerts',
  dispute: 'Cash disputes',
  session: 'Meeting open/closed',
};

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const nairaShort = (kobo: number) => {
  const n = kobo / 100;
  return n >= 1_000_000 ? `₦${(n / 1_000_000).toFixed(1)}m` : n >= 1000 ? `₦${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `₦${Math.round(n)}`;
};

/* ---------------------------------------------------------------- overview */

function Overview({ data }: { data: AdminOverview }) {
  const s = data.series;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="light" value={data.totals.groups} label={`CDS groups · ${data.totals.activeGroups} met this month`} />
        <Stat tone="light" value={data.totals.members.toLocaleString()} label={`Members · ${data.totals.pending} waiting`} />
        <Stat tone="light" value={data.totals.checkins30.toLocaleString()} label="Check-ins (30 days)" />
        <Stat tone="gold" value={naira(data.totals.earnedKobo)} label="Your earnings (all time)" />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <TrendChart title="New sign-ups per day" days={s.days} values={s.signups} kind="line" total={`${sum(s.signups)} in 30 days`} />
        <TrendChart title="Check-ins per CDS day" days={s.days} values={s.checkins} kind="bar" total={`${sum(s.checkins)} in 30 days`} />
        <TrendChart
          title="Dues collected per day"
          days={s.days}
          values={s.paidKobo}
          kind="bar"
          format={nairaShort}
          total={naira(sum(s.paidKobo))}
        />
        <TrendChart
          title="Your earnings per day (3% fee)"
          days={s.days}
          values={s.earnedKobo}
          kind="line"
          format={nairaShort}
          total={naira(sum(s.earnedKobo))}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="light" value={naira(data.totals.onlineKobo)} label="Dues paid online (all time)" />
        <Stat tone="light" value={naira(data.totals.cashKobo)} label="Cash recorded (all time)" />
        <Stat tone="light" value={`${data.totals.alertsOn}/${data.totals.members}`} label="Members with alerts on" />
        <Stat tone="light" value={data.totals.abandonedPayments} label="Online payments started, not finished" />
      </div>

      <h2 className="pt-2 text-lg font-extrabold">Notifications</h2>
      <div className="grid gap-3 lg:grid-cols-2">
        <TrendChart
          title="Pushes that reached a phone, per day"
          days={s.days}
          values={s.pushDelivered}
          kind="bar"
          total={`${sum(s.pushDelivered)} in 30 days`}
          note={`${sum(s.pushFailed)} failed (old or blocked phones). ${data.totals.members - data.totals.alertsOn} members haven't turned alerts on.`}
        />
        <BarList
          title="What was sent (30 days)"
          rows={Object.entries(data.pushKinds)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => ({ label: KIND_LABEL[k] ?? k, value: v }))}
        />
      </div>

      <h2 className="pt-2 text-lg font-extrabold">Attendance & members</h2>
      <div className="grid gap-3 lg:grid-cols-2">
        <TrendChart
          title="When people arrive (last meeting of each group)"
          days={HOURS.map(String)}
          values={HOURS.map((h) => data.arrivalHours[h] ?? 0)}
          kind="bar"
          label={(h) => `${Number(h) % 12 || 12}${Number(h) < 12 ? 'am' : 'pm'}`}
        />
        <TrendChart title="Approvals per day" days={s.days} values={s.approvals} kind="line" total={`${sum(s.approvals)} in 30 days`} />
        <BarList
          title="Members by batch"
          rows={Object.entries(data.batchSplit)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([b, n]) => ({ label: `Batch ${b}`, value: n }))}
        />
        <BarList
          title="Thumbprinted at the last meeting"
          rows={data.groups.filter((g) => g.lastMeeting).map((g) => ({ label: g.name, value: g.lastDone, max: g.lastCheckins, hint: g.lastMeeting ?? '' }))}
        />
      </div>

      <h2 className="pt-2 text-lg font-extrabold">Dues</h2>
      <BarList
        title="Open dues: members who have paid"
        rows={data.openDues.map((d) => ({ label: `${d.group} · ${d.title}`, value: d.paid, max: d.members }))}
      />
      <p className="text-center text-xs text-muted">
        Updated {new Date(data.generatedAt).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })}. Figures refresh every 5 minutes.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------- groups */

function Groups({ data, canEdit, onChanged }: { data: AdminOverview; canEdit: boolean; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [showMembers, setShowMembers] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return data.groups.filter((g) => !t || `${g.name} ${g.lga} ${g.state} ${g.joinCode}`.toLowerCase().includes(t));
  }, [data.groups, q]);

  async function pause(g: AdminGroupRow) {
    const next = !g.paused;
    if (!confirm(next ? `Pause ${g.name}? Members can't check in or pay until you resume it.` : `Resume ${g.name}?`)) return;
    setBusy(g.id);
    try {
      await api.adminSetGroupPaused({ gid: g.id, paused: next });
      toast(next ? `${g.name} paused` : `${g.name} resumed`, 'success');
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-3">
      <input className="input" placeholder="Search group, LGA, state or code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search groups" />
      {list.length === 0 && <p className="card text-center text-sm text-muted">No groups match.</p>}
      {list.map((g) => (
        <div key={g.id} className="card !p-0">
          <button onClick={() => setOpen(open === g.id ? null : g.id)} className="flex w-full items-center gap-3 p-4 text-left">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl font-display font-extrabold ${g.paused ? 'bg-bad-bg text-bad' : 'bg-green-light text-green'}`}>
              {g.name.slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-bold">{g.name}</span>
              <span className="block truncate text-xs text-muted">
                {g.lga}, {g.state} · {g.members} members{g.pending ? ` · ${g.pending} waiting` : ''}
              </span>
            </span>
            {g.paused ? <Pill tone="bad">Paused</Pill> : g.lastMeeting ? <Pill>Active</Pill> : <Pill tone="muted">No meeting</Pill>}
          </button>
          <AnimatePresence>
            {open === g.id && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                <div className="space-y-3 border-t border-line p-4">
                  <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                    <Info k="Group code" v={g.joinCode} />
                    <Info k="Main exco" v={g.mainExcoStateCode ?? '—'} />
                    <Info k="Excos" v={String(g.excos)} />
                    <Info k="Last meeting" v={g.lastMeeting ? `${g.lastMeeting} · ${g.lastCheckins} in` : '—'} />
                    <Info k="Missing photos" v={String(g.noPhoto)} />
                    <Info k="Alerts on" v={`${g.alertsOn}/${g.members}`} />
                    <Info k="Thumbprinted (last)" v={g.lastMeeting ? `${g.lastDone}/${g.lastCheckins}` : '—'} />
                    <Info k="Paid online" v={naira(g.onlineKobo)} />
                    <Info k="Cash recorded" v={naira(g.cashKobo)} />
                    <Info k="Your earnings" v={naira(g.earnedKobo)} />
                  </div>
                  {showMembers === g.id ? (
                    <GroupMembers group={g} />
                  ) : (
                    <Button variant="light" onClick={() => setShowMembers(g.id)}>
                      <Icon name="users" /> View members ({g.members + g.pending})
                    </Button>
                  )}
                  {canEdit && (
                    <Button variant={g.paused ? 'primary' : 'outline'} loading={busy === g.id} onClick={() => pause(g)}>
                      {g.paused ? 'Resume this group' : 'Pause this group'}
                    </Button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ))}
    </div>
  );
}

/** Everyone in one group, with search, filters and an Excel download. */
function GroupMembers({ group }: { group: AdminGroupRow }) {
  const [rows, setRows] = useState<AdminMemberRow[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'all' | 'approved' | 'pending' | 'excos' | 'noAlerts'>('all');

  useEffect(() => {
    let live = true;
    api
      .adminGroupMembers({ gid: group.id })
      .then((r) => live && setRows(r.members))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [group.id]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[\s/-]/g, '');
    return (rows ?? [])
      .filter((m) =>
        show === 'all'
          ? true
          : show === 'approved'
            ? m.status === 'approved'
            : show === 'pending'
              ? m.status === 'pending'
              : show === 'excos'
                ? m.role === 'exco'
                : m.status === 'approved' && !m.alertsOn,
      )
      .filter((m) => !t || m.fullName.toLowerCase().replace(/\s/g, '').includes(t) || m.stateCode.toLowerCase().replace(/[\s/-]/g, '').includes(t));
  }, [rows, q, show]);

  if (error) return <p className="text-sm text-bad">{error}</p>;
  if (!rows) return <div className="h-24 animate-pulse rounded-2xl bg-line" />;

  const chips: { id: typeof show; label: string }[] = [
    { id: 'all', label: `All ${rows.length}` },
    { id: 'approved', label: 'Approved' },
    { id: 'pending', label: 'Waiting' },
    { id: 'excos', label: 'Excos' },
    { id: 'noAlerts', label: 'Alerts off' },
  ];

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input className="input flex-1" placeholder="Search name or state code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
        <button
          aria-label="Download for Excel"
          onClick={() =>
            downloadSheet(
              `members-${slug(group.name)}`,
              ['Full name', 'State code', 'Batch', 'Phone', 'Role', 'Status', 'Alerts on', 'Photo', 'Other CDS groups', 'Joined'],
              list.map((m) => [
                m.fullName,
                m.stateCode,
                m.stateCode.split('/')[1] ?? '',
                m.phone,
                m.role === 'exco' ? 'Exco' : 'Member',
                m.status,
                m.alertsOn ? 'Yes' : 'No',
                m.photoURL ? 'Yes' : 'No',
                m.otherGroups,
                m.joinedAt ? new Date(m.joinedAt).toLocaleDateString('en-NG') : '',
              ]),
            )
          }
          className="grid h-14 w-14 place-items-center rounded-2xl bg-green-light text-lg font-extrabold text-green"
        >
          ⬇
        </button>
      </div>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {chips.map((c) => (
          <button
            key={c.id}
            onClick={() => setShow(c.id)}
            className={`h-9 shrink-0 rounded-full px-3 text-xs font-bold ${show === c.id ? 'bg-green text-white' : 'bg-paper text-ink'}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted">{list.length} shown</p>
      <ul className="max-h-[28rem] divide-y divide-line overflow-y-auto rounded-2xl bg-paper">
        {list.map((m) => (
          <li key={m.uid} className="flex items-center gap-3 px-3 py-2.5">
            <Avatar src={m.photoURL} name={m.fullName} size={40} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{m.fullName}</p>
              <p className="truncate text-xs text-muted">
                {m.stateCode} · {m.phone || 'no phone'}
                {m.otherGroups ? ` · +${m.otherGroups} other CDS` : ''}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              {m.role === 'exco' ? <Pill tone="gold">Exco</Pill> : m.status === 'pending' ? <Pill tone="warn">Waiting</Pill> : m.status === 'rejected' ? <Pill tone="bad">Rejected</Pill> : null}
              <span className={`text-[11px] font-bold ${m.alertsOn ? 'text-green' : 'text-muted'}`}>{m.alertsOn ? '🔔 Alerts on' : '🔕 Alerts off'}</span>
            </div>
          </li>
        ))}
        {list.length === 0 && <li className="px-3 py-4 text-center text-sm text-muted">Nobody matches.</li>}
      </ul>
    </div>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-xl bg-paper px-3 py-2">
      <p className="text-[11px] font-semibold text-muted">{k}</p>
      <p className="truncate font-bold">{v}</p>
    </div>
  );
}

/* ---------------------------------------------------------------- controls */

/** Ready-made banner texts. Tap one, edit if you like, then "Show banner". */
const BANNER_TEMPLATES: { emoji: string; label: string; text: string }[] = [
  { emoji: '🔒', label: 'Tight security', text: '🔒 Tight security is now ON: scan in with your own phone only. One phone = one check-in per meeting.' },
  { emoji: '📱', label: 'Changed phone?', text: '📱 Changed your phone? Tap "I changed my phone" when you scan in, and your main exco will approve it.' },
  { emoji: '🔔', label: 'Turn on alerts', text: '🔔 Turn on alerts so your phone buzzes when your batch is called. Profile → Turn on alerts.' },
  { emoji: '💳', label: 'Pay dues', text: '💳 Pay your CDS dues online in the app: card, transfer or USSD. Open Dues.' },
  { emoji: '🎉', label: 'New feature', text: '🎉 New on CDS Pass: ' },
  { emoji: '⬆️', label: 'App updated', text: '⬆️ CDS Pass has been updated. If anything looks odd, close the app fully and open it again.' },
  { emoji: '🛠️', label: 'Maintenance soon', text: '🛠️ CDS Pass will be updating tonight for a few minutes. Thank you for your patience.' },
  { emoji: '🙏', label: 'Thank you', text: '🙏 Thank you for using CDS Pass. Tell your CDS friends to join with your group code.' },
];

const MAINTENANCE_TEMPLATES: { label: string; text: string }[] = [
  { label: '10 minutes', text: 'CDS Pass is updating. We will be back in about 10 minutes.' },
  { label: 'New features', text: 'We are adding new features to CDS Pass. Please check back shortly.' },
  { label: 'Fixing an issue', text: 'We are fixing an issue. CDS Pass will be back soon. Thank you for your patience.' },
  { label: 'Tonight', text: 'CDS Pass is down for maintenance tonight. It will be back before your next meeting.' },
];

function TemplateChips({ items, onPick }: { items: { emoji?: string; label: string; text: string }[]; onPick: (text: string) => void }) {
  return (
    <div className="-mx-1 flex flex-wrap gap-2 px-1">
      {items.map((t) => (
        <button
          key={t.label}
          type="button"
          onClick={() => onPick(t.text)}
          className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-paper px-3 text-xs font-bold text-ink transition hover:border-green hover:bg-green-light active:scale-95"
        >
          {t.emoji && <span>{t.emoji}</span>}
          {t.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- spotlight (excos behind CDS Pass) */

/** Usual CDS exco posts, offered as suggestions; any other role can still be typed. */
const EXCO_ROLES = [
  'President',
  'Vice President',
  'General Secretary',
  'Assistant General Secretary',
  'Financial Secretary',
  'Treasurer',
  'Assistant Treasurer',
  'PRO',
  'Assistant PRO',
  'Welfare Officer',
  'Provost',
  'Social Director',
  'Project Manager',
  'Assistant Project Manager',
  'Activity Manager',
  'Logistics Officer',
  'Legal Adviser',
  'Ex-Officio',
];

/** Owner: move someone between the excos strip and the admins strip. */
async function movePerson(who: { uid?: string; stateCode?: string; name: string }, toAdmins: boolean, onMoved: () => void) {
  const q = toAdmins
    ? `Move ${who.name} to “Meet the admins”?\n\nThey are hidden from the excos strip, shown with the admins, and added to the admin Team as a Viewer (they can look, not change anything).`
    : `Move ${who.name} back to “Meet the excos”?\n\nThey are hidden from the admins strip. Their Team access stays; remove it in the Team tab if needed.`;
  if (!confirm(q)) return;
  try {
    await api.adminMoveSpotlightPerson({ uid: who.uid, stateCode: who.stateCode, toAdmins });
    toast(toAdmins ? `${who.name} is now in Meet the admins` : `${who.name} is back in Meet the excos`, 'success');
    onMoved();
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

function SpotlightCard({ canEdit, isOwner, onMoved }: { canEdit: boolean; isOwner: boolean; onMoved: () => void }) {
  const [on, setOn] = useState(false);
  const [group, setGroup] = useState<{ gid: string; name: string } | null | undefined>(undefined);
  const [people, setPeople] = useState<AdminSpotlightPerson[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);

  const load = useCallback(() => {
    api
      .adminSpotlight({})
      .then((r) => {
        setOn(r.on);
        setGroup(r.group);
        setPeople(r.people);
        setError('');
      })
      .catch((e) => {
        setGroup(null);
        setError(errorText(e));
      });
  }, []);
  useEffect(load, [load]);

  const change = (uid: string, patch: Partial<AdminSpotlightPerson>) => setPeople((ps) => ps.map((p) => (p.uid === uid ? { ...p, ...patch } : p)));
  const move = (i: number, by: number) =>
    setPeople((ps) => {
      const j = i + by;
      if (j < 0 || j >= ps.length) return ps;
      const next = [...ps];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  async function save(nextOn = on) {
    setBusy(true);
    setError('');
    try {
      await api.adminSetSpotlight({ on: nextOn, people: people.map(({ uid, show, role, tenure, line }) => ({ uid, show, role, tenure, line })) });
      setOn(nextOn);
      toast(nextOn ? 'Spotlight saved and showing' : 'Spotlight saved (hidden)', 'success');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const shown = people.filter((p) => p.show).length;
  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-bold">⭐ Excos behind CDS Pass</p>
          <p className="text-xs text-muted">{group ? group.name : group === null ? 'Group not found' : 'Loading…'}</p>
        </div>
        <Pill tone={on ? 'green' : 'muted'}>{on ? `Showing ${shown}` : 'Hidden'}</Pill>
      </div>
      <p className="text-sm text-muted">
        Everyone sees this on the opening screen and in Profile. It shows each exco’s photo, name, role, tenure and your short line, never their state code.
      </p>
      <ErrorBox>{error}</ErrorBox>
      {group && (
        <>
          <Button variant="ghost" className="h-11 text-sm" onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide the list' : `Edit the excos (${people.length})`}
          </Button>
          <datalist id="exco-roles">
            {EXCO_ROLES.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
          {open && (
            <ul className="space-y-3">
              {people.length === 0 && <li className="text-sm text-muted">No excos in this group yet.</li>}
              {people.map((p, i) => (
                <li key={p.uid} className={`space-y-2 rounded-2xl border border-line p-3 ${p.show ? '' : 'opacity-60'}`}>
                  <div className="flex items-center gap-3">
                    <Avatar src={p.photoURL} name={p.name} size={44} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{p.name}</p>
                      <p className="text-xs text-muted">{p.excoNow ? 'Exco' : 'No longer exco'}{p.photoURL ? '' : ' · no photo yet'}</p>
                    </div>
                    <div className="flex flex-col">
                      <button type="button" disabled={!canEdit || i === 0} onClick={() => move(i, -1)} className="px-2 text-lg disabled:opacity-30" aria-label="Move up">
                        ▲
                      </button>
                      <button type="button" disabled={!canEdit || i === people.length - 1} onClick={() => move(i, 1)} className="px-2 text-lg disabled:opacity-30" aria-label="Move down">
                        ▼
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Checkbox checked={p.show} onChange={(v) => canEdit && change(p.uid, { show: v })} className="text-sm font-semibold">
                      Show in the spotlight
                    </Checkbox>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => movePerson({ uid: p.uid, name: p.name }, true, onMoved)}
                        className="h-9 rounded-xl bg-green-light px-3 text-xs font-bold text-green"
                      >
                        🛡️ Move to Meet the admins
                      </button>
                    )}
                  </div>
                  {p.show && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <p className="text-xs font-bold text-muted sm:col-span-2">Role (what they were) and tenure</p>
                      <input
                        className="input"
                        list="exco-roles"
                        placeholder="Role, e.g. President"
                        maxLength={40}
                        disabled={!canEdit}
                        value={p.role}
                        onChange={(e) => change(p.uid, { role: e.target.value })}
                        aria-label={`Role of ${p.name}`}
                      />
                      <input
                        className="input"
                        placeholder="Tenure, e.g. Nov 2026 – Oct 2027"
                        maxLength={40}
                        disabled={!canEdit}
                        value={p.tenure}
                        onChange={(e) => change(p.uid, { tenure: e.target.value })}
                        aria-label={`Tenure of ${p.name}`}
                      />
                      <input
                        className="input sm:col-span-2"
                        placeholder="Short line (optional), e.g. Kept every meeting on time"
                        maxLength={160}
                        disabled={!canEdit}
                        value={p.line}
                        onChange={(e) => change(p.uid, { line: e.target.value })}
                        aria-label={`Short line for ${p.name}`}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={!canEdit} loading={busy} onClick={() => save(on)}>
              Save
            </Button>
            <Button variant={on ? 'ghost' : 'gold'} disabled={!canEdit || (!on && !shown)} loading={busy} onClick={() => save(!on)}>
              {on ? 'Hide it' : 'Save & show'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- meet the admins */

/** Suggested titles for the CDS Pass admins; any other title can be typed. */
const ADMIN_ROLES = [
  'Founder & Lead Developer',
  'Co-founder · Community Lead',
  'Co-founder · Testing & Support Lead',
  'Operations & Exco Relations',
  'Product Tester',
  'Member Support',
  'Partnerships',
];

function AdminsCard({ canEdit, isOwner, onMoved }: { canEdit: boolean; isOwner: boolean; onMoved: () => void }) {
  const [on, setOn] = useState(false);
  const [people, setPeople] = useState<AdminCardPerson[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .adminAdminsCard({})
      .then((r) => {
        setOn(r.on);
        setPeople(r.people);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  const change = (sc: string, patch: Partial<AdminCardPerson>) => setPeople((ps) => ps?.map((p) => (p.stateCode === sc ? { ...p, ...patch } : p)) ?? ps);
  const move = (i: number, by: number) =>
    setPeople((ps) => {
      if (!ps) return ps;
      const j = i + by;
      if (j < 0 || j >= ps.length) return ps;
      const next = [...ps];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  async function save(nextOn = on) {
    if (!people) return;
    setBusy(true);
    setError('');
    try {
      await api.adminSetAdminsCard({ on: nextOn, people: people.map(({ stateCode, show, role, line }) => ({ stateCode, show, role, line })) });
      setOn(nextOn);
      toast(nextOn ? '“Meet the admins” is showing' : '“Meet the admins” saved (hidden)', 'success');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const shown = people?.filter((p) => p.show && p.hasAccount).length ?? 0;
  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-bold">🛡️ Meet the admins</p>
          <p className="text-xs text-muted">The people who started CDS Pass, tested it and run it</p>
        </div>
        <Pill tone={on ? 'green' : 'muted'}>{on ? `Showing ${shown}` : 'Hidden'}</Pill>
      </div>
      <p className="text-sm text-muted">
        A green strip on the opening screen and in Profile, separate from the excos strip. It lists you (the owner) and everyone in the <b>Team</b> tab. To add someone, add them in Team first (a viewer can’t change anything).
      </p>
      <ErrorBox>{error}</ErrorBox>
      <datalist id="admin-roles">
        {ADMIN_ROLES.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      {!people ? (
        <div className="h-24 animate-pulse rounded-2xl bg-paper" />
      ) : (
        <ul className="space-y-3">
          {people.map((p, i) => (
            <li key={p.stateCode} className={`space-y-2 rounded-2xl border border-line p-3 ${p.show ? '' : 'opacity-60'}`}>
              <div className="flex items-center gap-3">
                <Avatar src={p.photoURL} name={p.name || p.stateCode} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{p.name || 'No account yet'}</p>
                  <p className="text-xs text-muted">
                    {p.platformRole === 'owner' ? 'Owner' : p.platformRole === 'admin' ? 'Team admin' : 'Viewer'}
                    {!p.hasAccount ? ' · hasn’t signed up, so not shown' : p.photoURL ? '' : ' · no photo yet'}
                  </p>
                </div>
                <div className="flex flex-col">
                  <button type="button" disabled={!canEdit || i === 0} onClick={() => move(i, -1)} className="px-2 text-lg disabled:opacity-30" aria-label="Move up">
                    ▲
                  </button>
                  <button type="button" disabled={!canEdit || i === people.length - 1} onClick={() => move(i, 1)} className="px-2 text-lg disabled:opacity-30" aria-label="Move down">
                    ▼
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Checkbox checked={p.show} onChange={(v) => canEdit && change(p.stateCode, { show: v })} className="text-sm font-semibold">
                  Show in “Meet the admins”
                </Checkbox>
                {isOwner && p.platformRole !== 'owner' && p.hasAccount && (
                  <button
                    type="button"
                    onClick={() => movePerson({ stateCode: p.stateCode, name: p.name }, false, onMoved)}
                    className="h-9 rounded-xl bg-gold-bg px-3 text-xs font-bold text-gold-text"
                  >
                    ⭐ Back to Meet the excos
                  </button>
                )}
              </div>
              {p.show && (
                <div className="grid gap-2">
                  <input
                    className="input"
                    list="admin-roles"
                    placeholder="Title, e.g. Co-founder · Community Lead"
                    maxLength={50}
                    disabled={!canEdit}
                    value={p.role}
                    onChange={(e) => change(p.stateCode, { role: e.target.value })}
                    aria-label={`Title of ${p.name}`}
                  />
                  <input
                    className="input"
                    placeholder="Short line (optional), e.g. Tested every screen before launch"
                    maxLength={160}
                    disabled={!canEdit}
                    value={p.line}
                    onChange={(e) => change(p.stateCode, { line: e.target.value })}
                    aria-label={`Short line for ${p.name}`}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={!canEdit || !people} loading={busy} onClick={() => save(on)}>
          Save
        </Button>
        <Button variant={on ? 'ghost' : 'gold'} disabled={!canEdit || !people || (!on && !shown)} loading={busy} onClick={() => save(!on)}>
          {on ? 'Hide it' : 'Save & show'}
        </Button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- feedback inbox */

const FEEDBACK_LABEL: Record<FeedbackItem['kind'], string> = { idea: '💡 Idea', problem: '🐞 Problem', praise: '🎉 Praise', other: '💬 Other' };

function FeedbackInbox({ canEdit }: { canEdit: boolean }) {
  const [items, setItems] = useState<FeedbackItem[] | null>(null);
  const [emailOn, setEmailOn] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open');
  const [kind, setKind] = useState<'all' | FeedbackItem['kind']>('all');

  const load = useCallback(() => {
    api
      .adminFeedback({})
      .then((r) => {
        setItems(r.items);
        setEmailOn(r.emailOn);
        setError('');
      })
      .catch((e) => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);

  async function setStatus(id: string, status: FeedbackItem['status']) {
    setItems((xs) => xs?.map((x) => (x.id === id ? { ...x, status } : x)) ?? xs);
    try {
      await api.adminSetFeedbackStatus({ id, status });
    } catch (e) {
      toast(errorText(e), 'error');
      load();
    }
  }

  const list = (items ?? []).filter((x) => (filter === 'all' ? true : filter === 'done' ? x.status === 'done' : x.status !== 'done')).filter((x) => kind === 'all' || x.kind === kind);
  const newCount = (items ?? []).filter((x) => x.status === 'new').length;

  return (
    <div className="space-y-4">
      {!emailOn && (
        <p className="rounded-2xl bg-gold-bg px-4 py-3 text-sm text-gold-text">
          📧 Email alerts are off. Feedback is still saved here. To also get it by email, set <b>SMTP_USER</b> and <b>SMTP_PASS</b> on the server.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(['open', 'done', 'all'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`h-9 rounded-full px-4 text-xs font-bold ${filter === f ? 'bg-green text-white' : 'bg-card text-ink shadow-card'}`}>
            {f === 'open' ? `Open${newCount ? ` · ${newCount} new` : ''}` : f === 'done' ? 'Done' : 'All'}
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-line" />
        {(['all', 'idea', 'problem', 'praise', 'other'] as const).map((k) => (
          <button key={k} onClick={() => setKind(k)} className={`h-9 rounded-full px-3 text-xs font-bold ${kind === k ? 'bg-gold text-[#3d2e00]' : 'bg-card text-ink shadow-card'}`}>
            {k === 'all' ? 'Every kind' : FEEDBACK_LABEL[k]}
          </button>
        ))}
        <button onClick={load} className="ml-auto h-9 rounded-full bg-card px-3 text-xs font-bold shadow-card">
          ↻ Refresh
        </button>
      </div>
      <ErrorBox>{error}</ErrorBox>
      {!items ? (
        <div className="card h-32 animate-pulse" />
      ) : list.length === 0 ? (
        <div className="card text-center text-sm text-muted">{items.length ? 'Nothing here.' : 'No feedback yet. Members send it from Profile → Send feedback.'}</div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {list.map((f) => (
            <li key={f.id} className={`card space-y-2 ${f.status === 'new' ? 'ring-2 ring-gold' : ''} ${f.status === 'done' ? 'opacity-70' : ''}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold">{FEEDBACK_LABEL[f.kind]}</p>
                  <p className="truncate text-sm font-bold">
                    {f.fullName || 'Member'} <span className="font-semibold text-muted">· {f.stateCode}</span>
                  </p>
                  <p className="truncate text-xs text-muted">
                    {f.groupName ?? 'No group'}
                    {f.role === 'exco' ? ' · exco' : ''}
                    {f.at ? ` · ${new Date(f.at).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}
                  </p>
                </div>
                <Pill tone={f.status === 'new' ? 'warn' : f.status === 'done' ? 'green' : 'muted'}>{f.status === 'new' ? 'New' : f.status === 'done' ? 'Done' : 'Seen'}</Pill>
              </div>
              <p className="whitespace-pre-wrap break-words rounded-2xl bg-paper p-3 text-sm">{f.message}</p>
              <div className="flex flex-wrap items-center gap-2">
                {f.contactOk && f.phone && (
                  <a
                    href={`https://wa.me/234${f.phone.replace(/\D/g, '').replace(/^(234|0)/, '')}?text=${encodeURIComponent(`Hello ${f.fullName.split(' ')[0]}, this is the CDS Pass team. Thank you for your feedback.`)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex h-9 items-center rounded-xl bg-green-light px-3 text-xs font-bold text-green"
                  >
                    WhatsApp {f.phone}
                  </a>
                )}
                {f.emailed && <span className="text-[11px] text-muted">📧 emailed</span>}
                {canEdit && (
                  <span className="ml-auto flex gap-2">
                    {f.status === 'new' && (
                      <button onClick={() => setStatus(f.id, 'seen')} className="h-9 rounded-xl bg-paper px-3 text-xs font-bold">
                        Mark seen
                      </button>
                    )}
                    <button onClick={() => setStatus(f.id, f.status === 'done' ? 'seen' : 'done')} className="h-9 rounded-xl bg-green px-3 text-xs font-bold text-white">
                      {f.status === 'done' ? 'Reopen' : 'Done ✓'}
                    </button>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Controls tab: spotlight, switches, tight security, banner, maintenance. */
function Controls({ config, canEdit, onSaved }: { config: AdminConfig; canEdit: boolean; onSaved: () => void }) {
  const [banner, setBanner] = useState(config.banner ?? '');
  const [maintenance, setMaintenance] = useState(config.maintenance ?? '');
  const [strikeLimit, setStrikeLimit] = useState(String(config.strikeLimit ?? 2));
  const [lateLaneFrom, setLateLaneFrom] = useState(String(config.lateLaneFrom ?? 30));
  const [busy, setBusy] = useState('');
  const [moveTick, setMoveTick] = useState(0);

  async function save(key: string, patch: Parameters<typeof api.adminSetConfig>[0], done: string) {
    setBusy(key);
    try {
      await api.adminSetConfig(patch);
      toast(done, 'success');
      onSaved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-4">
      {!canEdit && <p className="rounded-2xl bg-gold-bg px-4 py-3 text-sm text-gold-text">You have view-only access.</p>}
      <SpotlightCard key={`s${moveTick}`} canEdit={canEdit} isOwner={config.role === 'owner'} onMoved={() => setMoveTick((n) => n + 1)} />
      <AdminsCard key={`a${moveTick}`} canEdit={canEdit} isOwner={config.role === 'owner'} onMoved={() => setMoveTick((n) => n + 1)} />
      <div className="card space-y-3">
        <p className="font-bold">Switches</p>
        <Checkbox
          checked={config.signupsPaused}
          onChange={(v) => canEdit && save('signups', { signupsPaused: v }, v ? 'New sign-ups paused' : 'Sign-ups open again')}
          className="rounded-2xl bg-paper p-3 text-sm"
        >
          <span className="font-bold">Pause new sign-ups</span>
          <span className="block text-xs text-muted">Existing members keep working.</span>
        </Checkbox>
        <Checkbox
          checked={config.paymentsPaused}
          onChange={(v) => canEdit && save('payments', { paymentsPaused: v }, v ? 'Online payments paused' : 'Online payments back on')}
          className="rounded-2xl bg-paper p-3 text-sm"
        >
          <span className="font-bold">Pause online payments</span>
          <span className="block text-xs text-muted">Members can still pay cash to excos.</span>
        </Checkbox>
      </div>

      <div className={`card space-y-3 ${config.tightSecurity ? 'ring-2 ring-green' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold">🔒 Tight security</p>
          <Pill tone={config.tightSecurity ? 'green' : 'muted'}>{config.tightSecurity ? 'ON' : 'OFF'}</Pill>
        </div>
        <Checkbox
          checked={!!config.tightSecurity}
          onChange={(v) =>
            canEdit &&
            (!v || confirm('Turn ON tight security for every CDS group?\n\nOne phone = one check-in per meeting, and each account gets linked to its phone.')) &&
            save('tight', { tightSecurity: v }, v ? 'Tight security is ON' : 'Tight security is OFF')
          }
          className="rounded-2xl bg-paper p-3 text-sm"
        >
          <span className="font-bold">Turn on tight security</span>
          <span className="block text-xs text-muted">Stops people scanning in their friends with their own phone.</span>
        </Checkbox>
        <ul className="space-y-1.5 rounded-2xl bg-green-light/60 p-3 text-xs text-ink">
          <li>📱 <b>One phone = one check-in per meeting.</b> A phone that already got a number can't scan in another account that day.</li>
          <li>🔗 <b>One account = one phone.</b> An account is linked to the first phone it scans with. A new phone needs the main exco's OK.</li>
          <li>⚠️ <b>Strikes.</b> Each blocked try is a strike for both people (max one a day). Main exco can clear strikes.</li>
          <li>🐢 <b>Late lane.</b> Too many strikes = they can't get an early number, even if they come first.</li>
          <li>🧑‍💼 Excos can still check people in with a printed card or “Give a number”.</li>
        </ul>
        <div className="grid grid-cols-2 gap-2">
          <Field
            label="Strikes before late lane"
            inputMode="numeric"
            value={strikeLimit}
            onChange={(e) => setStrikeLimit(e.target.value.replace(/\D/g, '').slice(0, 2))}
          />
          <Field
            label="Late lane starts at No."
            inputMode="numeric"
            value={lateLaneFrom}
            onChange={(e) => setLateLaneFrom(e.target.value.replace(/\D/g, '').slice(0, 3))}
          />
        </div>
        <p className="text-xs text-muted">
          Now: after <b>{config.strikeLimit ?? 2}</b> strike{(config.strikeLimit ?? 2) === 1 ? '' : 's'}, a person's number will be <b>No. {config.lateLaneFrom ?? 30}</b> or later.
        </p>
        <Button
          variant="outline"
          disabled={!canEdit || (Number(strikeLimit) === (config.strikeLimit ?? 2) && Number(lateLaneFrom) === (config.lateLaneFrom ?? 30))}
          loading={busy === 'strikes'}
          onClick={() => save('strikes', { strikeLimit: Number(strikeLimit), lateLaneFrom: Number(lateLaneFrom) }, 'Security settings saved')}
        >
          Save these numbers
        </Button>
      </div>

      <div className="card space-y-3">
        <p className="font-bold">Announcement banner</p>
        <p className="text-sm text-muted">A gold bar at the top of everyone's app. Leave empty to remove it.</p>
        {config.banner && (
          <div className="flex items-start gap-2 rounded-2xl bg-gold px-3 py-2.5 text-sm font-semibold text-[#3d2e00]">
            <span>📣</span>
            <p className="flex-1">
              <span className="block text-[11px] font-extrabold uppercase tracking-wider opacity-70">Live now</span>
              {config.banner}
            </p>
          </div>
        )}
        <p className="text-xs font-bold text-muted">Quick templates (tap one, then edit if you want)</p>
        <TemplateChips items={BANNER_TEMPLATES} onPick={setBanner} />
        <Field label="Banner text" maxLength={200} placeholder="e.g. New: pay your dues online in CDS Pass" value={banner} onChange={(e) => setBanner(e.target.value)} />
        <p className="text-right text-[11px] text-muted">{banner.length}/200</p>
        {banner.trim() && banner.trim() !== (config.banner ?? '') && (
          <div>
            <p className="mb-1 text-[11px] font-bold text-muted">Preview</p>
            <div className="flex items-start gap-2 rounded-2xl bg-gold px-3 py-2.5 text-sm font-semibold text-[#3d2e00]">
              <span>📣</span>
              <p className="flex-1">{banner.trim()}</p>
              <span className="font-extrabold">✕</span>
            </div>
          </div>
        )}
        <Button variant="gold" disabled={!canEdit} loading={busy === 'banner'} onClick={() => save('banner', { banner: banner.trim() || null }, banner.trim() ? 'Banner is live' : 'Banner removed')}>
          {banner.trim() ? (config.banner ? 'Update banner' : 'Show banner') : 'Remove banner'}
        </Button>
        {config.banner && banner.trim() && (
          <button
            type="button"
            disabled={!canEdit || busy === 'banner'}
            onClick={() => {
              setBanner('');
              void save('banner', { banner: null }, 'Banner removed');
            }}
            className="w-full py-1 text-sm font-bold text-bad disabled:opacity-50"
          >
            Remove the live banner
          </button>
        )}
      </div>

      <div className="card space-y-3">
        <p className="font-bold">Maintenance mode</p>
        <p className="text-sm text-muted">Everyone except the admin team sees an “updating” screen. Use while you upload a big update.</p>
        <TemplateChips items={MAINTENANCE_TEMPLATES} onPick={setMaintenance} />
        <Field label="Message" maxLength={200} placeholder="CDS Pass is updating. Back in 10 minutes." value={maintenance} onChange={(e) => setMaintenance(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            disabled={!canEdit || !maintenance.trim()}
            loading={busy === 'mOn'}
            onClick={() => confirm('Turn maintenance ON for everyone?') && save('mOn', { maintenance: maintenance.trim() }, 'Maintenance is ON')}
          >
            Turn on
          </Button>
          <Button disabled={!canEdit || !config.maintenance} loading={busy === 'mOff'} onClick={() => save('mOff', { maintenance: null }, 'Maintenance is OFF')}>
            Turn off
          </Button>
        </div>
        {config.maintenance && <Pill tone="bad">Maintenance is ON now</Pill>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- broadcast */

const BROADCAST_TEMPLATES: { emoji: string; label: string; title: string; body: string; audience?: 'everyone' | 'excos'; link: string }[] = [
  { emoji: '🎉', label: 'New feature', title: 'New on CDS Pass 🎉', body: 'Good news! We just added something new: . Open CDS Pass to try it.', link: '/home' },
  { emoji: '☀️', label: 'Good morning', title: 'Good morning corpers ☀️', body: 'Have a great day. CDS Pass is ready for your next meeting.', link: '/home' },
  { emoji: '🔔', label: 'Turn on alerts', title: 'Turn on your alerts 🔔', body: 'So your phone buzzes when your batch is called: open CDS Pass → Profile → Turn on alerts.', link: '/home' },
  { emoji: '💳', label: 'Pay dues online', title: 'Pay your dues online 💳', body: 'You can now pay CDS dues in the app with card, transfer or USSD. Open Dues in CDS Pass.', link: '/dues' },
  { emoji: '⬆️', label: 'App updated', title: 'CDS Pass has been updated ⬆️', body: 'We fixed some issues and made the app faster. If anything looks odd, close and reopen the app.', link: '/home' },
  { emoji: '🛠️', label: 'Maintenance', title: 'Short maintenance tonight 🛠️', body: 'CDS Pass will be updating for a few minutes tonight. Thank you for your patience.', link: '/home' },
  { emoji: '🧑‍💼', label: 'Excos: tip', title: 'Tip for excos', body: 'You can now download the register, members and dues lists for Excel from the app.', audience: 'excos', link: '/home' },
];

function Broadcast({ data, canEdit }: { data: AdminOverview; canEdit: boolean }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<'everyone' | 'excos'>('everyone');
  const [target, setTarget] = useState('all');
  const [link, setLink] = useState('/home');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    setError('');
    const where = target === 'all' ? 'ALL CDS groups' : data.groups.find((g) => g.id === target)?.name;
    if (!confirm(`Send "${title}" to ${audience === 'excos' ? 'excos' : 'everyone'} in ${where}?`)) return;
    setBusy(true);
    try {
      const r = await api.adminBroadcast({ title, body, audience, gids: target === 'all' ? [] : [target], link });
      toast(`Sent to ${r.recipients} people`, 'success');
      setTitle('');
      setBody('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-4">
      <div>
        <p className="mb-2 text-sm font-bold">Templates</p>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {BROADCAST_TEMPLATES.map((t) => (
            <button
              key={t.label}
              onClick={() => {
                setTitle(t.title);
                setBody(t.body);
                setLink(t.link);
                if (t.audience) setAudience(t.audience);
              }}
              className="h-10 shrink-0 rounded-full bg-green-light px-4 text-sm font-bold text-green active:scale-95"
            >
              {t.emoji} {t.label}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-muted">Tap one, then edit the words before sending.</p>
      </div>
      <Select
        label="Which CDS groups"
        value={target}
        onChange={setTarget}
        options={[{ value: 'all', label: 'All CDS groups' }, ...data.groups.map((g) => ({ value: g.id, label: g.name, hint: `${g.lga} · ${g.members} members` }))]}
      />
      <Select<'everyone' | 'excos'>
        label="Who"
        value={audience}
        onChange={setAudience}
        options={[
          { value: 'everyone', label: 'Everyone (approved members)' },
          { value: 'excos', label: 'Excos only' },
        ]}
      />
      <Field label="Title" maxLength={60} placeholder="Type a title, or tap a template above" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div>
        <label htmlFor="b-body" className="label">
          Message
        </label>
        <textarea id="b-body" rows={4} maxLength={300} className="input !h-auto resize-none py-3" value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <Select
        label="When they tap it, open"
        value={link}
        onChange={setLink}
        options={[
          { value: '/home', label: 'Home' },
          { value: '/dues', label: 'Dues' },
          { value: '/tag', label: 'My tag' },
          { value: '/scan', label: 'Scan in' },
        ]}
      />
      <ErrorBox>{error}</ErrorBox>
      <Button disabled={!canEdit || title.trim().length < 3 || body.trim().length < 3} loading={busy} onClick={send}>
        <Icon name="bell" /> Send to {target === 'all' ? 'all groups' : 'this group'}
      </Button>
    </div>
  );
}

/* ---------------------------------------------------------------- team */

function Team({ config, onSaved }: { config: AdminConfig; onSaved: () => void }) {
  const [sc, setSc] = useState('');
  const [role, setRole] = useState<'viewer' | 'admin'>('viewer');
  const [busy, setBusy] = useState('');

  async function set(stateCode: string, r: 'viewer' | 'admin' | null) {
    setBusy(stateCode);
    try {
      await api.adminSetTeamMember({ stateCode, role: r });
      toast(r ? 'Team updated' : 'Removed from the team', 'success');
      setSc('');
      onSaved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <p className="font-bold">Admin team</p>
        <p className="text-sm text-muted">
          <b>Viewer</b>: sees charts and all groups. <b>Admin</b>: can also use switches, pause groups, send messages and create groups. Only you
          (owner {config.owner}) can change the team.
        </p>
        <ul className="divide-y divide-line">
          <li className="flex items-center justify-between py-2 text-sm">
            <span className="font-bold">{config.owner}</span>
            <Pill tone="gold">Owner</Pill>
          </li>
          {config.team.map((m) => (
            <li key={m.stateCode} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span className="font-bold">{m.stateCode}</span>
              <span className="flex items-center gap-2">
                <Pill tone={m.role === 'admin' ? 'green' : 'muted'}>{m.role === 'admin' ? 'Admin' : 'Viewer'}</Pill>
                <button
                  disabled={busy === m.stateCode}
                  onClick={() => confirm(`Remove ${m.stateCode} from the team?`) && set(m.stateCode, null)}
                  className="text-xs font-bold text-bad"
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="card space-y-3">
        <p className="font-bold">Add someone</p>
        <Field label="Their state code" placeholder="LA/26B/1234" autoCapitalize="characters" value={sc} onChange={(e) => setSc(e.target.value)} />
        <Select<'viewer' | 'admin'>
          label="Access"
          value={role}
          onChange={setRole}
          options={[
            { value: 'viewer', label: 'Viewer (see only)', hint: 'Best for a partner' },
            { value: 'admin', label: 'Admin (can change things)' },
          ]}
        />
        <Button loading={busy === sc && !!sc} disabled={sc.trim().length < 8} onClick={() => set(sc.trim(), role)}>
          Add to team
        </Button>
        <p className="text-xs text-muted">They need a CDS Pass account. After you add them, they log out and in again to see Admin mode.</p>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- page */

export default function Admin() {
  const role = usePlatformRole();
  const [tab, setTab] = useState<Tab>('overview');
  const [data, setData] = useState<AdminOverview | null>(null);
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setError('');
    try {
      const [o, c] = await Promise.all([api.adminOverview({ refresh }), api.adminGetConfig({})]);
      setData(o);
      setConfig(c);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (role === null && error) return <Navigate to="/home" replace />;
  const canEdit = config?.role === 'owner' || config?.role === 'admin';
  const tabs: { id: Tab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'groups', label: 'Groups' },
    { id: 'controls', label: 'Controls' },
    { id: 'message', label: 'Message' },
    { id: 'feedback', label: 'Feedback' },
    ...(config?.role === 'owner' ? [{ id: 'team' as Tab, label: 'Team' }] : []),
  ];

  return (
    <div className="min-h-[100dvh] bg-paper text-ink">
      <header className="hero-green px-5 pb-6 pt-[max(env(safe-area-inset-top),20px)] text-white">
        <div className="mx-auto max-w-5xl">
          <p className="text-sm text-green-mid">
            🛡️ Admin mode{config ? ` · you are ${config.role === 'owner' ? 'the owner' : config.role === 'admin' ? 'a team admin' : 'a viewer (see only)'}` : ''}
          </p>
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-2xl font-extrabold">CDS Pass control room</h1>
            <button
              onClick={() => load(true)}
              disabled={loading}
              className="ml-auto h-9 shrink-0 rounded-full bg-white/15 px-3 text-xs font-bold disabled:opacity-50"
            >
              {loading ? 'Loading…' : 'Refresh'}
            </button>
            <ModeSwitch />
          </div>
          <div className="mt-4 flex gap-1 overflow-x-auto rounded-2xl bg-white/10 p-1">
            {tabs.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)} className={`relative h-10 shrink-0 flex-1 rounded-xl px-3 text-sm font-bold ${tab === t.id ? 'text-brand' : 'text-white'}`}>
                {tab === t.id && <motion.span layoutId="admin-tab" className="absolute inset-0 rounded-xl bg-white" />}
                <span className="relative">{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      </header>
      <Page className="mx-auto max-w-5xl space-y-4 pb-16">
        <ErrorBox>{error}</ErrorBox>
        {!data || !config ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="card h-48 animate-pulse" />
            ))}
          </div>
        ) : tab === 'overview' ? (
          <Overview data={data} />
        ) : tab === 'groups' ? (
          <Groups data={data} canEdit={canEdit} onChanged={() => load(true)} />
        ) : tab === 'controls' ? (
          <Controls key={JSON.stringify(config)} config={config} canEdit={canEdit} onSaved={() => load()} />
        ) : tab === 'message' ? (
          <Broadcast data={data} canEdit={canEdit} />
        ) : tab === 'feedback' ? (
          <FeedbackInbox canEdit={canEdit} />
        ) : (
          <Team config={config} onSaved={() => load()} />
        )}
      </Page>
    </div>
  );
}
