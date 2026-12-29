#!/bin/bash
# Installs Docker, NVIDIA's container toolkit and the firewall. Safe to run again.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
toolkit=1.20.3-1
keys=/etc/apt/keyrings
apt_get() { apt-get -o DPkg::Lock::Timeout=300 -o Acquire::Retries=3 "$@"; }

printf 'nameserver 1.1.1.1\nnameserver 9.9.9.9\n' > /etc/resolv.conf.new
mv -f /etc/resolv.conf.new /etc/resolv.conf
echo /usr/lib/wsl/lib > /etc/ld.so.conf.d/ellen-wsl.conf

echo '== Docker'
apt_get update -q
apt_get install -yq ca-certificates curl gpg nftables python3
install -d -m 755 "$keys"
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o "$keys/docker.asc"
echo "deb [arch=amd64 signed-by=$keys/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release; echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | gpg --dearmor --yes -o "$keys/nvidia.gpg"
curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list |
    sed "s#deb https://#deb [signed-by=$keys/nvidia.gpg] https://#g" > /etc/apt/sources.list.d/nvidia-container-toolkit.list

# The firewall and Docker's settings go in before Docker is installed, so it never runs without them.
systemctl daemon-reload
systemctl enable ellen-firewall.service
systemctl restart ellen-firewall.service
apt_get update -q
apt_get install -yq docker-ce docker-ce-cli containerd.io

echo '== NVIDIA container toolkit'
apt_get install -yq --allow-downgrades "nvidia-container-toolkit=$toolkit" "nvidia-container-toolkit-base=$toolkit" \
    "libnvidia-container-tools=$toolkit" "libnvidia-container1=$toolkit"
nvidia-ctk runtime configure --runtime=docker
systemctl enable docker.service
systemctl restart docker.service

echo '== Network for the sub-agents'
docker network inspect agents >/dev/null 2>&1 ||
    docker network create --driver bridge --subnet 10.88.0.0/24 \
        -o com.docker.network.bridge.name=br-agents -o com.docker.network.bridge.enable_icc=false agents
docker pull -q python:3.13-slim

echo '== The agent'
bash /etc/ellen/agent/build.sh
docker image prune --force >/dev/null
echo PROVISIONED
