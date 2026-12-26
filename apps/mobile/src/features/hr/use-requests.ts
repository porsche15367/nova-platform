import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { answersLeave, useMe } from '@/lib/me';

/** Requests for time off that wait for this person: the page and the count in More. */
export function useLeaveWaiting() {
  const answers = answersLeave(useMe().data);
  return useQuery({
    queryKey: ['hr', 'leave-waiting'],
    queryFn: () => api.hr.leaveWaiting(),
    enabled: answers,
    refetchInterval: 60_000,
  });
}
