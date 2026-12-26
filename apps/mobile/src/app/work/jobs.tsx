import {
  phoneKey,
  VERDICTS,
  type CandidateStage,
  type HrTone,
  type OwnInterview,
  type Verdict,
} from '@nova/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { FileSourceSheet, type PickedFile } from '@/features/files/file-source';
import { Entries, Entry, HrPage } from '@/features/hr/entry';
import { sendable } from '@/features/hr/leave-sheet';
import { openFile, useHrSave } from '@/features/hr/use-hr';
import { isolate } from '@/features/leads/lead-text';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { SectionTitle, useNow } from '@/ui/bits';
import { Button } from '@/ui/button';
import { PickList } from '@/ui/choice';
import { Field } from '@/ui/field';
import { FormSheet } from '@/ui/form-sheet';
import { useSheet } from '@/ui/sheet';

const STAGE: Partial<Record<CandidateStage, HrTone>> = { HIRED: 'good', OFFER: 'wait', INTERVIEW: 'wait' };
const VERDICT: Record<Verdict, HrTone> = { YES: 'good', MAYBE: 'wait', NO: 'bad' };
/** The fewest digits a phone number has. */
const PHONE_MIN = 8;

/** Interviews this person holds, open jobs to send a friend for, and how those friends are doing. */
export default function Jobs() {
  const i = useI18n();
  const now = useNow();
  const q = useQuery({ queryKey: ['hr', 'hiring'], queryFn: () => api.hr.myHiring() });
  const friend = useSheet();
  const answer = useSheet();
  const source = useSheet();
  const save = useHrSave();
  const [job, setJob] = useState<{ id: string; title: string } | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [cv, setCv] = useState<PickedFile | null>(null);
  const [held, setHeld] = useState<OwnInterview | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [why, setWhy] = useState('');

  async function sendFriend() {
    if (!job) return;
    const ok = await save.run(
      async () =>
        api.hr.sendFriend(
          { openingId: job.id, name: name.trim(), phone: phone.trim(), note: note.trim() },
          cv ? await sendable(cv) : null,
        ),
      'hr.hiring.friendDone',
    );
    if (!ok) return;
    setName('');
    setPhone('');
    setNote('');
    setCv(null);
    friend.close();
  }
  async function sendAnswer() {
    if (!held || !verdict) return;
    const ok = await save.run(
      () => api.hr.answerInterview(held.id, { verdict, feedback: why.trim() }),
      'hr.hiring.answerDone',
    );
    if (ok) answer.close();
  }

  return (
    <>
      <HrPage q={q}>
        {(h) => (
          <>
            {h.interviews.length ? (
              <>
                <SectionTitle>{i.t('hr.hiring.mine')}</SectionTitle>
                <Entries empty="">
                  {h.interviews.map((x) => (
                    <Entry
                      key={x.id}
                      title={isolate(x.name)}
                      badge={
                        x.verdict
                          ? { text: i.t(`hr.hiring.verdict.${x.verdict}`), tone: VERDICT[x.verdict] }
                          : null
                      }
                      lines={[
                        isolate(x.title),
                        i.t('hr.hiring.nextAt', { at: i.dt(x.at), place: isolate(x.place) }),
                      ]}
                    >
                      {!x.verdict && Date.parse(x.at) < now ? (
                        <Button
                          label={i.t('hr.hiring.answer')}
                          onPress={() => {
                            setHeld(x);
                            setVerdict(null);
                            setWhy('');
                            save.setError(null);
                            answer.open();
                          }}
                        />
                      ) : null}
                      {x.hasCv ? (
                        <Button
                          kind="secondary"
                          label={i.t('hr.hiring.openCv')}
                          onPress={() => void openFile(i, () => api.hr.myInterviewCvUrl(x.id))}
                        />
                      ) : null}
                    </Entry>
                  ))}
                </Entries>
              </>
            ) : null}
            <SectionTitle>{i.t('hr.hiring.jobs')}</SectionTitle>
            <Entries empty={i.t('hr.hiring.noJobs')}>
              {h.jobs.map((j) => (
                <Entry key={j.id} title={isolate(j.title)} lines={[j.unit && isolate(j.unit)]}>
                  <Button
                    kind="secondary"
                    label={i.t('hr.hiring.friend')}
                    onPress={() => {
                      setJob(j);
                      save.setError(null);
                      friend.open();
                    }}
                  />
                </Entry>
              ))}
            </Entries>
            {h.friends.length ? (
              <>
                <SectionTitle>{i.t('hr.hiring.friends')}</SectionTitle>
                <Entries empty="">
                  {h.friends.map((f) => (
                    <Entry
                      key={f.id}
                      title={isolate(f.name)}
                      badge={{ text: i.t(`hr.hiring.stage.${f.stage}`), tone: STAGE[f.stage] ?? 'plain' }}
                      lines={[isolate(f.title)]}
                    />
                  ))}
                </Entries>
              </>
            ) : null}
          </>
        )}
      </HrPage>
      <FormSheet
        ref={friend.ref}
        title={job ? `${i.t('hr.hiring.friend')}: ${isolate(job.title)}` : ''}
        action={i.t('hr.hiring.friendSend')}
        busy={save.busy}
        wait={name.trim().length < 2 || phoneKey(phone).length < PHONE_MIN}
        error={save.error}
        onClose={friend.close}
        onSave={() => void sendFriend()}
      >
        <Field inSheet label={i.t('hr.hiring.name')} value={name} onChangeText={setName} maxLength={120} />
        <Field
          inSheet
          label={i.t('hr.hiring.phone')}
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          maxLength={40}
        />
        <Field
          inSheet
          label={i.t('hr.hiring.friendNote')}
          value={note}
          onChangeText={setNote}
          maxLength={500}
        />
        <Button
          kind="secondary"
          icon={cv ? 'check' : 'upload'}
          label={cv?.name ?? i.t('hr.hiring.cv')}
          onPress={source.open}
        />
        <FileSourceSheet
          ref={source.ref}
          title={i.t('hr.hiring.cv')}
          fileName="cv.jpg"
          onPick={setCv}
          onError={save.setError}
        />
      </FormSheet>
      <FormSheet
        ref={answer.ref}
        title={held ? isolate(held.name) : ''}
        action={i.t('hr.hiring.answerSend')}
        busy={save.busy}
        wait={!verdict || why.trim().length < 2}
        error={save.error}
        onClose={answer.close}
        onSave={() => void sendAnswer()}
      >
        <PickList
          titled
          label={i.t('hr.hiring.answer')}
          value={verdict}
          onChange={setVerdict}
          options={VERDICTS.map((v) => ({ key: v, label: i.t(`hr.hiring.verdict.${v}`) }))}
        />
        <Field
          inSheet
          multiline
          label={i.t('hr.hiring.answerWhy')}
          value={why}
          onChangeText={setWhy}
          maxLength={1000}
        />
      </FormSheet>
    </>
  );
}
