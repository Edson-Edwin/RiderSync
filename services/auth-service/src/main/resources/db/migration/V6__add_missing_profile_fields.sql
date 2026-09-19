-- Add missing profile fields to users
ALTER TABLE auth_schema.users
ADD COLUMN nationality VARCHAR(255),
ADD COLUMN blood_group VARCHAR(50),
ADD COLUMN gender VARCHAR(50),
ADD COLUMN date_of_birth DATE,
ADD COLUMN address TEXT;

-- Add missing owner name field to motorcycles
ALTER TABLE auth_schema.motorcycles
ADD COLUMN owner_name VARCHAR(255);
