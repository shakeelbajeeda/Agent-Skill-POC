#!/bin/bash
# Removed set -e to prevent network failures from crashing the entire Sandbox container

# Start API first so Fly health checks on 8080 pass as early as possible.
echo "[Sandbox] Starting Express API listener on 0.0.0.0:8080 (primary process)..."
node /app/sandbox.js &
SANDBOX_PID=$!

# Wait for API port to be open before continuing startup
for i in $(seq 1 30); do
    if ss -tln 2>/dev/null | grep -q ":8080 " || nc -z 127.0.0.1 8080 2>/dev/null; then
        echo "[Sandbox] API is listening on 8080."
        break
    fi
    [ "$i" -eq 30 ] && echo "[Sandbox] WARNING: API port 8080 not ready yet."
    sleep 0.5
done

# Define virtual display
export DISPLAY=:99

# Start a virtual framebuffer (Xvfb) in the background
echo "[Sandbox] Starting Xvfb on display :99..."
Xvfb :99 -screen 0 1280x800x24 -ac +extension GLX +render -noreset &

# Give Xvfb a moment to start
sleep 1

# Start XFCE4 Desktop Session
echo "[Sandbox] Starting XFCE4 desktop session..."
xfce4-session &

# Start VNC server bound to all interfaces (required for Fly.io proxy routing)
echo "[Sandbox] Starting x11vnc on 0.0.0.0:5900..."
x11vnc -display :99 -nopw -forever -shared -bg -xkb -listen 0.0.0.0

# Proxy VNC (5900) to WebSockets — explicitly bind to 0.0.0.0 for Fly.io
echo "[Sandbox] Starting websockify (noVNC proxy) on 0.0.0.0:6080..."
websockify --web /usr/share/novnc 0.0.0.0:6080 localhost:5900 &

# Start ttyd bound to 0.0.0.0 and force shell cwd to /workspace so users
# immediately see provisioned files after reconnect/start.
echo "[Sandbox] Starting ttyd on 0.0.0.0:7681..."
ttyd -i 0.0.0.0 -p 7681 /bin/bash -lc "cd /workspace && [ -f /workspace/.agent_runtime_env.sh ] && source /workspace/.agent_runtime_env.sh; exec /bin/bash" &

# Give background services a tiny head start
sleep 1

# Keep entrypoint tied to API process lifecycle.
wait "$SANDBOX_PID"
