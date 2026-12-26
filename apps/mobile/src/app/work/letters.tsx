import { fmtDay, LETTER_KINDS, type HrTone, type LetterKind, type LetterStatus } from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Entries, Entry, HrPage, LinkAction } from '@/features/hr/entry';
import { useHrSave } from '@/features/hr/use-hr';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Locale } from '@/lib/prefs';
import { space } from '@/lib/theme';
import { Notice, SectionTitle } from '@/ui/bits';
import { Button } from '@/ui/button';
import { PickList, Segmented } from '@/ui/choice';
import { Field } from '@/ui/field';
import { FormSheet } from '@/ui/form-sheet';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';

const TONE: Record<LetterStatus, HrTone> = {
  ASKED: 'wait',
  READY: 'good',
  REFUSED: 'bad',
  CANCELLED: 'plain',
};

/** Letters asked from HR, and the company equipment this person holds. */
export default function Letters() {
  const i = useI18n();
  const q = useQuery({ queryKey: ['hr', 'moves'], queryFn: () => api.hr.myMoves() });
  const form = useSheet();
  const save = useHrSave();
  const act = useHrSave();
  const [kind, setKind] = useState<LetterKind>('EMPLOYMENT');
  const [language, setLanguage] = useState<Locale>(i.locale);
  const [to, setTo] = useState('');
  const day = (d: string) => fmtDay(d, i.locale);

  async function send() {
    const ok = await save.run(
      () => api.hr.askLetter({ kind, language, addressedTo: to.trim() || null }),
      'hr.moves.letterAsked',
    );
    if (!ok) return;
    setTo('');
    form.close();
  }

  return (
    <>
      <HrPage q={q}>
        {(m) => (
          <>
            {act.error ? (
              <View style={s.pad}>
                <Notice tone="error" text={act.error} />
              </View>
            ) : null}
            <SectionTitle>{i.t('hr.moves.letters')}</SectionTitle>
            <Entries empty={i.t('hr.moves.noOwnLetters')}>
              {m.letters.map((l) => (
                <Entry
                  key={l.id}
                  title={i.t(`hr.moves.letter.${l.kind}`)}
                  badge={{ text: i.t(`hr.moves.letterStatus.${l.status}`), tone: TONE[l.status] }}
                  lines={[
                    [l.addressedTo && isolate(l.addressedTo), i.dt(l.askedAt)].filter(Boolean).join(' · '),
                    l.status === 'ASKED' && i.t('hr.moves.due', { day: day(l.dueOn) }),
                    l.note && isolate(l.note),
                  ]}
                >
                  {l.status === 'ASKED' ? (
                    <LinkAction
                      label={i.t('hr.moves.cancel')}
                      disabled={act.busy}
                      onPress={() => void act.run(() => api.hr.cancelLetter(l.id), 'hr.moves.cancelled')}
                    />
                  ) : null}
                </Entry>
              ))}
            </Entries>
            <Button kind="secondary" label={i.t('hr.moves.ask')} onPress={form.open} style={s.ask} />
            <SectionTitle>{i.t('hr.moves.mineHeld')}</SectionTitle>
            <Entries empty={i.t('hr.moves.noHeld')}>
              {m.property.map((h) => (
                <Entry
                  key={h.id}
                  title={isolate(h.name)}
                  badge={
                    h.confirmedAt && !h.returnedOn ? { text: i.t('hr.moves.confirmed'), tone: 'good' } : null
                  }
                  lines={[
                    h.details && isolate(h.details),
                    h.returnedOn
                      ? i.t('hr.moves.backOn', { day: day(h.returnedOn) })
                      : i.t('hr.moves.gave', { day: day(h.givenOn) }),
                    h.returnNote && isolate(h.returnNote),
                  ]}
                >
                  {!h.returnedOn && !h.confirmedAt ? (
                    <Button
                      label={i.t('hr.moves.confirm')}
                      disabled={act.busy}
                      onPress={() => void act.run(() => api.hr.confirmProperty(h.id), 'hr.moves.confirmed')}
                    />
                  ) : null}
                </Entry>
              ))}
            </Entries>
          </>
        )}
      </HrPage>
      <FormSheet
        ref={form.ref}
        title={i.t('hr.moves.ask')}
        action={i.t('hr.moves.send')}
        busy={save.busy}
        error={save.error}
        onClose={form.close}
        onSave={() => void send()}
      >
        <PickList
          titled
          label={i.t('hr.moves.letterKind')}
          value={kind}
          onChange={setKind}
          options={LETTER_KINDS.map((k) => ({ key: k, label: i.t(`hr.moves.letter.${k}`) }))}
        />
        <View style={{ gap: space.sm }}>
          <Text variant="label">{i.t('hr.moves.language')}</Text>
          <Segmented
            label={i.t('hr.moves.language')}
            value={language}
            onChange={setLanguage}
            options={[
              { key: 'ar', label: 'العربية' },
              { key: 'en', label: 'English' },
            ]}
          />
        </View>
        <Field
          inSheet
          label={i.t('hr.moves.to')}
          placeholder={i.t('hr.moves.toPlace')}
          value={to}
          onChangeText={setTo}
          maxLength={300}
        />
      </FormSheet>
    </>
  );
}

const s = StyleSheet.create({
  ask: { marginHorizontal: space.lg, marginTop: space.md },
  pad: { paddingHorizontal: space.lg, paddingTop: space.md },
});
