# Chrome Web Store: what to fill in

Upload: `sahayi-portal-helper-1.6.3.zip` (this folder).
Privacy policy: https://akshayasahayi.com/extension-privacy.html (live once it is on the website)

---

## Store listing tab

**Name** (comes from the zip): Sahayi Portal Helper

**Short description** (comes from the zip, max 132 characters):
Opened from Sahayi on eDistrict, UIDAI, UTIITSL, Civil Supplies, PEARL or FSSAI, reads the application's status and updates Sahayi.

**Detailed description** (paste):

```
For staff of Akshaya centres that use Sahayi (akshayasahayi.com).

When you open a customer's application from Sahayi on a government status page, the Portal Helper fills in the application number for you. After you type the CAPTCHA yourself, it reads the status shown and updates the application in Sahayi, so nobody has to copy it by hand.

Works with:
• eDistrict (Kerala): Track Application
• UIDAI: Check Enrolment / Update Status
• UTIITSL: Track PAN card
• Civil Supplies (Kerala): Application status
• PEARL (Kerala Registration): Encumbrance and certified copy status
• FSSAI FoSCoS: Track application

What it does not do:
• It never opens a portal by itself: only when you click "Open on …" in Sahayi.
• It never types or solves a CAPTCHA.
• It does not read names, Aadhaar numbers, photos or documents from the portals.
• It sends the status only to Sahayi's own server, for the application you opened.

You need a Sahayi staff login to use it. This extension is not made by, or connected with, any government department or portal.
```

**Category:** Productivity → Workflow & Planning (or "Tools" if that list is shown)
**Language:** English

**Graphics** (in `store/images`):
- Store icon 128×128: `icon-128.png`
- Screenshots 1280×800: `screenshot-1.png`, `screenshot-2.png`
- Small promo tile 440×280: `promo-small.png`

**Website:** https://akshayasahayi.com
**Support:** leave empty, or a support email you want staff to use

---

## Privacy practices tab

**Single purpose** (paste):
```
Updates the status of a Sahayi application from the government portal page a staff member opened it on from Sahayi (eDistrict, UIDAI, UTIITSL, Civil Supplies, PEARL, FSSAI): fills in the application number and reads the status shown.
```

**Permission justifications** (paste each):

- storage:
```
Keeps the application a staff member just opened from Sahayi (number, portal, a short-lived code) in session storage until its portal page loads, and which tab is used for each portal. Cleared when the browser closes.
```
- Host permissions:
```
akshayasahayi.com: the Sahayi website, to receive the application a staff member opens and to send the status back to Sahayi's server. The six portal sites (edistrict.kerala.gov.in, myaadhaar.uidai.gov.in, trackpan.utiitsl.com, etso.civilsupplieskerala.gov.in, pearl.registration.kerala.gov.in, foscos.fssai.gov.in): only their status pages, to fill in the application number and read the status shown. localhost is used for development only.
```

**Are you using remote code?** No, I am not using remote code.

**Data usage**, tick only:
- ☑ Personally identifiable information (an application number; for PAN, the date of birth the UTIITSL page asks for)
- ☑ Website content (the status text on the portal page)
- Leave everything else unticked.

Tick all three statements:
- ☑ I do not sell or transfer user data to third parties, outside of the approved use cases
- ☑ I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- ☑ I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://akshayasahayi.com/extension-privacy.html

---

## Distribution tab

- **Payments:** Free of charge
- **Visibility:** **Unlisted** (only people with the link can find and install it)
- **Regions:** All regions (or India only)

Then **Submit for review**. If it asks whether to publish automatically after approval, choose yes.

---

## After it is approved (each centre PC)

1. Open `chrome://extensions` and **Remove** the old "Sahayi Portal Helper" that was loaded unpacked. Two copies would both open portal tabs.
2. Open the store link and click **Add to Chrome**.
3. Reload Sahayi.

## Later updates

Raise `"version"` in `manifest.json` (e.g. 1.6.4), make a new zip, then in the dashboard: **Package → Upload new package → Submit for review**. Installed copies update by themselves within a day or so.
