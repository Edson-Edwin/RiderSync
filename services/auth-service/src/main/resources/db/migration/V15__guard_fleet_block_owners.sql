-- Rental migrations can run before the shared account-write guard is installed.
SELECT auth_schema.install_account_guard(to_regclass('rental_schema.fleet_blocks'), ARRAY['owner_user_id']);
SELECT auth_schema.install_account_guard(to_regclass('rental_schema.fleet_block_history'), ARRAY['owner_user_id']);
