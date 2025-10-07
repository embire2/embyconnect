export interface DbQueryLog {
  source: string;
  text: string;
  params?: unknown[];
  durationMs: number;
  rowCount: number;
  command?: string;
  errorCode?: string;
  errorDetail?: string;
  errorHint?: string;
}
