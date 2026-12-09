import React from "react";
import { useIsPhone } from "@/utils/phoneDash";
import NotificationsPage from "./NotificationsPage";
import PhoneNotifications from "./PhoneNotifications";

/* Notifications: the phone screen below 768 px, the full page otherwise.
   There is no "full page" switch on a phone: the full page carries the centre's
   OTP list, which stays off personal phones. */
const NotificationsEntry = () => (useIsPhone() ? <PhoneNotifications /> : <NotificationsPage />);

export default NotificationsEntry;
