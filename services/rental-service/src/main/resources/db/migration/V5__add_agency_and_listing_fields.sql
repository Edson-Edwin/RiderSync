ALTER TABLE rental_schema.agencies
ADD COLUMN license_number VARCHAR(255),
ADD COLUMN license_validity DATE,
ADD COLUMN licensing_authority VARCHAR(255),
ADD COLUMN address TEXT;

ALTER TABLE rental_schema.rental_listings
ADD COLUMN has_rc BOOLEAN DEFAULT FALSE,
ADD COLUMN has_permit BOOLEAN DEFAULT FALSE,
ADD COLUMN has_insurance BOOLEAN DEFAULT FALSE,
ADD COLUMN has_puc BOOLEAN DEFAULT FALSE;
