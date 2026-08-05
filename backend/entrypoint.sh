#!/bin/sh
set -e

echo "Running database schema migrations via Alembic..."
alembic upgrade head

echo "Database migrations completed. Starting API server..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
