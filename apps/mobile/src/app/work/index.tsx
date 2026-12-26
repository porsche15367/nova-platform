import { ApiError } from '@nova/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';
import { CheckInCard } from '@/features/hr/check-in';
import { HrPage } from '@/features/hr/entry';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { StateView } from '@/ui/bits';
import { ListGroup, ListRow } from '@/ui/list-row';

/** Everything between a person and their company in one place, with check-in on top. */
export default function Work() {
  const i = useI18n();
  const q = useQuery({ queryKey: ['hr', 'me'], queryFn: () => api.hr.me() });
  const left = useQuery({ queryKey: ['hr', 'leave'], queryFn: () => api.hr.myLeave() }).data?.balance;
  const moves = useQuery({ queryKey: ['hr', 'moves'], queryFn: () => api.hr.myMoves() }).data;
  const toConfirm = moves?.property.filter((h) => !h.returnedOn && !h.confirmedAt).length ?? 0;
  const ready = moves?.letters.some((l) => l.status === 'READY');
  // Someone who runs the system without being employed here.
  if (q.error instanceof ApiError && q.error.status === 404)
    return <StateView icon="user" empty={i.t('hr.mine.none')} />;
  return (
    <HrPage q={q}>
      {() => (
        <>
          <CheckInCard />
          <View style={{ height: space.lg }} />
          <ListGroup>
            <ListRow
              first
              icon="clock"
              label={i.t('nav.attendance')}
              onPress={() => router.push('/work/attendance')}
            />
            <ListRow
              icon="calendar"
              label={i.t('nav.time')}
              value={left?.year ? `${i.t('hr.time.left')}: ${left.left}` : undefined}
              onPress={() => router.push('/work/time-off')}
            />
            <ListRow icon="wallet" label={i.t('hr.salary')} onPress={() => router.push('/work/pay')} />
            <ListRow
              icon="mail"
              label={i.t('mobile.letters')}
              value={toConfirm ? i.t('hr.moves.notConfirmed') : ready ? i.t('mobile.letterReady') : undefined}
              onPress={() => router.push('/work/letters')}
            />
            <ListRow icon="handshake" label={i.t('mobile.jobs')} onPress={() => router.push('/work/jobs')} />
            <ListRow icon="user" label={i.t('mobile.details')} onPress={() => router.push('/work/file')} />
          </ListGroup>
        </>
      )}
    </HrPage>
  );
}
