#!/bin/bash
# Start the Fact-Checker API service
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Load API key from openclaw config
XAI_API_KEY=$(cat ~/.openclaw/openclaw.json | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['skills']['entries']['grok']['apiKey'])" 2>/dev/null)
if [ -z "$XAI_API_KEY" ]; then
  echo "[fact-checker] ERROR: Could not load XAI_API_KEY from openclaw config"
  exit 1
fi

export XAI_API_KEY
export PORT=${PORT:-4201}

# Kill any existing instance
if lsof -ti:$PORT >/dev/null 2>&1; then
  echo "[fact-checker] Stopping existing instance on port $PORT"
  kill $(lsof -ti:$PORT) 2>/dev/null || true
  sleep 1
fi

echo "[fact-checker] Starting on port $PORT..."
exec node server.js
