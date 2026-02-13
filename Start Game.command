#!/bin/bash
cd "$(dirname "$0")"

lsof -ti:8000 2>/dev/null | xargs kill -9 2>/dev/null
sleep 0.5

python3 serve.py &
SERVER_PID=$!
sleep 1

open http://localhost:8000

echo ""
echo "==============================="
echo "  Ward 13 is running!"
echo "  http://localhost:8000"
echo "  Press Ctrl+C to stop"
echo "==============================="
echo ""

trap "kill $SERVER_PID 2>/dev/null; exit" INT
wait $SERVER_PID
