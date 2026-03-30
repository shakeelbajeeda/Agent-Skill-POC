# Use a slim Python 3.11 base image
FROM python:3.11-slim-bookworm

# Avoid tzdata prompts
ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1

# Install system dependencies in a single layer to minimize size
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    wget \
    jq \
    nano \
    xvfb \
    x11vnc \
    novnc \
    websockify \
    xfce4 \
    xfce4-terminal \
    mousepad \
    thunar \
    dbus-x11 \
    libgtk-3-0 \
    ca-certificates \
    sudo \
    && curl -LsSf https://github.com/tsl0922/ttyd/releases/download/1.7.3/ttyd.x86_64 -o /usr/local/bin/ttyd \
    && chmod +x /usr/local/bin/ttyd \
    && curl -LsSf https://astral.sh/uv/install.sh | BINDIR=/usr/local/bin sh \
    && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# Setup virtual environment for Python tools
ENV VIRTUAL_ENV=/opt/venv
RUN python -m venv $VIRTUAL_ENV
ENV PATH="$VIRTUAL_ENV/bin:$PATH"

# Install global Node tools
RUN npm install -g npm@latest \
    && npm cache clean --force

# Create non-root user
RUN useradd -m -s /bin/bash sandbox-agent \
    && echo "sandbox-agent ALL=(ALL) NOPASSWD:ALL" >> /etc/sudoers \
    && chown -R sandbox-agent:sandbox-agent /opt/venv

# Application setup
WORKDIR /app
COPY package*.json ./
RUN npm install && npm cache clean --force

COPY sandbox.js agent-api.js dispatch.js start.sh ./
RUN chmod +x start.sh

# Workspace setup
RUN mkdir -p /workspace && chown -R sandbox-agent:sandbox-agent /workspace
WORKDIR /workspace

USER sandbox-agent

EXPOSE 8080 6080 7681

ENV SANDBOX_AUTH_TOKEN="local-dev-token"
ENV PORT=8080
ENV DISPLAY=:99


CMD ["/app/start.sh"]
