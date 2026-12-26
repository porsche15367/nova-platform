import type { AttendanceState } from '@nova/shared';

export { attendanceNotes as notesOf, attendanceTimes as timesOf } from '@nova/shared';

export const STATE_CHIP: Record<AttendanceState, string> = {
  PRESENT: 'bg-positive-soft! text-positive!',
  LATE: 'bg-clock-soft! text-clock-ink!',
  EXCUSED: 'bg-action-soft! text-action!',
  LEAVE: 'bg-action-soft! text-action!',
  ABSENT: 'bg-urgent-soft! text-urgent!',
  NOT_YET: '',
  OFF: '',
  NO_LOGIN: '',
  FREE: '',
};
