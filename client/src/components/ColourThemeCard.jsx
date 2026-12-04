import React from 'react';
import { FiCheck, FiDroplet } from 'react-icons/fi';
import { useTheme } from '../context/ThemeContext';
import { THEMES } from '../theme/themes';

// My Profile → Colour theme: the staff member's colour theme (saved on their account).
export default function ColourThemeCard() {
  const { colourTheme, setColourTheme } = useTheme();

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-md">
      <div className="flex items-center justify-between border-b border-gray-100 px-6 py-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-800">
          <FiDroplet /> Colour theme
        </h2>
        <span className="text-xs text-gray-500">Saved to your account</span>
      </div>
      <div role="radiogroup" aria-label="Colour theme" className="grid grid-cols-2 gap-3 p-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-2">
        {THEMES.map(({ id, label, swatch }) => {
          const active = id === colourTheme;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setColourTheme(id)}
              className={`flex items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors ${
                active ? 'border-navy-500 bg-navy-50 ring-1 ring-navy-500' : 'border-gray-200 hover:bg-gray-50'
              }`}
            >
              <span
                // Passed as a variable: themes.css recolours inline navy backgrounds (chart
                // legend dots), which would otherwise turn Ocean's swatch into the active theme.
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--swatch)] shadow-sm"
                style={{ '--swatch': swatch }}
                aria-hidden="true"
              >
                {active && <FiCheck className="h-4 w-4 text-white" />}
              </span>
              <span className={`text-sm font-semibold ${active ? 'text-navy-700' : 'text-gray-700'}`}>{label}</span>
            </button>
          );
        })}
      </div>
      <p className="border-t border-gray-100 bg-gray-50 px-6 py-3 text-xs text-gray-500">
        Changes buttons, links and highlights. Light or dark mode is set from the sidebar, and status colours stay the same.
      </p>
    </div>
  );
}
