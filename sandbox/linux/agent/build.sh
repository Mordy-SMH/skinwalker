#!/bin/bash
# Makes the two images an agent consists of. The head is Claude Code with your Claude sign-in and no way to run
# commands of its own. The hands run whatever the head asks for, and never see the sign-in.
# "docker build" can't be used: it needs Docker's standard network, which the sandbox doesn't have.
set -euo pipefail
claude=2.1.358
node=node:22-bookworm-slim
cd "$(dirname "$0")"
tidy() { docker rm --force make-hands make-head >/dev/null 2>&1; docker volume rm --force node-files >/dev/null; }
trap tidy EXIT
tidy

# A new volume starts as a copy of what the image has there, which is how Node gets from one image to the other.
docker run --rm --volume node-files:/usr/local "$node" true
docker run --name make-hands --network agents --volume node-files:/node:ro buildpack-deps:noble bash -ec '
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q
    apt-get install -yq --no-install-recommends python3-dev python3-pip python3-venv jq less ripgrep unzip zip
    rm -rf /var/lib/apt/lists/*
    cp -a /node/. /usr/local/
    mkdir -p /opt/agent /work'
docker cp hands.py make-hands:/opt/agent/
docker commit --change 'WORKDIR /work' --change 'CMD ["python3", "/opt/agent/hands.py"]' \
    --change 'ENV PIP_BREAK_SYSTEM_PACKAGES=1 PIP_ROOT_USER_ACTION=ignore' make-hands ellen-hands >/dev/null

docker run --name make-head --network agents "$node" sh -ec "
    npm install --global --no-fund --no-audit @anthropic-ai/claude-code@$claude
    mkdir -p /opt/agent /empty"
for file in bridge.mjs prompt.md mcp.json; do docker cp "$file" make-head:/opt/agent/; done
docker commit --change 'WORKDIR /empty' --change 'CMD ["claude", "--version"]' \
    --change 'ENV CLAUDE_CONFIG_DIR=/login DISABLE_AUTOUPDATER=1 MCP_TOOL_TIMEOUT=40000000' make-head ellen-head >/dev/null
echo AGENT-BUILT
