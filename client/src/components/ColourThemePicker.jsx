import React from 'react';
import { FiCheck } from 'react-icons/fi';
import { useTheme } from '../context/ThemeContext';
import { THEMES } from '../theme/themes';

// Sidebar picker for the staff member's colour theme (saved on their account).
const ColourThemePicker = ({ collapsed = false }) => {
  const { colourTheme, setColourTheme } = useTheme();
  const index = Math.max(0, THEMES.findIndex((theme) => theme.id === colourTheme));
  const current = THEMES[index];

  if (collapsed) {
    const next = THEMES[(index + 1) % THEMES.length];
    return (
      <button
        type="button"
        onClick={() => setColourTheme(next.id)}
        title={`Colour theme: ${current.label}. Switch to ${next.label}`}
        aria-label={`Colour theme: ${current.label}. Switch to ${next.label}`}
        className="flex w-full items-center justify-center rounded-xl p-3 transition-all duration-200 hover:bg-slate-100"
      >
        <span className="h-5 w-5 rounded-full ring-2 ring-white shadow" style={{ backgroundColor: current.swatch }} />
      </button>
    );
  }

  return (
    <div className="flex items-center justify-between gap-2 px-1 pt-1">
      <span className="text-xs font-medium text-slate-500">Colour</span>
      <div role="radiogroup" aria-label="Colour theme" className="flex gap-1.5">
        {THEMES.map(({ id, label, swatch }) => {
          const active = id === colourTheme;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={label}
              title={label}
              onClick={() => setColourTheme(id)}
              className={`grid h-6 w-6 place-items-center rounded-full transition-transform hover:scale-110 ${
                active ? 'ring-2 ring-offset-2 ring-slate-400 ring-offset-white' : ''
              }`}
              style={{ backgroundColor: swatch }}
            >
              {active && <FiCheck className="h-3.5 w-3.5 text-white" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default ColourThemePicker;
