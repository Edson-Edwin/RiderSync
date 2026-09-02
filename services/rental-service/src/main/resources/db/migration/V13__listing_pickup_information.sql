ALTER TABLE rental_schema.rental_listings
    ADD COLUMN pickup_address varchar(1000),
    ADD COLUMN pickup_contact varchar(1000),
    ADD COLUMN pickup_instructions varchar(2000),
    ADD COLUMN rental_terms varchar(4000);
