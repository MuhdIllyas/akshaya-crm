# Sahayi Portal Helper (Chrome extension)

eDistrict turns away servers and UIDAI asks for a CAPTCHA, so Sahayi can't check them by
itself. This extension reads an application's status there **when a staff member opens it from
Sahayi**, and updates Sahayi with it. It never opens a portal on its own.

## How it works

1. In Sahayi, staff click **Open on eDistrict** on an application. Sahayi tells the extension
   which application it is (with a short-lived token for that one application).
2. eDistrict's result page opens, always in the same tab (see "One tab per portal"). The extension reads the application number and the
   "Application Status" (not the applicant's name) and sends them to Sahayi.
3. Sahayi updates the application, as the K-SMART agent does:
   - Approved → the service's approved status (customer gets the message and review request)
   - Returned / sent back for correction → the resubmit status, plus a task for staff
   - Processing → moves a pending application to in progress
   - Rejected, or resubmitted with a new application number → no status change, a task for staff
4. A note in the corner of the eDistrict page says what Sahayi did.

### UIDAI (Aadhaar enrolment and updates)

UIDAI asks for a CAPTCHA on every check, so a person always types it. The extension never
fills in or solves the CAPTCHA.

1. In Sahayi, staff click **Open on UIDAI**. UIDAI's "Check Enrolment / Update Status" page
   opens and the extension fills the number into the right box. The link carries a one-time code
   after "#" (never the number), and the extension fills in only the application that code was
   made for; a UIDAI page opened any other way is left alone: SID ("S" + 27 digits), SRN
   ("S" + 13 digits), URN (8 digits) or the 14 / 28-digit enrolment number.
2. Staff type the CAPTCHA and click **Check status**.
3. The extension takes UIDAI's reply (its message code, its message and the date the request
   finished; no name or Aadhaar number) and sends it to Sahayi:
   - Aadhaar updated / generated → the service's completed status (customer gets the message)
   - Rejected → the resubmit status, plus a task for staff
   - Under process → moves a pending application to in progress
4. A note in the corner of the UIDAI page says what Sahayi did.

### One tab per portal

The extension keeps one eDistrict tab and one UIDAI tab: the next application opens in the tab
that portal already has. If it was closed or is now on another site, a new one is opened.
Ctrl + click still gives a separate tab.

## Install (each centre PC, once)

1. Copy this `sahayi-portal-helper` folder to the PC.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the folder.
4. Reload any open Sahayi tabs.

The Sahayi card then says "Sahayi updates the status from it" instead of asking staff to
change it by hand.

## Where it runs

- Sahayi pages: akshayasahayi.com (and its subdomains), the staging site, localhost:5173
- eDistrict: only the Track Application page (`openSearch.do`)
- UIDAI: only the Check Enrolment / Update Status page (myaadhaar and myaadhaarbeta)
- It only sends to Sahayi's own servers (`*.akshayasahayi.com`, localhost:5000).
