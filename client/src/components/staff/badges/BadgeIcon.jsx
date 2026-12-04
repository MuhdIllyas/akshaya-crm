import React from "react";
import { FiAward } from "react-icons/fi";
import { BADGE_ICONS, badgeCategory } from "./badgeMeta";

const SIZES = {
  xs: { box: 18, icon: 10 },
  sm: { box: 28, icon: 14 },
  md: { box: 40, icon: 18 },
  lg: { box: 52, icon: 24 },
};

// Weekly crown: silver ring. Monthly crown: gold double ring. Milestone: no ring.
const ring = (kind, periodType, size, gap) => {
  if (kind !== "crown") return undefined;
  // Beside names the ring goes inside the circle: lists and cards often clip
  // what sticks out (overflow hidden), which left a cut-off "(" on screen.
  if (size === "xs") return `inset 0 0 0 1.5px ${periodType === "month" ? "#D97706" : "#94A3B8"}`;
  const thin = size === "xs" || size === "sm";
  const g = `0 0 0 ${thin ? 1.5 : 2}px ${gap}`;
  if (periodType === "month") {
    return thin ? `${g}, 0 0 0 ${thin ? 3 : 4}px #D97706` : `${g}, 0 0 0 4px #D97706, 0 0 0 6px #FDE68A`;
  }
  return `${g}, 0 0 0 ${thin ? 3 : 4}px #94A3B8`;
};

/**
 * A round badge. `name` becomes the tooltip / accessible label (pass decorative
 * when the name is written next to it).
 */
const BadgeIcon = ({ badgeKey, kind = "milestone", periodType = "week", size = "sm", name, decorative = false, ringGap = "#FFFFFF", className = "" }) => {
  const [Icon] = BADGE_ICONS[badgeKey] || [FiAward];
  const cat = badgeCategory(badgeKey);
  const s = SIZES[size] || SIZES.sm;
  const label = name ? `${name}${kind === "crown" ? (periodType === "month" ? " — monthly crown" : " — weekly crown") : ""}` : undefined;
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full ${className}`}
      style={{ width: s.box, height: s.box, background: cat.bg, color: cat.fg, boxShadow: ring(kind, periodType, size, ringGap) }}
      title={decorative ? undefined : label}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? "true" : undefined}
    >
      <Icon style={{ width: s.icon, height: s.icon }} strokeWidth={2.2} aria-hidden="true" />
    </span>
  );
};

export default BadgeIcon;
