import React from "react";
import StaffPhones from "/src/components/StaffPhones";

/* Attendance phones of the centre, for supervisors and admins:
   /dashboard/supervisor/staff-phones and /dashboard/admin/staff-phones */
const StaffPhonesPage = () => (
  <div className="-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl">
    <h1 className="hidden text-2xl font-semibold text-slate-900 md:block">Attendance phones</h1>
    <p className="mb-4 text-sm text-slate-700 md:mt-1">
      Each person marks attendance from one phone. Approve a change when someone gets a new phone.
    </p>
    <StaffPhones />
  </div>
);

export default StaffPhonesPage;
