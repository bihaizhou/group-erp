import type { AttendanceStatus } from './model.js';

export function markRemainingPresent<
  T extends { status: AttendanceStatus; absenceReason: string },
>(rows: T[]): T[] {
  return rows.map((row) =>
    row.status === 'unrecorded'
      ? { ...row, status: 'present', absenceReason: '' }
      : row,
  );
}

export function isShiftQuantity(value: string) {
  return (
    !value.trim() || /^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/.test(value.trim())
  );
}
export function autoRuntime(minutes: number) {
  return Math.max(0, 720 - minutes);
}
export function manualRuntime(
  report: { runtimeMinutes: number; downtimeMinutes: number } | null,
) {
  return (
    !!report && report.runtimeMinutes !== autoRuntime(report.downtimeMinutes)
  );
}
export function validShiftTime(
  shift: 'night' | 'day',
  start: string,
  end: string,
) {
  const offset = (s: string) => {
    const [h, m] = s.split(':').map(Number);
    return (h * 60 + m + (shift === 'day' ? 960 : 240)) % 1440;
  };
  const from = offset(start),
    to = offset(end);
  return from >= 0 && from < 720 && (!end || (to > from && to <= 720));
}
