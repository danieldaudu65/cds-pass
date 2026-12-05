import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useState } from 'react';
import { api, type SpotlightPublic } from '../lib/api';
import { Avatar } from './Avatar';

/**
 * "Meet the excos behind CDS Pass": the NDLEA/Horticulture CDS excos, where CDS Pass was built.
 * A strip on the opening screen (and in Profile) opens a swipeable slideshow.
 * Only names, photos, roles, tenure and a short line come from the server — never state codes.
 */

type Shown = Extract<SpotlightPublic, { on: true }>;

let cached: Promise<SpotlightPublic> | null = null;

/** Loads the spotlight once per visit. Returns null while loading, when it is off, or if it fails. */
export function useSpotlight(): Shown | null {
  const [data, setData] = useState<Shown | null>(null);
  useEffect(() => {
    let alive = true;
    cached ??= api.spotlight({}).catch(() => {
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

/** The tappable line: overlapping photos + "Meet the excos behind CDS Pass". */
export function SpotlightStrip({ data, onOpen, className = '' }: { data: Shown; onOpen: () => void; className?: string }) {
  const faces = data.people.slice(0, 4);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full items-center gap-3 rounded-2xl bg-gold-bg px-3 py-2.5 text-left transition active:scale-[0.99] ${className}`}
    >
      <span className="flex shrink-0 -space-x-3">
        {faces.map((p, i) => (
          <span key={i} className="rounded-full ring-2 ring-paper">
            <Avatar src={p.photoURL} name={p.name} size={32} />
          </span>
        ))}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-extrabold text-ink">⭐ Meet the excos behind CDS Pass</span>
        <span className="block truncate text-xs text-gold-text">{data.groupName}</span>
      </span>
      <span className="text-lg font-extrabold text-gold-text" aria-hidden>
        →
      </span>
    </button>
  );
}

type Slide =
  | { kind: 'intro' }
  | { kind: 'person'; i: number }
  | { kind: 'builder' };

/** Words on the slideshow, so the same slides can show the excos or the admins. */
export interface SlidesCopy {
  header: string;
  introTitle: string;
  introHighlight: string;
  introText: string;
  badge: string;
  ariaLabel: string;
}

const EXCO_COPY = (groupName: string): SlidesCopy => ({
  header: 'CDS PASS · THE TEAM BEHIND IT',
  introTitle: 'Built in',
  introHighlight: groupName,
  introText: 'CDS Pass was built while serving in this CDS. These excos tested it first and helped make it work for everyone. Swipe to meet them.',
  badge: '⭐ FOUNDING EXCO',
  ariaLabel: 'The excos behind CDS Pass',
});

/** Full-screen slideshow. Swipe, use the arrows, or let it move on by itself. */
export function SpotlightSlides({
  data,
  onClose,
  cta,
  copy: copyIn,
}: {
  data: Shown;
  onClose: () => void;
  cta?: { label: string; onClick: () => void };
  copy?: SlidesCopy;
}) {
  const copy = copyIn ?? EXCO_COPY(data.groupName);
  const slides: Slide[] = [{ kind: 'intro' }, ...data.people.map((_, i) => ({ kind: 'person' as const, i })), ...(data.builder ? [{ kind: 'builder' as const }] : [])];
  const [[at, dir], setAt] = useState<[number, number]>([0, 1]);
  const [paused, setPaused] = useState(false);
  const last = slides.length - 1;

  const go = useCallback(
    (to: number, pause = true) => {
      if (pause) setPaused(true);
      setAt(([cur]) => [Math.max(0, Math.min(last, to)), to >= cur ? 1 : -1]);
    },
    [last],
  );

  // Moves on every 6 seconds until someone swipes or taps; stops on the last slide.
  useEffect(() => {
    if (paused || at >= last) return;
    const t = setTimeout(() => go(at + 1, false), 6000);
    return () => clearTimeout(t);
  }, [at, paused, last, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') go(at + 1);
      if (e.key === 'ArrowLeft') go(at - 1);
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [at, go, onClose]);

  const onDragEnd = (_: unknown, info: { offset: { x: number }; velocity: { x: number } }) => {
    if (info.offset.x < -60 || info.velocity.x < -400) go(at + 1);
    else if (info.offset.x > 60 || info.velocity.x > 400) go(at - 1);
  };

  const slide = slides[at];
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="hero-green fixed inset-0 z-50 flex flex-col text-white"
      role="dialog"
      aria-modal="true"
      aria-label={copy.ariaLabel}
    >
      <div className="flex items-center justify-between px-5 pt-[max(1rem,env(safe-area-inset-top))]">
        <span className="text-xs font-extrabold tracking-widest text-green-mid">{copy.header}</span>
        <button type="button" onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-xl font-bold" aria-label="Close">
          ✕
        </button>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        <AnimatePresence initial={false} custom={dir} mode="popLayout">
          <motion.div
            key={at}
            custom={dir}
            variants={{
              enter: (d: number) => ({ x: d * 320, opacity: 0 }),
              center: { x: 0, opacity: 1 },
              exit: (d: number) => ({ x: d * -320, opacity: 0 }),
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ type: 'spring', stiffness: 260, damping: 30 }}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.25}
            onDragEnd={onDragEnd}
            className="w-full max-w-md cursor-grab touch-pan-y px-8 text-center active:cursor-grabbing"
          >
            {slide.kind === 'intro' && (
              <div className="space-y-5">
                <div className="flex justify-center -space-x-4">
                  {data.people.slice(0, 5).map((p, i) => (
                    <span key={i} className="rounded-full ring-4 ring-green-dark">
                      <Avatar src={p.photoURL} name={p.name} size={64} />
                    </span>
                  ))}
                </div>
                <h2 className="text-3xl font-extrabold leading-tight">
                  {copy.introTitle}
                  <br />
                  <span className="text-gold">{copy.introHighlight}</span>
                </h2>
                <p className="text-base text-white/80">{copy.introText}</p>
              </div>
            )}

            {slide.kind === 'person' &&
              (() => {
                const p = data.people[slide.i];
                return (
                  <div className="flex flex-col items-center space-y-4">
                    <Avatar src={p.photoURL} name={p.name} size={168} ring />
                    <span className="rounded-full bg-gold px-3 py-1 text-xs font-extrabold tracking-wide text-ink">{copy.badge}</span>
                    <div className="space-y-1">
                      <h2 className="text-2xl font-extrabold leading-tight">{p.name}</h2>
                      {p.role && <p className="text-lg font-bold text-gold">{p.role}</p>}
                      {p.tenure && <p className="text-sm font-semibold text-white/70">{p.tenure}</p>}
                    </div>
                    {p.line && <p className="max-w-xs text-base italic text-white/85">“{p.line}”</p>}
                  </div>
                );
              })()}

            {slide.kind === 'builder' && data.builder && (
              <div className="flex flex-col items-center space-y-4">
                <Avatar src={data.builder.photoURL} name={data.builder.name} size={120} ring />
                <div className="space-y-1">
                  <p className="text-xs font-extrabold tracking-widest text-green-mid">BUILT BY</p>
                  <h2 className="text-2xl font-extrabold">{data.builder.name}</h2>
                  <p className="text-sm text-white/75">while serving in {data.groupName}</p>
                </div>
                <p className="max-w-xs text-base text-white/85">Thank you to every exco and member who queued, tested and believed in it.</p>
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        {at > 0 && (
          <button type="button" onClick={() => go(at - 1)} className="absolute left-2 hidden h-11 w-11 place-items-center rounded-full bg-white/10 text-xl sm:grid" aria-label="Previous">
            ‹
          </button>
        )}
        {at < last && (
          <button type="button" onClick={() => go(at + 1)} className="absolute right-2 hidden h-11 w-11 place-items-center rounded-full bg-white/10 text-xl sm:grid" aria-label="Next">
            ›
          </button>
        )}
      </div>

      <div className="space-y-4 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex justify-center gap-1.5">
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              aria-label={`Slide ${i + 1} of ${slides.length}`}
              className={`h-2 rounded-full transition-all ${i === at ? 'w-6 bg-gold' : 'w-2 bg-white/30'}`}
            />
          ))}
        </div>
        {at === last ? (
          cta ? (
            <button type="button" onClick={cta.onClick} className="h-14 w-full rounded-2xl bg-gold font-extrabold text-ink">
              {cta.label}
            </button>
          ) : (
            <button type="button" onClick={onClose} className="h-14 w-full rounded-2xl bg-white/10 font-extrabold">
              Close
            </button>
          )
        ) : (
          <button type="button" onClick={() => go(at + 1)} className="h-14 w-full rounded-2xl bg-white/10 font-extrabold">
            Next
          </button>
        )}
      </div>
    </motion.div>
  );
}

/** Strip + slideshow together, for pages that just need "show it here". */
export function Spotlight({ className, cta }: { className?: string; cta?: { label: string; onClick: () => void } }) {
  const data = useSpotlight();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  return (
    <>
      <SpotlightStrip data={data} onOpen={() => setOpen(true)} className={className} />
      <AnimatePresence>{open && <SpotlightSlides data={data} onClose={() => setOpen(false)} cta={cta} />}</AnimatePresence>
    </>
  );
}
