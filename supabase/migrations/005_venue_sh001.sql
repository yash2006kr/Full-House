-- Update persisted event branding venue and primary station label to SH001
UPDATE event_settings
SET
  branding_json = jsonb_set(
    jsonb_set(
      COALESCE(branding_json, '{}'::jsonb),
      '{venue}',
      '"SH001"'::jsonb,
      true
    ),
    '{workingVenueNote}',
    '"Technical tasks take place in SH001 as confirmed by the host."'::jsonb,
    true
  ),
  updated_at = NOW();

UPDATE stations
SET
  name = 'SH001',
  location_label = 'SH001'
WHERE code = 'SH001';
