FROM python:3.11-alpine3.23
WORKDIR /app
COPY requirements.txt .
RUN apk upgrade --no-cache \
    && python -m pip install --no-cache-dir --only-binary=:all: -r requirements.txt \
    && python -m pip uninstall -y setuptools wheel pip
COPY main.py .
USER nobody
EXPOSE 8086
ENTRYPOINT ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8086", "--workers", "1", "--no-access-log"]
