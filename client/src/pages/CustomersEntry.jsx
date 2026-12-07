import React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useIsPhone } from "@/utils/phoneDash";
import CustomerProfileSystem from "./CustomerProfileSystem";
import { PhoneCustomerList, PhoneCustomer } from "./PhoneCustomers";

/* The customers page (and one customer): the phone screens below 768 px, the full
   page otherwise. ?full=1 asks for the full page on a phone. */
const CustomersEntry = () => {
  const isPhone = useIsPhone();
  const { customerId } = useParams();
  const [params] = useSearchParams();
  if (!isPhone || params.get("full") === "1") return <CustomerProfileSystem />;
  return customerId ? <PhoneCustomer key={customerId} id={customerId} /> : <PhoneCustomerList />;
};

export default CustomersEntry;
