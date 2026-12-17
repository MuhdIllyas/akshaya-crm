import React, { useRef, useState } from 'react';
import { FiCheck, FiImage, FiTrash2, FiUploadCloud } from 'react-icons/fi';
import { toast } from 'react-toastify';
import { useTheme } from '../context/ThemeContext';
import { BLUR_RANGE, CARDS_RANGE, PHOTO_THEME, photoSwatches } from '../theme/photoTheme';

const Slider = ({ id, label, value, unit, range, onChange }) => (
  <div>
    <div className="flex items-center justify-between text-sm">
      <label htmlFor={id} className="font-medium text-gray-700">{label}</label>
      <span className="tabular-nums text-gray-500">{value}{unit}</span>
    </div>
    <input
      id={id}
      type="range"
      min={range.min}
      max={range.max}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="h-8 w-full cursor-pointer accent-navy-700"
    />
  </div>
);

// My Profile → Background photo: a picture behind every page, with the colours matched to it.
export default function BackgroundPhotoCard() {
  const { colourTheme, setColourTheme, photo, uploadPhoto, updatePhoto, removePhoto } = useTheme();
  const fileInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const inUse = colourTheme === PHOTO_THEME;

  const run = async (action, fallback) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      // Our server's message, or the one from preparing the photo; not axios's technical one
      toast.error(err?.response?.data?.error || (err?.isAxiosError ? fallback : err?.message) || fallback);
    } finally {
      setBusy(false);
    }
  };

  const onFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = ''; // so the same photo can be chosen again
    if (file) run(() => uploadPhoto(file), 'Could not save the photo. Please try again.');
  };

  const onRemove = () => {
    if (window.confirm('Remove your background photo? You can upload it again later.')) {
      run(removePhoto, 'Could not remove the photo. Please try again.');
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-md">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b border-gray-100 px-6 py-4">
        <h2 className="flex items-center gap-2 whitespace-nowrap text-lg font-semibold text-gray-800">
          <FiImage aria-hidden="true" /> Background photo
        </h2>
        <span className="text-xs text-gray-500">Saved to your account</span>
      </div>

      <div className="space-y-5 p-6">
        {photo && (
          <div className="flex items-center gap-4">
            <img
              src={`${import.meta.env.VITE_API_URL}${photo.url}`}
              alt="Your background"
              className="h-20 w-32 shrink-0 rounded-xl border border-gray-200 object-cover"
            />
            {inUse ? (
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700">
                <FiCheck aria-hidden="true" /> In use
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setColourTheme(PHOTO_THEME)}
                className="min-h-[44px] rounded-xl border border-gray-300 px-4 text-sm font-semibold text-navy-700 hover:bg-gray-50"
              >
                Use this photo
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          <input ref={fileInput} type="file" accept="image/*" onChange={onFile} className="hidden" aria-label="Background photo file" />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-navy-700 px-4 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
          >
            <FiUploadCloud aria-hidden="true" />
            {busy ? 'Please wait…' : photo ? 'Change photo' : 'Upload a photo'}
          </button>
          {photo && (
            <button
              type="button"
              disabled={busy}
              onClick={onRemove}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-gray-300 px-4 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
            >
              <FiTrash2 aria-hidden="true" /> Remove
            </button>
          )}
        </div>

        {photo && inUse && (
          <>
            <div>
              <p className="text-sm font-medium text-gray-700">Colour from your photo</p>
              <div role="radiogroup" aria-label="Colour from your photo" className="mt-2 flex gap-3">
                {photoSwatches(photo.settings).map((swatch, index) => {
                  const active = index === photo.settings.pick;
                  return (
                    <button
                      key={index}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={`Colour ${index + 1}`}
                      onClick={() => updatePhoto({ pick: index })}
                      className={`grid h-11 flex-1 place-items-center rounded-xl bg-[var(--swatch)] text-white ${
                        active ? 'ring-2 ring-navy-500 ring-offset-2' : ''
                      }`}
                      style={{ '--swatch': swatch }}
                    >
                      {active && <FiCheck aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>
            <Slider id="photo-blur" label="Photo blur" unit=" px" range={BLUR_RANGE} value={photo.settings.blur} onChange={(blur) => updatePhoto({ blur })} />
            <Slider id="photo-cards" label="Card strength" unit="%" range={CARDS_RANGE} value={photo.settings.cards} onChange={(cards) => updatePhoto({ cards })} />
          </>
        )}
      </div>

      <p className="border-t border-gray-100 bg-gray-50 px-6 py-3 text-xs text-gray-500">
        Shows behind every page, only on your account. Buttons and links change to match it, and status colours stay the same.
      </p>
    </div>
  );
}
