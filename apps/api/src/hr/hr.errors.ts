import { ConflictException } from '@nestjs/common';
import type { HrError } from '@nova/shared';

/** The words for API callers. The web shows its own, by code, in the reader's language. */
const MESSAGES: Record<HrError, string> = {
  NO_FILE: 'Only employees can be placed in the org chart or get a login. HR adds their file first',
  HAS_LEFT: 'This employee has left the company. HR brings them back first',
  HAS_LOGIN: 'This employee already has a login',
  LOGIN_ON: 'Turn off their login first, so their clients are handed over',
  ID_TAKEN: 'Another employee file already has this ID number',
  ID_WRONG: 'This is not a valid national ID or passport number',
  DATES: 'These dates don’t fit together',
  TRIAL: 'A trial period can’t be longer than 3 months',
  SALARY_WAITING: 'A salary is already waiting for the CEO. Cancel it first',
  SALARY_MOVED: 'This salary was already decided',
  SALARY_DATE: 'A salary can’t start before the employee did',
  OWN_FILE: 'Someone else has to do this on your own file',
  IS_CEO: 'The CEO has no employee file',
  NOT_READY: 'HR has not set the working hours and the office yet',
  FAR: 'You are not inside the office',
  VAGUE: 'Your location is not exact enough. Turn on precise location and try again',
  ALREADY_IN: 'You already checked in today',
  NOT_IN: 'You have not checked in today',
  NOT_WORKING: 'This person was not working here on that day',
  FIX_DAY: 'This day can’t be corrected',
  FIX_TIMES: 'These times don’t fit together',
  FIX_WAITING: 'A correction for this day is already waiting for HR',
  FIX_MOVED: 'This request was already decided',
  HOLIDAY_TAKEN: 'This day is already a holiday',
  HOURS: 'Work has to end after it starts',
  NEEDS_PLACE: 'Attendance needs at least one office',
};

export function hrRefuse(code: HrError, more: object = {}): never {
  throw new ConflictException({ code, message: MESSAGES[code], ...more });
}
