-- Form templates for the PDF form filler (client/src/components/files/PdfFormFiller.jsx).
--
-- A template lists the spots to fill on one uploaded version of a File Repository PDF,
-- so staff can type values in a side panel instead of placing text on the page by hand.
-- It belongs to a file VERSION: a new upload of the form starts without one (the old
-- positions would not line up).
--
-- fields is a JSON array of
--   { id, label, kind: 'text'|'tick', page, x, y, w, h, size, uses, source: 'auto'|'learned'|'manual' }
-- with positions in PDF points at scale 1, measured from the page's top-left corner.
-- 'auto' fields come from reading the form's text, 'learned' ones from where staff typed
-- while filling it, 'manual' ones were drawn or edited on the template.

CREATE TABLE IF NOT EXISTS form_templates (
  file_version_id INTEGER   PRIMARY KEY REFERENCES file_versions(id) ON DELETE CASCADE,
  fields          JSONB     NOT NULL DEFAULT '[]'::jsonb,
  updated_by      INTEGER,
  updated_at      TIMESTAMP NOT NULL DEFAULT NOW()
);
