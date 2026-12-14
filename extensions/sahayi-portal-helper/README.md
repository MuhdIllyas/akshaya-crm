# Sahayi Portal Helper (Chrome extension)

eDistrict turns away servers, so Sahayi can't check it by itself. This extension reads an
application's status on eDistrict **when a staff member opens it from Sahayi**, and updates
Sahayi with it. It never opens eDistrict on its own.

## How it works

1. In Sahayi, staff click **Open on eDistrict** on an application. Sahayi tells the extension
   which application it is (with a short-lived token for that one application).
2. eDistrict's result page opens. The extension reads the application number and the
   "Application Status" (not the applicant's name) and sends them to Sahayi.
3. Sahayi updates the application, as the K-SMART agent does:
   - Approved → the service's approved status (customer gets the message and review request)
   - Returned / sent back for correction → the resubmit status, plus a task for staff
   - Processing → moves a pending application to in progress
   - Rejected, or resubmitted with a new application number → no status change, a task for staff
4. A note in the corner of the eDistrict page says what Sahayi did.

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
- It only sends to Sahayi's own servers (`*.akshayasahayi.com`, localhost:5000).
