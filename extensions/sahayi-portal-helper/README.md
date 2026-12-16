# Sahayi Portal Helper (Chrome extension)

eDistrict turns away servers, and UIDAI, UTIITSL, Civil Supplies, PEARL and FSSAI ask for a CAPTCHA, so Sahayi can't check them by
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

### UTIITSL (PAN cards)

UTIITSL asks for the coupon number, the date of birth and a CAPTCHA on every check. The extension
never fills in or solves the CAPTCHA.

1. In Sahayi, staff click **Open on UTIITSL**. The extension fills in the coupon number and the
   date of birth saved on the application. Neither is put in the link; the extension keeps them
   only in the browser's memory.
2. Staff type the CAPTCHA and click **Search**.
3. The extension reads the coupon number and the status sentence on the result page (not the
   name, the PAN or the email address) and sends them to Sahayi:
   - Card printed, dispatched or delivered → the service's completed status (customer gets the message)
   - Objection / rejected → the resubmit status, plus a task for staff
   - Under process → moves a pending application to in progress
   - Anything it doesn't recognise → shown on the application, status not changed

PAN applications with a 15-digit number are Protean's: the button opens Protean's page, and
staff change the status by hand.

### Civil Supplies (ration cards)

The Application Status page asks for the application number and a CAPTCHA on every check. The
extension never reads, fills in or solves the CAPTCHA.

1. In Sahayi, staff click **Open on Civil Supplies**. The extension chooses "E Service" and fills
   in the application number (kept in the browser's memory, not in the link).
2. Staff type the CAPTCHA and click **Submit**.
3. The extension reads the application number, the status and the approved date on the result page
   (not the ration card number) and sends them to Sahayi:
   - Approved → the service's completed status (the customer gets the message if it was approved
     in the last 3 days)
   - Returned or Rejected → the resubmit status, plus a task for staff
   - Received → moves a pending application to in progress
   - Anything it doesn't recognise → shown on the application, status not changed

Card conversions have another result page that isn't read yet: staff change those by hand.

### PEARL (encumbrance certificates and certified copies)

One status page covers both. It asks for the transaction ID and a CAPTCHA on every check. The
extension never reads, fills in or solves the CAPTCHA.

1. In Sahayi, staff click **Open on PEARL**. The status page only opens from PEARL's home page, so
   the extension opens that and clicks "Application Status / Download", then fills in the
   transaction ID (kept in the browser's memory, not in the link).
2. Staff type the CAPTCHA and click **Check Status**.
3. The extension reads the status shown (not names or documents) and sends it to Sahayi:
   - Certificate Issued, with a download link → the service's completed status (the customer gets the message)
   - Additional Details Required → the resubmit status, plus a task to contact the Sub Registrar Office
   - Accepted in Office, Certificate Generated → moves a pending application to in progress
   - Anything else → shown on the application, status not changed

Staff can check another number on the same page: it is reported too if it was opened from Sahayi
in the last 2 hours. A PEARL tab that is now on another page, such as a new application being
filled in, is left alone and a new tab is opened.

### FSSAI (food licences and registrations)

FoSCoS' Track Application page asks for the 17-digit Application Reference No. and a CAPTCHA on
every check. The extension never reads, fills in or solves the CAPTCHA.

1. In Sahayi, staff click **Open on FSSAI**. The extension fills in the reference number (kept in
   the browser's memory, not in the link).
2. Staff type the CAPTCHA and click **Submit**.
3. The extension reads the reference number, the status and the Last Updated Date (not the
   company's name or address) and sends them to Sahayi:
   - Registration Certificate / License Issued → the service's completed status (the customer gets
     the message if FSSAI updated it in the last 3 days)
   - Reverted → the resubmit status, plus a task to reply within 30 days
   - Rejected, Incomplete → status not changed, a task for staff
   - Inspection pending → in progress, plus a task to tell the customer
   - Stage 1, Stage 2, under scrutiny, resubmitted, approval pending → moves a pending application to in progress
   - Anything else → shown on the application, status not changed

The site changes page without loading a new one. An FSSAI tab that is now on another of its pages,
such as a new application being filled in, is left alone and a new tab is opened.

### One tab per portal

The extension keeps one tab each for eDistrict, UIDAI, UTIITSL, Civil Supplies, PEARL and FSSAI: the next application opens in the tab
that portal already has. If it was closed or is now on another site, a new one is opened.
Ctrl + click still gives a separate tab.
If the browser is so slow that Sahayi opens the portal itself, the extension keeps that new tab and closes the earlier
one. It can see the addresses of these portals' tabs only, to know a tab again after the browser has put it to sleep.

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
- UTIITSL: only the Track PAN card pages
- Civil Supplies: only the Application Status pages
- PEARL: only the home page and the status page
- FSSAI: only the Track Application page (`/view-application`)
- It only sends to Sahayi's own servers (`*.akshayasahayi.com`, localhost:5000).
