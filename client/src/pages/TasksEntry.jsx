import React from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useIsPhone } from "@/utils/phoneDash";
import PhoneTasks from "./PhoneTasks";

/* /dashboard/<role>/tasks: the phone tasks screen below 768 px. On a computer tasks
   live in Messenger → Tasks, so the address sends you there (old links still work). */
const TasksEntry = () => {
  const isPhone = useIsPhone();
  const [params] = useSearchParams();
  const role = (localStorage.getItem("role") || "staff").toLowerCase();
  if (isPhone && params.get("full") !== "1") return <PhoneTasks />;
  return (
    <Navigate to={`/dashboard/${role === "supervisor" ? "staff" : role}/messenger`} replace
      state={{ openTasksView: true, tasksScope: "mine", fullTasks: true }} />
  );
};

export default TasksEntry;
