import { ar, en, type Dict } from './dict';
import type { NotificationItem } from './api-types';
import { fmtEgp } from './finance';
import { savedText } from './saved-text';
import { fmtDateTime, fmtDay, fmtMonth, type Locale } from './format';

/** What alertText needs from a translator: the I18n of the web and mobile apps fits. */
export interface Words {
  locale: Locale;
  t: (path: string, vars?: Record<string, string | number>) => string;
  raw: <T>(path: string) => T | undefined;
}

function lookup(dict: Dict, path: string): unknown {
  let cur: unknown = dict;
  for (const k of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[k];
  return cur;
}

/** A plain translator for one language, for the server (push texts). */
export function wordsFor(locale: Locale): Words {
  const dict = locale === 'ar' ? ar : en;
  return {
    locale,
    t: (path, vars) => {
      const s = lookup(dict, path);
      let out = typeof s === 'string' ? s : path;
      if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
      return out;
    },
    raw: <T>(path: string) => lookup(dict, path) as T | undefined,
  };
}

/** An alert's title and body in the reader's language, the same words as the web's notificationText. */
export function alertText(
  i: Words,
  n: Pick<NotificationItem, 'type' | 'data' | 'title' | 'body'>,
  meId?: string | null,
): { title: string; body: string } {
  const d = (n.data ?? {}) as Record<string, string | number | null | undefined>;
  const mine = !!meId && d.holderUserId === meId && n.type === 'CLOCK_EXPIRED';
  const pair = i.raw<string[]>(mine ? 'alerts.text.CLOCK_EXPIRED_MINE' : `alerts.text.${n.type}`);
  // Titles such as "You have not checked in yet" name nobody: the day or the amount shows that the alert has its facts.
  const plain = !!pair && !/\{(?!day\})/.test(pair[0]!);
  // Older alerts, and an approval handed over for good, read as they were written.
  const about = n.type === 'APPROVAL_HANDED' ? d.until : n.type.endsWith('_MANY') || n.type === 'LEADS_LEFT' ? d.n : (d.client ?? d.payee ?? d.month ?? d.developer ?? d.shareRole ?? d.name ?? d.job ?? d.leaveKind ?? d.letter ?? d.item ?? (plain ? (d.day ?? d.amount) : null));
  if (!pair || !about) return { title: n.title, body: n.body };
  const vars: Record<string, string | number> = {
    client: String(d.client),
    request: d.propertyType ? i.t(`types.${d.propertyType}`) : i.t('common.request'),
    n: Number(d.n ?? d.minutes ?? 15),
    month: d.month ? fmtMonth(String(d.month), i.locale) : '',
    day: d.day ? fmtDay(String(d.day), i.locale) : '',
    holder: String(d.holder ?? ''),
    team: d.team ? `, ${d.team}` : '',
    sm: d.salesManager ? i.t('alerts.under', { name: String(d.salesManager) }) : '',
    to: String(d.toName ?? ''),
    kind: d.kind ? i.t(`actions.${d.kind}`) : '',
    by: String(d.by ?? ''),
    code: String(d.code ?? ''),
    developer: String(d.developer ?? ''),
    who: d.shareRole ? i.t(`roles.${d.shareRole}`) : String(d.name ?? ''),
    percent: String(d.percent ?? ''),
    payee: savedText(i, String(d.payee ?? '')),
    name: String(d.name ?? ''),
    paper: d.paper ? i.t(`hr.paper.${d.paper}`) : '',
    leave: d.leaveKind ? i.t(`hr.time.kind.${d.leaveKind}`).toLowerCase() : '',
    what: d.request ? i.t(`alerts.request.${d.request}`) : '',
    letter: d.letter ? i.t(`hr.moves.letter.${d.letter}`) : '',
    role: d.role ? i.t(`roles.${d.role}`) : '',
    unit: String(d.unit ?? ''),
    item: String(d.item ?? ''),
    job: String(d.job ?? ''),
    room: String(d.room ?? ''),
    verdict: d.verdict ? i.t(`hr.hiring.verdict.${d.verdict}`) : '',
    memo: savedText(i, String(d.memo ?? '')),
    number: String(d.number ?? ''),
    amount: fmtEgp(Number(d.amount ?? 0)),
    from: d.from ? fmtDay(String(d.from), i.locale) : '',
    until: d.until ? fmtDay(String(d.until), i.locale) : '',
    at: d.meetingAt ? fmtDateTime(String(d.meetingAt), i.locale) : '',
    place: d.meetingPlace ? ` · ${i.t(`meetings.places.${d.meetingPlace}`)}` : '',
    reason: String(d.reason ?? '').replace(/[.。!?؟]+$/u, ''),
  };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
  // An alert saved without the person's name reads "Unit A-12 released", never "released by" with nothing after it.
  const title =
    !vars.by && pair[0]!.includes('{by}') ? (i.raw<string>(`alerts.textNoBy.${n.type}`) ?? pair[0]!) : pair[0]!;
  return { title: fill(title), body: fill(pair[1]!) };
}
