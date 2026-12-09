import React from "react";
import { useSearchParams } from "react-router-dom";
import { useIsPhone } from "@/utils/phoneDash";
import NotesPage from "./NotesPage";
import PhoneNotes from "./PhoneNotes";

/* Notes: the phone screen below 768 px, the full board otherwise.
   ?full=1 asks for the full board on a phone. */
const NotesEntry = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && params.get("full") !== "1" ? <PhoneNotes /> : <NotesPage />;
};

export default NotesEntry;
