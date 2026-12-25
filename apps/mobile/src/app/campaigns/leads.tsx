import { Stack, useLocalSearchParams } from 'expo-router';
import { AllLeads } from '@/features/leads/all-leads';

/** Every lead one campaign brought, whatever the period. */
export default function CampaignLeads() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: name ?? '' }} />
      <AllLeads campaignId={id} />
    </>
  );
}
