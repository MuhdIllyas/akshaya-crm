import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useIsPhone } from "@/utils/phoneDash";
import PendingPayments from "./PendingPayments";
import PendingPaymentsList from "@/components/phone/PendingPaymentsList";

/* /dashboard/staff/pending_payments: the phone screen below 768 px (your own entries;
   ?scope=centre shows a supervisor the whole centre), the full page otherwise.
   ?full=1 asks for the full page on a phone. */
const PendingPaymentsPage = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  if (!isPhone || params.get("full") === "1") return <PendingPayments />;
  const centre = params.get("scope") === "centre" && localStorage.getItem("role") === "supervisor";
  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5">
      <PendingPaymentsList scope={centre ? "centre" : undefined} summaryText={centre ? "Still to collect in the centre" : "Still to collect on your entries"} />
      <Link to="/dashboard/staff/pending_payments?full=1" className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full page (reminders, documents, cleared history)
      </Link>
    </div>
  );
};

export default PendingPaymentsPage;
