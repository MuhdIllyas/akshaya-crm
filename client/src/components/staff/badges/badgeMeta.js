// Icon and colour of each badge (names and rules come from the server).
import {
  FiDollarSign, FiTrendingUp, FiCreditCard, FiTarget, FiUsers, FiHeart, FiSmartphone, FiUserPlus,
  FiStar, FiCheckCircle, FiRefreshCw, FiBookOpen, FiClock, FiSunrise, FiCalendar, FiZap,
  FiCheckSquare, FiInbox, FiTruck, FiArrowUpCircle, FiAward, FiActivity, FiGrid, FiLifeBuoy, FiFeather,
} from "react-icons/fi";

// Colour per area (background, icon) — see the "Badge collection" design.
export const BADGE_CATEGORIES = {
  earnings: { label: "Earnings", bg: "#FEF3C7", fg: "#92400E" },
  customers: { label: "Customers", bg: "#CCFBF1", fg: "#115E59" },
  quality: { label: "Quality", bg: "#EDE9FE", fg: "#5B21B6" },
  time: { label: "Time & attendance", bg: "#DBEAFE", fg: "#1E40AF" },
  speed: { label: "Speed & tasks", bg: "#DCFCE7", fg: "#166534" },
  growth: { label: "Growth & teamwork", bg: "#FFE4E6", fg: "#9F1239" },
};

export const BADGE_ICONS = {
  golden_ledger: [FiDollarSign, "earnings"],
  rainmaker: [FiTrendingUp, "earnings"],
  sure_collector: [FiCreditCard, "earnings"],
  target_smasher: [FiTarget, "earnings"],
  crowd_magnet: [FiUsers, "customers"],
  regulars_choice: [FiHeart, "customers"],
  swift_pickup: [FiSmartphone, "customers"],
  lead_catcher: [FiUserPlus, "customers"],
  five_star_hero: [FiStar, "quality"],
  spotless: [FiCheckCircle, "quality"],
  renewal_guardian: [FiRefreshCw, "quality"],
  knowledge_sharer: [FiBookOpen, "quality"],
  iron_shift: [FiClock, "time"],
  early_bird: [FiSunrise, "time"],
  full_house: [FiCalendar, "time"],
  lightning_hands: [FiZap, "speed"],
  task_slayer: [FiCheckSquare, "speed"],
  clean_desk: [FiInbox, "speed"],
  last_mile: [FiTruck, "speed"],
  rocket: [FiArrowUpCircle, "growth"],
  personal_best: [FiAward, "growth"],
  hot_streak: [FiActivity, "growth"],
  all_rounder: [FiGrid, "growth"],
  helping_hand: [FiLifeBuoy, "growth"],
  fresh_spark: [FiFeather, "growth"],
};

export const badgeCategory = (key) => BADGE_CATEGORIES[BADGE_ICONS[key]?.[1]] || BADGE_CATEGORIES.growth;

