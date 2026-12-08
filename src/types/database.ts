export interface RecentDatabaseEntry {
  path: string;
  fileName: string;
  directory: string;
}

export interface DatabaseStatus {
  activePath: string;
  fileName: string;
  directory: string;
  defaultPath: string;
  isDefault: boolean;
  recentDatabases: RecentDatabaseEntry[];
  startupWarning: string | null;
}
