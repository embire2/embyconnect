#!/usr/bin/env bash
set -euo pipefail

LOG_TAG="[DB-BACKUP]"
DB_PATH="${DATABASE_PATH:-./data/embyconnect.db}"
BACKUP_DIR="backups"
TIMESTAMP="$(date +%F-%H%M%S)"
BACKUP_FILE="${BACKUP_DIR}/embyconnect-${TIMESTAMP}.db"
LOG_FILE="logs/db-backup.log"

mkdir -p "${BACKUP_DIR}" logs

if [[ ! -f "${DB_PATH}" ]]; then
  echo "${LOG_TAG} Source database not found at ${DB_PATH}" | tee -a "${LOG_FILE}"
  exit 1
fi

{ echo "${LOG_TAG} Starting backup from ${DB_PATH} -> ${BACKUP_FILE}"; } | tee -a "${LOG_FILE}"

sqlite3 "${DB_PATH}" ".backup '${BACKUP_FILE}'" || {
  echo "${LOG_TAG}-FAIL Backup command failed" | tee -a "${LOG_FILE}"
  exit 1
}

sqlite3 "${BACKUP_FILE}" "PRAGMA integrity_check" | tee -a "${LOG_FILE}" || {
  echo "${LOG_TAG}-FAIL Integrity check failed" | tee -a "${LOG_FILE}"
  exit 1
}

if command -v rclone >/dev/null 2>&1 && [[ -n "${RCLONE_REMOTE:-}" ]]; then
  DEST="${RCLONE_REMOTE}/embyconnect-backups/$(basename "${BACKUP_FILE}")"
  if rclone copy "${BACKUP_FILE}" "${DEST}"; then
    echo "${LOG_TAG} Uploaded ${BACKUP_FILE} to ${DEST}" | tee -a "${LOG_FILE}"
  else
    echo "${LOG_TAG}-FAIL rclone upload failed" | tee -a "${LOG_FILE}"
    exit 1
  fi
else
  echo "${LOG_TAG} rclone upload skipped (RCLONE_REMOTE not set)." | tee -a "${LOG_FILE}"
fi

find "${BACKUP_DIR}" -name 'embyconnect-*.db' -mtime +14 -print -delete | tee -a "${LOG_FILE}" || true

echo "${LOG_TAG} Backup completed: ${BACKUP_FILE}" | tee -a "${LOG_FILE}"
