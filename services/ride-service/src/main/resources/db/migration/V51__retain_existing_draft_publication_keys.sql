-- Saved-draft publications before V50 retained the revision but not the original
-- request body. The first compatible replay binds the full request fingerprint.
INSERT INTO rides_schema.ride_publication_receipts(intent_hash, payload_hash, ride_id)
SELECT sha256(convert_to(owner_id::text || '/' || request_id::text, 'UTF8')),
       sha256(convert_to('legacy-draft:' || draft_revision::text, 'UTF8')),
       ride_id
FROM rides_schema.ride_draft_publications
ON CONFLICT (intent_hash) DO NOTHING;
