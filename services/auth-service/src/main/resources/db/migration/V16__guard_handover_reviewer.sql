-- Fence assignments even when the rental schema migrated before the auth service.
SELECT auth_schema.install_account_guard(to_regclass('rental_schema.handover_disputes'), ARRAY['assigned_reviewer']);
