#!/usr/bin/env node
// Bring the KSEB, tax and welfare payments entered before Bills & Renewals into it, once.
// Run on the server, from /server, after the bills migrations:
//
//   node scripts/import-bills.js                 shows what would come in; saves nothing
//   node scripts/import-bills.js --save          saves it
//       [--centre 8]                             one centre only
//
// The rules are in utils/billImport.js. Only counts are printed, never names or numbers.

import "dotenv/config";
import { runWithTenant } from "../tenancy/context.js";
import { listActiveOrgs } from "../tenancy/registry.js";
import { importBills, planBillImport } from "../utils/billImport.js";

const args = process.argv.slice(2);
const save = args.includes("--save");
const at = args.indexOf("--centre");
const centreId = at < 0 ? null : Number(args[at + 1]);
const known = args.every((a, i) => ["--save", "--centre"].includes(a) || (at >= 0 && i === at + 1));
if (!known || (at >= 0 && !(Number.isInteger(centreId) && centreId > 0))) {
  console.error("Usage: node scripts/import-bills.js [--save] [--centre <id>]");
  process.exit(1);
}

try {
  for (const org of await listActiveOrgs()) {
    const { rows, bills } = await runWithTenant(org, () => (save ? importBills({ centreId }) : planBillImport(undefined, { centreId })));
    console.log(`\n${org.name || org.slug || "This organization"}: ${bills.length} bill(s) ${save ? "added" : "would come in"}`);
    console.table(rows.map((r) => ({
      Centre: r.centre, Service: r.service, "Old entries": r.entries, [save ? "Added" : "Come in"]: r.add,
      "to do now": r.now, "KSEB number needed": r.missing,
      "Left out: date passed": r.past, "marked completed": r.dismissed, "already there": r.already, "no phone or date": r.unusable,
    })));
  }
  console.log(save ? "Saved. Running it again adds nothing twice.\n" : "Nothing was saved. Add --save to bring these bills in.\n");
  process.exit(0);
} catch (err) {
  console.error(`\nFailed, nothing was saved for this organization: ${err.message}\n`);
  process.exit(1);
}
