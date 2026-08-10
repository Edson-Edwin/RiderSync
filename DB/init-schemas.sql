-- Initialize database schemas for RiderSync Polyglot Microservices
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Schema isolation per microservice domain
CREATE SCHEMA IF NOT EXISTS auth_schema;
CREATE SCHEMA IF NOT EXISTS rides_schema;
CREATE SCHEMA IF NOT EXISTS chat_schema;
