import React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useIsPhone } from "@/utils/phoneDash";
import TrackServicePage from "./TrackServicePage";
import { PhoneTrackList, PhoneTrackDetail } from "./PhoneTrack";

/* /dashboard/staff/track_service(/:id): the phone screens below 768 px, the full
   page otherwise. ?full=1 asks for the full page on a phone. */
const TrackServiceEntry = () => {
  const isPhone = useIsPhone();
  const { id } = useParams();
  const [params] = useSearchParams();
  if (!isPhone || params.get("full") === "1") return <TrackServicePage />;
  return id ? <PhoneTrackDetail key={id} id={id} /> : <PhoneTrackList />;
};

export default TrackServiceEntry;
