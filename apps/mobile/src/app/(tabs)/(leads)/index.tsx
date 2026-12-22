import { isSalesman, rolesOf, useMe } from '@/lib/me';
import { AllLeads } from '@/features/leads/all-leads';
import { MyLeads } from '@/features/leads/my-leads';
import { StateView } from '@/ui/bits';

export default function LeadsTab() {
  const me = useMe();
  if (!me.data) return <StateView loading />;
  return isSalesman(rolesOf(me.data)) ? <MyLeads /> : <AllLeads />;
}
