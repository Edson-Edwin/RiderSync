-- Initialize logical databases for True Database-per-Service Isolation
CREATE DATABASE auth_db;
CREATE DATABASE ride_db;
CREATE DATABASE tracking_db;

\c tracking_db
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

\c auth_db
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

\c ride_db
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE DATABASE event_db;

\c event_db
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
