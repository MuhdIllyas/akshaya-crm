import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

// A boxed, auto-rotating carousel used inside dark welcome banners. Each slide
// gets an icon + label header and a story-style progress bar (not just a dot),
// so it reads as its own highlight card and the rotation itself is noticeable.
// The card is a fixed size (capped width, fixed height) so the banner doesn't
// grow or shrink as slides with more or less content rotate through.
// Pauses on hover/focus; a dot/segment can also be clicked to jump straight there.
const BannerCarousel = ({ slides, intervalMs = 6000, height = 168, maxWidth = 520 }) => {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [cycle, setCycle] = useState(0); // bumped on every slide change, restarts the progress fill
  const count = slides.length;

  useEffect(() => {
    if (paused || count <= 1) return;
    const timer = setInterval(() => {
      setIndex((i) => (i + 1) % count);
      setCycle((c) => c + 1);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [paused, count, intervalMs]);

  // Keep the index valid if the number of slides changes (e.g. "Upcoming" appears/disappears)
  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  const goTo = (i) => {
    setIndex(i);
    setCycle((c) => c + 1);
  };

  if (!count) return null;
  const current = slides[Math.min(index, count - 1)];

  return (
    <div
      className="w-full"
      style={{ maxWidth }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div
        className="relative w-full overflow-hidden rounded-2xl bg-white/10 ring-1 ring-white/15 px-5 py-4 flex flex-col"
        style={{ height }}
      >
        <div className="flex items-center gap-2 mb-2.5 flex-shrink-0">
          {current.icon && (
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-white/15 text-white">
              {current.icon}
            </span>
          )}
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/75">{current.label}</span>
        </div>
        <AnimatePresence mode="wait">
          <motion.div
            key={current.key}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            className="flex-1 min-h-0 flex flex-col justify-center overflow-hidden"
          >
            {current.content}
          </motion.div>
        </AnimatePresence>
      </div>

      {count > 1 && (
        <div className="mt-3 flex items-center gap-1.5" role="tablist" aria-label="Banner highlights">
          {slides.map((slide, i) => (
            <button
              key={slide.key}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Show ${slide.label} highlight`}
              onClick={() => goTo(i)}
              className="relative h-1.5 flex-1 max-w-[44px] overflow-hidden rounded-full bg-white/20"
            >
              {i === index ? (
                paused ? (
                  <span className="absolute inset-0 rounded-full bg-white" />
                ) : (
                  <motion.span
                    key={cycle}
                    className="absolute inset-y-0 left-0 rounded-full bg-white"
                    initial={{ width: '0%' }}
                    animate={{ width: '100%' }}
                    transition={{ duration: intervalMs / 1000, ease: 'linear' }}
                  />
                )
              ) : (
                <span className={`absolute inset-0 rounded-full ${i < index ? 'bg-white/55' : 'bg-white/20'}`} />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default BannerCarousel;
