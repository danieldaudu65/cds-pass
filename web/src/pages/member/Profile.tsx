import { useEffect, useState } from 'react';
import { PhotoPicker } from '../../components/PhotoPicker';
import { ThemeToggle } from '../../components/ThemeToggle';
import { Button, ErrorBox, Field, Icon, Page, Pill, TopBar } from '../../components/ui';
import { useAuth, useMe } from '../../hooks/useAuth';
import { useGroup } from '../../hooks/useLive';
import { api } from '../../lib/api';
import { errorText } from '../../lib/firebase';
import { MyGroups } from '../../components/MyGroups';
import { enableNotifications, pushState, type PushState } from '../../lib/messaging';
import { normalizePhone } from '../../lib/rules';
import { toast } from '../../lib/toast';
import { uploadAvatar } from '../../lib/upload';
import { Spotlight } from '../../components/Spotlight';
import { MeetAdmins } from '../../components/MeetAdmins';
import { Link } from 'react-router-dom';
import { normalizeStateCode } from '../../lib/rules';

export default function Profile() {
  const me = useMe();
  const { logout } = useAuth();
  const group = useGroup(me.groupId);
  const [push, setPush] = useState<PushState>('default');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [phone, setPhone] = useState(me.phone);
  const [fullName, setFullName] = useState(me.fullName);
  const [stateCode, setStateCode] = useState(me.stateCode);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void pushState(me.uid).then(setPush);
  }, [me.uid]);

  async function turnOnPush() {
    setError('');
    setBusy('push');
    try {
      await enableNotifications(me.uid);
      setPush('enabled');
      toast('Notifications on', 'success', "We'll buzz you when your batch is called.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  async function save() {
    setError('');
    const p = normalizePhone(phone);
    if (!p) return setError('Enter a valid Nigerian phone number.');
    const name = fullName.trim().replace(/\s+/g, ' ');
    if (name.length < 3) return setError('Enter your full name as it is on your NYSC ID card.');
    const sc = normalizeStateCode(stateCode);
    if (!sc) return setError('Enter a valid state code, e.g. LA/26B/1142.');
    const codeChanged = sc !== me.stateCode;
    if (
      codeChanged &&
      !confirm(
        `Change your state code to ${sc}?\n\nFrom now on you will log in with ${sc}. Your main exco will be told, and it must match your NYSC ID card.`,
      )
    )
      return;
    setBusy('save');
    try {
      // Saved through the server so every CDS group you're in shows the new details.
      const patch: { phone: string; photoURL?: string; fullName?: string; stateCode?: string } = { phone: p };
      if (name !== me.fullName) patch.fullName = name;
      if (codeChanged) patch.stateCode = sc;
      if (photo) patch.photoURL = await uploadAvatar(me.uid, photo);
      const r = await api.updateMyProfile(patch);
      setPhoto(null);
      setStateCode(sc);
      setFullName(name);
      toast('Profile saved', 'success', r.stateCodeChanged ? `Next time, log in with ${sc}.` : undefined);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <TopBar title="Profile" sub={group?.name} />
      <Page className="space-y-4">
        <div className="card">
          <PhotoPicker value={photo} currentPhotoURL={me.photoURL} onChange={(b, err) => (setPhoto(b), setError(err ?? ''))} />
          {!photo && me.photoURL && (
            <p className="mt-3 text-center text-xs text-muted">Your current photo is shown on your tag. Pick a new one to replace it.</p>
          )}
        </div>

        <div className="card space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-lg font-extrabold">{me.fullName}</p>
              <p className="text-sm font-semibold text-muted">{me.stateCode}</p>
            </div>
            <Pill>{me.role === 'exco' ? 'Exco' : 'Member'}</Pill>
          </div>
          <Field label="Full name" value={fullName} maxLength={80} autoComplete="name" onChange={(e) => setFullName(e.target.value)} />
          <Field
            label="State code"
            value={stateCode}
            maxLength={14}
            autoCapitalize="characters"
            onChange={(e) => setStateCode(e.target.value.toUpperCase())}
          />
          <Field label="Phone number" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <p className="text-xs text-muted">
            Your name and state code must match your NYSC ID card. Your state code is also your login, so if you change it, log in with the new one. Your main exco is told about the change.
          </p>
          <Button loading={busy === 'save'} onClick={save}>
            Save changes
          </Button>
        </div>

        <div className="card space-y-3">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-green-light text-green">
              <Icon name="bell" />
            </span>
            <div className="flex-1">
              <p className="font-bold">Batch alerts</p>
              <p className="text-sm text-muted">
                {push === 'enabled'
                  ? 'Enabled on this device. Your phone can buzz when your batch is called.'
                  : push === 'granted'
                    ? 'Browser permission is allowed. Connect this device to turn on batch alerts.'
                  : push === 'denied'
                    ? 'Blocked. Allow notifications in your browser settings.'
                    : push === 'unsupported'
                      ? 'Not available on this browser. Keep CDS Pass open on CDS day.'
                      : 'Get a buzz when it is your turn to thumbprint.'}
              </p>
            </div>
          </div>
          {push !== 'enabled' && push !== 'denied' && push !== 'unsupported' && (
            <Button variant="ghost" loading={busy === 'push'} onClick={turnOnPush}>
              Turn on alerts
            </Button>
          )}
        </div>

        <MyGroups />

        <div className="card">
          <ThemeToggle />
        </div>

        <Link to="/feedback" className="card flex items-center gap-3 !p-4">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-gold-bg text-xl">💬</span>
          <div className="flex-1">
            <p className="font-bold">Send feedback</p>
            <p className="text-xs text-muted">An idea, a problem or something you love? Tell the CDS Pass admins.</p>
          </div>
          <span className="text-green">→</span>
        </Link>

        <div className="space-y-2">
          <Spotlight />
          <MeetAdmins />
        </div>

        <ErrorBox>{error}</ErrorBox>

        <Button variant="outline" onClick={logout}>
          <Icon name="logout" /> Log out
        </Button>
        <p className="text-center text-xs text-muted">CDS Pass is an independent tool for CDS groups. Not affiliated with NYSC.</p>
      </Page>
    </>
  );
}
