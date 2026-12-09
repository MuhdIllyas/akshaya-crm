import React from "react";
import { useSearchParams } from "react-router-dom";
import { useIsPhone } from "@/utils/phoneDash";
import CalendarPage from "./CalendarPage";
import PhoneCalendar from "./PhoneCalendar";

/* /dashboard/<role>/calendar: the day-by-day phone list below 768 px, the full
   calendar otherwise. ?full=1 asks for the full calendar on a phone. */
const CalendarEntry = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && params.get("full") !== "1" ? <PhoneCalendar /> : <CalendarPage />;
};

export default CalendarEntry;
