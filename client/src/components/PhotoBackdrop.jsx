import React from 'react';
import { useTheme } from '../context/ThemeContext';

// The staff member's background photo behind every dashboard page (styles in theme/photo.css).
export default function PhotoBackdrop() {
  const { photo, photoActive } = useTheme();
  if (!photoActive) return null;
  return (
    <div className="photo-backdrop" aria-hidden="true">
      <img src={`${import.meta.env.VITE_API_URL}${photo.url}`} alt="" draggable={false} />
    </div>
  );
}
