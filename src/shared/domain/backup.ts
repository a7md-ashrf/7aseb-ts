/**
 * Shared backup DTO (port of `BackupInfo` from
 * 7aseb-rs/src/services/backup.rs).
 */
export interface BackupInfo {
  path: string;
  file_name: string;
  size_bytes: number;
  modified_ms: number;
}

/** Human-readable backup size (port of `services::backup::format_size`). */
export function formatBackupSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${Math.trunc((bytes + 512 * 1024) / (1024 * 1024))} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.trunc((bytes + 512) / 1024)} KB`;
  }
  return `${bytes} B`;
}
