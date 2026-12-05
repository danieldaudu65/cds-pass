import { useEffect, useMemo, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button, Checkbox, Page, TopBar } from '../../components/ui';
import { useMe } from '../../hooks/useAuth';
import { useGroup, useGroupMembers } from '../../hooks/useLive';
import { toast } from '../../lib/toast';

/** Cloudinary: a small square face crop, so the PDF is light and every photo lines up. */
function thumb(url: string | null) {
  if (!url) return null;
  if (url.includes('res.cloudinary.com') && url.includes('/upload/') && !/\/upload\/[a-z]_/.test(url)) {
    return url.replace('/upload/', '/upload/c_fill,g_face,w_420,h_420,q_auto,f_jpg/');
  }
  return url;
}

const batchOf = (stateCode: string) => stateCode.split('/')[1] ?? '';

/**
 * Exco: a photo gallery of the CDS members (photo + name, 3–5 per row) that saves as a PDF.
 * Uses the phone's "Print → Save as PDF", so it needs no extra app.
 */
export default function Gallery() {
  const me = useMe();
  const group = useGroup(me.groupId);
  const members = useGroupMembers(me.groupId);

  const [cols, setCols] = useState<3 | 4 | 5>(4);
  const [batch, setBatch] = useState('all');
  const [showCode, setShowCode] = useState(true);
  const [withoutPhoto, setWithoutPhoto] = useState(false);
  const [title, setTitle] = useState('');
  const [loaded, setLoaded] = useState(0);

  const approved = useMemo(() => (members ?? []).filter((m) => m.status === 'approved'), [members]);
  const batches = useMemo(() => [...new Set(approved.map((m) => batchOf(m.stateCode)).filter(Boolean))].sort(), [approved]);
  const people = useMemo(
    () =>
      approved
        .filter((m) => batch === 'all' || batchOf(m.stateCode) === batch)
        .filter((m) => withoutPhoto || m.photoURL)
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [approved, batch, withoutPhoto],
  );
  const photos = people.filter((p) => p.photoURL).length;
  const noPhoto = approved.filter((m) => (batch === 'all' || batchOf(m.stateCode) === batch) && !m.photoURL).length;
  const heading = title.trim() || `${group?.name ?? 'CDS'} · Corps members${batch === 'all' ? '' : ` · Batch ${batch}`}`;

  useEffect(() => setLoaded(0), [people]);

  function savePdf() {
    if (!people.length) return;
    if (loaded < photos) {
      toast('Photos still loading', 'info', `${loaded} of ${photos} ready. Try again in a moment.`);
      return;
    }
    toast('Choose “Save as PDF”', 'info', 'In the print screen, set the printer to “Save as PDF”.');
    setTimeout(() => window.print(), 300);
  }

  const date = new Date().toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });

  return (
    <>
      {/* Only the gallery is printed; everything else on the screen is hidden. */}
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          body * { visibility: hidden !important; }
          #cds-gallery, #cds-gallery * { visibility: visible !important; }
          #cds-gallery { position: absolute; inset: 0 auto auto 0; width: 100%; padding: 0 !important; box-shadow: none !important; border: 0 !important; background: #fff !important; }
          .gallery-card { break-inside: avoid; page-break-inside: avoid; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <TopBar title="Photo gallery" back="/exco/members" sub="Save as PDF" />
      <Page className="space-y-4">
        <div className="card space-y-4 print:hidden">
          <div>
            <p className="mb-2 text-xs font-bold text-muted">Per row</p>
            <div className="grid grid-cols-3 gap-2">
              {([3, 4, 5] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCols(n)}
                  className={`h-11 rounded-xl text-sm font-extrabold ${cols === n ? 'bg-green text-white' : 'bg-paper text-ink'}`}
                >
                  {n} per row
                </button>
              ))}
            </div>
          </div>
          {batches.length > 1 && (
            <div>
              <p className="mb-2 text-xs font-bold text-muted">Batch</p>
              <div className="flex flex-wrap gap-2">
                {['all', ...batches].map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBatch(b)}
                    className={`h-9 rounded-full px-4 text-xs font-bold ${batch === b ? 'bg-green text-white' : 'bg-paper text-ink'}`}
                  >
                    {b === 'all' ? 'All' : b}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-muted">Title on the PDF</span>
            <input className="input" placeholder={heading} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <Checkbox checked={showCode} onChange={setShowCode} className="text-sm font-semibold">
            Show state codes under names
          </Checkbox>
          <Checkbox checked={withoutPhoto} onChange={setWithoutPhoto} className="text-sm font-semibold">
            Include people without a photo ({noPhoto})
          </Checkbox>
          <Button variant="gold" disabled={!people.length} onClick={savePdf}>
            ⬇ Save as PDF ({people.length})
          </Button>
          <p className="text-xs text-muted">
            {loaded < photos ? `Loading photos… ${loaded}/${photos}. ` : ''}On the print screen pick “Save as PDF”. On iPhone, tap Share → Print, then pinch out the preview to save.
          </p>
        </div>

        {/* The gallery itself (what the PDF looks like) */}
        <div id="cds-gallery" className="theme-light rounded-3xl bg-white p-5 text-[#0d1f15] shadow-card">
          <div className="mb-4 flex items-end justify-between gap-3 border-b-2 border-[#0b6b3a] pb-3">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#0b6b3a]">CDS Pass · Photo gallery</p>
              <h1 className="text-lg font-extrabold leading-tight">{heading}</h1>
            </div>
            <p className="shrink-0 text-right text-[11px] text-[#5b6b62]">
              {people.length} {people.length === 1 ? 'person' : 'people'}
              <br />
              {date}
            </p>
          </div>

          {members === undefined ? (
            <p className="py-10 text-center text-sm text-[#5b6b62]">Loading members…</p>
          ) : people.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#5b6b62]">Nobody to show. Try another batch or include people without a photo.</p>
          ) : (
            <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {people.map((p) => {
                const src = thumb(p.photoURL);
                return (
                  <div key={p.uid} className="gallery-card flex flex-col items-center text-center">
                    <div className="aspect-square w-full overflow-hidden rounded-2xl bg-[#e8f3ec] ring-1 ring-[#d6e4db]">
                      {src ? (
                        <img
                          src={src}
                          alt={p.fullName}
                          className="h-full w-full object-cover"
                          onLoad={() => setLoaded((n) => n + 1)}
                          onError={() => setLoaded((n) => n + 1)}
                        />
                      ) : (
                        <div className="grid h-full w-full place-items-center">
                          <Avatar src={null} name={p.fullName} size={56} />
                        </div>
                      )}
                    </div>
                    <p className={`mt-1.5 font-bold leading-tight ${cols === 5 ? 'text-[10px]' : cols === 4 ? 'text-[11px]' : 'text-xs'}`}>{p.fullName}</p>
                    {showCode && <p className="text-[9px] font-semibold text-[#5b6b62]">{p.stateCode}</p>}
                  </div>
                );
              })}
            </div>
          )}
          <p className="mt-5 text-center text-[9px] text-[#5b6b62]">Made with CDS Pass · cdspass.name.ng</p>
        </div>
      </Page>
    </>
  );
}
