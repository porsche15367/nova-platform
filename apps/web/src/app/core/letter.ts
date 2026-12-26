import { fmtDay, fmtEgp, type LetterDetail } from '@nova/shared';
import { today } from './hr';

export type LetterGap = 'nameAr' | 'idNumber' | 'jobTitle' | 'startDate' | 'salary' | 'leftOn';

/** What the file has to say before the letter can be signed. */
export function letterGaps(l: LetterDetail): LetterGap[] {
  const need: LetterGap[] = ['idNumber', 'jobTitle', 'startDate'];
  if (l.language === 'ar') need.unshift('nameAr');
  if (l.kind === 'SALARY') need.push('salary');
  if (l.kind === 'EXPERIENCE') need.push('leftOn');
  return need.filter((k) => !l[k]);
}

/** The letter itself, in its own language whatever language HR reads Nova in. */
export function letterText(l: LetterDetail, day = today()): { date: string; to: string; title: string; body: string[]; sign: string } {
  const on = (d: string | null) => (d ? fmtDay(d, l.language) : '…');
  const job = l.jobTitle ?? '…';
  const id = l.idNumber ?? '…';
  const pay = l.salary === null ? '…' : fmtEgp(l.salary);
  if (l.language === 'ar') {
    const who = `السيد/ة ${l.nameAr ?? l.name}، رقم قومي ${id}`;
    const work = l.leftOn ? `عمل/ت لدينا بوظيفة ${job} من ${on(l.startDate)} حتى ${on(l.leftOn)}` : `يعمل/تعمل لدينا بوظيفة ${job} منذ ${on(l.startDate)} وحتى تاريخه`;
    const body = [`تشهد شركة ${l.company} بأن ${who}، ${work}.`];
    if (l.kind === 'SALARY') body.push(`إجمالي الراتب الشهري ${pay} جنيه مصري شاملًا البدلات، قبل خصم التأمينات والضرائب.`);
    body.push('صدرت هذه الشهادة بناءً على الطلب، دون أدنى مسؤولية على الشركة تجاه الغير.');
    return { date: `التاريخ: ${on(day)}`, to: l.addressedTo ? `السادة/ ${l.addressedTo}` : 'إلى من يهمه الأمر', title: { EMPLOYMENT: 'شهادة بالعمل', SALARY: 'شهادة بمفردات المرتب', EXPERIENCE: 'شهادة خبرة' }[l.kind], body, sign: 'إدارة الموارد البشرية' };
  }
  const work = l.leftOn ? `worked with us as ${job} from ${on(l.startDate)} to ${on(l.leftOn)}` : `has worked with us as ${job} since ${on(l.startDate)} and still does`;
  const body = [`${l.company} certifies that ${l.name}, ID number ${id}, ${work}.`];
  if (l.kind === 'SALARY') body.push(`The monthly salary is EGP ${pay} including allowances, before social insurance and tax.`);
  body.push('This letter was issued on request, with no liability on the company towards others.');
  return { date: `Date: ${on(day)}`, to: l.addressedTo ? `To: ${l.addressedTo}` : 'To whom it may concern', title: { EMPLOYMENT: 'Employment letter', SALARY: 'Salary letter', EXPERIENCE: 'Service certificate' }[l.kind], body, sign: 'Human Resources' };
}
