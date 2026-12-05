import { AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { api, type AdminsPublic } from '../lib/api';
import { Avatar } from './Avatar';
import { SpotlightSlides, type SlidesCopy } from './Spotlight';

/**
 * "Meet the admins": the people who started CDS Pass, tested it and run the platform.
 * Kept apart from the excos spotlight (gold): this strip is green and has its own slideshow.
 */

type Shown = Extract<AdminsPublic, { on: true }>;
let cached: Promise<AdminsPublic> | null = null;

export function useAdmins(): Shown | null {
  const [data, setData] = useState<Shown | null>(null);
  useEffect(() => {
    let alive = true;
    cached ??= api.platformAdmins({}).catch(() => {
      cached = null;
      return { on: false } as const;
    });
    void cached.then((d) => {
      if (alive && d.on && d.people.length) setData(d);
    });
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

const COPY: SlidesCopy = {
  header: 'CDS PASS · MEET THE ADMINS',
  introTitle: 'The people behind',
  introHighlight: 'CDS Pass',
  introText: 'They saw the queues, brought the idea, tested every screen and still look after CDS Pass for every CDS group. Swipe to meet them.',
  badge: '🛡️ CDS PASS ADMIN',
  ariaLabel: 'The admins of CDS Pass',
};

export function MeetAdmins({ className = '', cta }: { className?: string; cta?: { label: string; onClick: () => void } }) {
  const data = useAdmins();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const faces = data.people.slice(0, 4);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex w-full items-center gap-3 rounded-2xl bg-green-light px-3 py-2.5 text-left transition active:scale-[0.99] ${className}`}
      >
        <span className="flex shrink-0 -space-x-3">
          {faces.map((p, i) => (
            <span key={i} className="rounded-full ring-2 ring-paper">
              <Avatar src={p.photoURL} name={p.name} size={32} />
            </span>
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold text-ink">🛡️ Meet the admins of CDS Pass</span>
          <span className="block truncate text-xs font-semibold text-green">{data.people.map((p) => p.name.split(' ')[0]).join(' · ')}</span>
        </span>
        <span className="text-lg font-extrabold text-green" aria-hidden>
          →
        </span>
      </button>
      <AnimatePresence>
        {open && (
          <SpotlightSlides
            data={{ on: true, groupName: 'CDS Pass', people: data.people.map((p) => ({ ...p, tenure: '' })), builder: null }}
            onClose={() => setOpen(false)}
            cta={cta}
            copy={COPY}
          />
        )}
      </AnimatePresence>
    </>
  );
}
