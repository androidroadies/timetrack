ALTER TABLE public.screenshots
  ADD COLUMN IF NOT EXISTS is_flagged boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS flagged_by text;

CREATE INDEX IF NOT EXISTS idx_screenshots_org_flagged
  ON public.screenshots (organization_id, is_flagged)
  WHERE is_flagged = true;
