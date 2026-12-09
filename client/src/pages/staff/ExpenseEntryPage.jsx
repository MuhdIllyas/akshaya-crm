import React from "react";
import { useSearchParams } from "react-router-dom";
import { useIsPhone } from "@/utils/phoneDash";
import ExpenseEntry from "./ExpenseEntry";
import StaffMobileExpense from "./StaffMobileExpense";

/* /dashboard/staff/expense_entry: the phone screen below 768 px, the full page
   otherwise. ?full=1 asks for the full page on a phone. */
const ExpenseEntryPage = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  return isPhone && params.get("full") !== "1" ? <StaffMobileExpense /> : <ExpenseEntry />;
};

export default ExpenseEntryPage;
