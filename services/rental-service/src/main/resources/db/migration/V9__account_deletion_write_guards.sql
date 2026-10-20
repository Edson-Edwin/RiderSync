ALTER TABLE rental_schema.agencies ADD COLUMN deleted_at timestamptz;
DO $$ BEGIN
 IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
  PERFORM auth_schema.install_account_guard('rental_schema.agencies',ARRAY['owner_user_id']);
  PERFORM auth_schema.install_account_guard('rental_schema.rental_listings',ARRAY['owner_user_id']);
  PERFORM auth_schema.install_account_guard('rental_schema.rental_owners',ARRAY['user_id']);
  PERFORM auth_schema.install_account_guard('rental_schema.bookings',ARRAY['renter_user_id']);
 END IF;
END $$;
