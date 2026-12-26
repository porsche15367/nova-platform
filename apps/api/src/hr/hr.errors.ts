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
};

export function hrRefuse(code: HrError): never {
  throw new ConflictException({ code, message: MESSAGES[code] });
}
