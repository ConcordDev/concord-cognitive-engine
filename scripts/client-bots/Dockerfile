# client-bot-base: generic runtime image for one client agent.
# Build:  docker build -t client-bot-base:latest scripts/client-bots
# The provisioned compose mounts the client's app/ read-only over
# /app and data/ at /data, and runs as ${CLIENT_BOT_UID:-1000}
# (must equal the sidecar user's uid for socket access). The
# copies baked in here are the fallback when run without mounts.
# Stdlib only: no pip installs, nothing to fetch at build time
# beyond the base image.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CLIENT_BOT_DATA=/data \
    CLIENT_BOT_SOCK_DIR=/run/concord \
    CLIENT_BOT_PORT=8080 \
    CLIENT_BOT_BIND=0.0.0.0

RUN groupadd --gid 1000 agent \
    && useradd --uid 1000 --gid 1000 --no-create-home agent \
    && mkdir -p /app /data /run/concord \
    && chown 1000:1000 /data /run/concord

WORKDIR /app
COPY bot.py sidecar.py /app/
RUN chmod 0644 /app/bot.py /app/sidecar.py

USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    --start-period=20s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=3)"
CMD ["python", "-u", "bot.py"]
