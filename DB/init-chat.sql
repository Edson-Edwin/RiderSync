-- Local Compose only. Can be run on existing clusters without resetting a password.
\set ON_ERROR_STOP on
\getenv chat_password CHAT_DB_PASSWORD
SELECT length(:'chat_password') > 0 AS provision_chat \gset
\if :provision_chat
SELECT format('CREATE ROLE ridersync_chat LOGIN PASSWORD %L', :'chat_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ridersync_chat') \gexec
SELECT 'CREATE DATABASE chat_db OWNER ridersync_chat'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'chat_db') \gexec
\else
\echo 'Set CHAT_DB_PASSWORD and run init-chat.sql before starting live or full.'
\endif
