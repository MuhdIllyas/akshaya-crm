/* The payslip PDF, shared by the computer page (pages/staff/StaffAttendance.jsx) and
   the phone screen (pages/staff/StaffMobileAttendance.jsx). */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { saveBlob } from "./saveFile";

const utcFromYmd = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d || 1));
};
const monthShort = (m) =>
  m ? utcFromYmd(`${m}-01`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }) : "";
const formatDate = (d) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
export const targetHours = (s) => Number(s.working_days) * Number(s.snapshot_daily_hours) || 0;

const loadLogo = (doc, url) =>
  new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(resolve, 4000);
    img.crossOrigin = "Anonymous";
    img.onload = () => {
      try { doc.addImage(img, "PNG", 14, 12, 22, 22); } catch (e) { console.warn("Could not add logo to PDF", e); }
      clearTimeout(timer);
      resolve();
    };
    img.onerror = () => { clearTimeout(timer); resolve(); };
    img.src = url;
  });

export const buildPayslip = async (salary) => {
  const doc = new jsPDF("p", "mm", "a4");
  const centreName = salary.centre_name || "AKSHAYA CRM";
  const centreAddress = salary.centre_address || "Official Payslip Statement";

  if (salary.centre_logo) {
    const logoUrl = salary.centre_logo.startsWith("http") ? salary.centre_logo : `${import.meta.env.VITE_API_URL}${salary.centre_logo}`;
    await loadLogo(doc, logoUrl);
  }

  doc.setFontSize(22);
  doc.setTextColor(30, 58, 95);
  doc.setFont(undefined, "bold");
  doc.text(centreName.toUpperCase(), 105, 22, { align: "center" });

  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  doc.setFont(undefined, "normal");
  const splitAddress = doc.splitTextToSize(centreAddress, 140);
  doc.text(splitAddress, 105, 29, { align: "center" });

  const headerBottomY = 32 + splitAddress.length * 4;
  doc.setDrawColor(30, 58, 95);
  doc.setLineWidth(0.5);
  doc.line(14, headerBottomY, 196, headerBottomY);

  const infoStartY = headerBottomY + 8;
  doc.setFontSize(10);
  doc.setTextColor(40, 40, 40);
  doc.text(`Employee Name: ${salary.staff_name || "N/A"}`, 14, infoStartY);
  doc.text(`Employee ID: ${salary.employee_id || "N/A"}`, 14, infoStartY + 7);
  doc.text(`Department: ${salary.department || "N/A"}`, 14, infoStartY + 14);
  doc.text(`Salary Month: ${monthShort(salary.month)}`, 196, infoStartY, { align: "right" });
  doc.text(`Target Hours: ${targetHours(salary).toFixed(1)}h`, 196, infoStartY + 7, { align: "right" });
  doc.text(`Worked Hours: ${Number(salary.total_worked_hours).toFixed(1)}h`, 196, infoStartY + 14, { align: "right" });

  const rs = (v) => `Rs ${Number(v || 0).toLocaleString("en-IN")}`;
  autoTable(doc, {
    startY: infoStartY + 22,
    head: [["Earnings & Deductions", "Amount"]],
    body: [
      ["Basic Pay (Hours Worked)", rs(salary.basic)],
      ["Offday Pay (Prorated)", rs(salary.offday_pay)],
      ["Travel Allowance (TA)", rs(salary.ta)],
      ["Food Allowance (FA)", rs(salary.fa)],
      ["Service Charge Bonus", `+ ${rs(salary.bonus)}`],
      ["Deductions / Advances", `- ${rs(salary.deductions)}`],
    ],
    theme: "striped",
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [249, 250, 251] },
    styles: { fontSize: 10, cellPadding: 6 },
    columnStyles: { 0: { fontStyle: "normal" }, 1: { halign: "right", fontStyle: "bold" } },
    willDrawCell: (data) => {
      if (data.section !== "body") return;
      if (data.row.index === 4 && data.column.index === 1) data.cell.styles.textColor = [5, 150, 105];
      if (data.row.index === 5) data.cell.styles.textColor = [220, 38, 38];
    },
  });

  const finalY = doc.lastAutoTable.finalY + 10;
  doc.setFillColor(243, 244, 246);
  doc.rect(14, finalY, 182, 12, "F");
  doc.setFontSize(12);
  doc.setTextColor(40, 40, 40);
  doc.setFont(undefined, "bold");
  doc.text("Net Salary Payable", 18, finalY + 8);
  doc.setFontSize(14);
  doc.setTextColor(5, 150, 105);
  doc.text(rs(salary.net_salary), 192, finalY + 8, { align: "right" });

  doc.setFontSize(9);
  doc.setTextColor(150, 150, 150);
  doc.setFont(undefined, "normal");
  doc.text("This is a system generated document and does not require a physical signature.", 105, finalY + 30, { align: "center" });
  doc.text(`${centreName} • Generated on ${formatDate(new Date())}`, 105, finalY + 36, { align: "center" });

  // Not doc.save(): inside the Android app the file has to be handed to the app.
  return saveBlob(doc.output("blob"), `Payslip_${(salary.staff_name || "Staff").replace(/\s+/g, "_")}_${salary.month}.pdf`);
};
