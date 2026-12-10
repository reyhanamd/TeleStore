export type NavSectionId =
  | 'overview'
  | 'projects'
  | 'collections'
  | 'records'
  | 'files'
  | 'operations'
  | 'telegram'
  | 'sync'
  | 'backups'
  | 'docs'
  | 'settings';

export interface NavItem {
  id: NavSectionId;
  label: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'projects', label: 'Projects' },
  { id: 'collections', label: 'Collections' },
  { id: 'records', label: 'Records' },
  { id: 'files', label: 'Files' },
  { id: 'operations', label: 'Operations' },
  { id: 'telegram', label: 'Telegram Connection' },
  { id: 'sync', label: 'Synchronization' },
  { id: 'backups', label: 'Backups' },
  { id: 'docs', label: 'API Documentation' },
  { id: 'settings', label: 'Settings' },
];
