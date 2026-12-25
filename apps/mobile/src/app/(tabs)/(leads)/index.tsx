import { collectsFirst, isSalesman, rolesOf, useMe } from '@/lib/me';
import { CollectList } from '@/features/collect/collect-list';
import { AllLeads } from '@/features/leads/all-leads';
import { MyLeads } from '@/features/leads/my-leads';
import { StateView } from '@/ui/bits';

/** The first tab: what this person works through. Leads for sales, To collect for the accountant. */
export default function LeadsTab() {
  const me = useMe();
  if (!me.data) return <StateView loading />;
  if (collectsFirst(me.data)) return <CollectList />;
  return isSalesman(rolesOf(me.data)) ? <MyLeads /> : <AllLeads />;
}
