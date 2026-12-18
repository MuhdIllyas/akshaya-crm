import { useEffect, useState } from "react";
import { billsAccess } from "@/services/billsApi";

/** Does this person do the Bills & Renewals work? (Customer Relations staff, supervisors, admins) */
export default function useBillsAccess() {
  const role = localStorage.getItem("role");
  const [allowed, setAllowed] = useState(role === "admin" || role === "supervisor");
  useEffect(() => {
    if (role !== "staff") return undefined;
    let live = true;
    billsAccess().then((ok) => live && setAllowed(ok));
    return () => { live = false; };
  }, [role]);
  return allowed;
}
