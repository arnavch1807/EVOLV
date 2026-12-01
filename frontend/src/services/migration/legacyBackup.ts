import { LEGACY_STORAGE_KEYS } from './legacyParser'

export const LEGACY_BACKUP_STORAGE_KEY = 'evolv_legacy_backup_v1'

export interface LegacyBackupBundle {
  formatVersion: 'legacy-v1'
  backupCreatedAt: string
  rawKeys: Record<string, string | null>
}

export function createLegacyBackup(
  storage: Storage | null = typeof window !== 'undefined' ? window.localStorage : null,
  options: { triggerDownload?: boolean } = { triggerDownload: true }
): LegacyBackupBundle {
  if (!storage) {
    throw new Error('Browser storage is unavailable; cannot create backup.')
  }

  const rawKeys: Record<string, string | null> = {}
  for (const key of Object.values(LEGACY_STORAGE_KEYS)) {
    rawKeys[key] = storage.getItem(key)
  }

  const bundle: LegacyBackupBundle = {
    formatVersion: 'legacy-v1',
    backupCreatedAt: new Date().toISOString(),
    rawKeys,
  }

  // Never overwrite an existing backup snapshot.
  const existingBackup = storage.getItem(LEGACY_BACKUP_STORAGE_KEY)
  if (!existingBackup) {
    storage.setItem(LEGACY_BACKUP_STORAGE_KEY, JSON.stringify(bundle))
  }

  if (options.triggerDownload && typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `evolv-legacy-backup-${bundle.backupCreatedAt.slice(0, 10)}.json`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  return bundle
}
