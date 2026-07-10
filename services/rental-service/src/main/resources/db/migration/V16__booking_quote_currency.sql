-- Earlier reservations recorded numeric amounts without a currency. Keep those
-- values unknown. New bookings capture the INR currency reviewed at creation.
ALTER TABLE rental_schema.bookings ADD COLUMN currency varchar(3)
    CHECK (currency IS NULL OR currency='INR');
