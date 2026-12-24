#!/usr/bin/env bash
export COMMUNITY_SCRIPTS_URL="${COMMUNITY_SCRIPTS_URL:-https://raw.githubusercontent.com/priyaranjankumar/DownloadGateway/master/proxmox}"
export REPO_SLUG="${REPO_SLUG:-priyaranjankumar/DownloadGateway}"
_cs_boot="${COMMUNITY_SCRIPTS_CORE_DIR:-$(dirname "${BASH_SOURCE[0]:-}")/../../core}/core/build.func"
# shellcheck disable=SC1090
source "$_cs_boot" 2>/dev/null || source <(curl -fsSL "${COMMUNITY_SCRIPTS_CORE_URL:-https://raw.githubusercontent.com/community-scripts/core/main}/core/build.func")
# Copyright (c) 2021-2026 community-scripts ORG
# Author: priyaranjankumar
# License: MIT | https://github.com/community-scripts/core/raw/main/LICENSE
# Source: https://github.com/priyaranjankumar/DownloadGateway

APP="DownloadGateway"
var_tags="${var_tags:-downloads;vpn;aria2}"
var_cpu="${var_cpu:-2}"
var_ram="${var_ram:-2048}"
var_disk="${var_disk:-8}"
var_os="${var_os:-ubuntu}"
var_version="${var_version:-24.04}"
var_unprivileged="${var_unprivileged:-1}"
var_nesting="${var_nesting:-1}"
var_tun="${var_tun:-yes}"
var_arm64="${var_arm64:-yes}"

header_info "$APP"
variables
color
catch_errors

function update_script() {
  header_info
  check_container_storage
  check_container_resources
  if [[ ! -d /opt/download-gateway-src/.git ]]; then
    msg_error "No ${APP} Installation Found!"
    exit 1
  fi

  if [[ ! -f /opt/download-gateway-src/deploy/scripts/update.sh ]]; then
    msg_info "Bootstrapping local update script from origin/master"
    if ! git config --global --get-all safe.directory 2>/dev/null | grep -Fxq "/opt/download-gateway-src"; then
      git config --global --add safe.directory /opt/download-gateway-src
    fi
    git -C /opt/download-gateway-src pull --ff-only origin master
  fi

  exec bash /opt/download-gateway-src/deploy/scripts/update.sh
}

start
build_container
description

msg_ok "Completed successfully!\n"
echo -e "${CREATING}${GN}${APP} setup has been successfully initialized!${CL}"
if [[ -n "${IP:-}" ]]; then
  echo -e "${INFO}${YW} Access Download Gateway at:${CL} ${GN}http://${IP}:8000${CL}"
  echo -e "${INFO}${YW} Update anytime inside the container with:${CL} ${GN}update${CL}"
fi
