import type { NotificationItem } from '@nova/shared';
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { router, Stack, useFocusEffect } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { NOTIF_STATE_KEY } from '@/lib/live';
import { useMe } from '@/lib/me';
import { queryClient } from '@/lib/query';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { StateView } from '@/ui/bits';
import { Segmented } from '@/ui/choice';
import { Icon } from '@/ui/icon';
import { Text } from '@/ui/text';
import { alertLook, alertText } from '@/features/alerts/text';

/** Every alert, newest first, with Unread only and Mark all as read. Opening one marks it read and opens its lead. */
export default function Alerts() {
  const c = useColors();
  const i = useI18n();
  const [unread, setUnread] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'list', unread],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.notifications.list({ unread: unread || undefined, limit: 30, cursor: pageParam }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  // Opening the page counts as seeing the alerts.
  useFocusEffect(
    useCallback(() => {
      void api.notifications
        .seen()
        .then((st) => queryClient.setQueryData(NOTIF_STATE_KEY, { unread: st.unread, unseen: st.unseen }))
        .catch(() => undefined);
    }, []),
  );
  const readAll = useMutation({
    mutationFn: () => api.notifications.read('all'),
    onSuccess: (st) => {
      queryClient.setQueryData(NOTIF_STATE_KEY, { unread: st.unread, unseen: st.unseen });
      void queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] });
    },
  });
  // The count the tab badge shows: read from the cache, never fetched here.
  const state = useQuery<{ unread: number; unseen: number }>({ queryKey: NOTIF_STATE_KEY, enabled: false });
  const anyUnread = (state.data?.unread ?? 0) > 0;
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const open = useCallback((n: NotificationItem) => {
    if (!n.readAt)
      void api.notifications
        .read([n.id])
        .then((st) => {
          queryClient.setQueryData(NOTIF_STATE_KEY, { unread: st.unread, unseen: st.unseen });
          void queryClient.invalidateQueries({ queryKey: ['notifications', 'list'] });
        })
        .catch(() => undefined);
    if (n.leadId) router.push({ pathname: '/lead/[id]', params: { id: n.leadId } });
  }, []);
  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable
              onPress={() => readAll.mutate()}
              disabled={!anyUnread || readAll.isPending}
              hitSlop={8}
              style={s.headerBtn}
              accessibilityRole="button"
              accessibilityLabel={i.t('alerts.markAll')}
              accessibilityState={{ disabled: !anyUnread || readAll.isPending }}
            >
              <Text
                variant="body"
                style={{ color: anyUnread ? c.action : c.inkMuted, opacity: anyUnread ? 1 : 0.6 }}
              >
                {i.t('mobile.markAllRead')}
              </Text>
            </Pressable>
          ),
        }}
      />
      <FlashList
        data={items}
        keyExtractor={(n) => n.id}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={
          <View style={s.head}>
            <Segmented
              label={i.t('alerts.title')}
              value={unread ? 'unread' : 'all'}
              onChange={(k) => setUnread(k === 'unread')}
              options={[
                { key: 'all', label: i.t('common.all') },
                { key: 'unread', label: i.t('alerts.unreadOnly') },
              ]}
            />
          </View>
        }
        renderItem={({ item }) => <AlertRow n={item} onOpen={open} />}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
        }}
        refreshControl={
          <RefreshControl
            refreshing={list.isRefetching && !list.isFetchingNextPage}
            onRefresh={() => void list.refetch()}
            tintColor={c.action}
            colors={[c.action]}
          />
        }
        ListEmptyComponent={
          <StateView
            icon="bell"
            loading={list.isLoading}
            error={list.error ? errorText(list.error, i.t('common.error')) : null}
            onRetry={() => void list.refetch()}
            empty={unread ? i.t('alerts.noUnread') : i.t('alerts.empty')}
          />
        }
        ListFooterComponent={list.isFetchingNextPage ? <StateView loading /> : null}
      />
    </>
  );
}

const AlertRow = memo(function AlertRow({
  n,
  onOpen,
}: {
  n: NotificationItem;
  onOpen: (n: NotificationItem) => void;
}) {
  const c = useColors();
  const i = useI18n();
  const me = useMe().data;
  const text = alertText(i, n, me?.id);
  const look = alertLook(n);
  const tint = {
    urgent: [c.urgentSoft, c.urgent],
    action: [c.actionSoft, c.action],
    clock: [c.clockSoft, c.clockInk],
    positive: [c.positiveSoft, c.positive],
    muted: [c.sunken, c.inkMuted],
  }[look.tint];
  return (
    <Pressable
      onPress={() => onOpen(n)}
      android_ripple={{ color: c.sunken }}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.sunken : n.readAt ? c.ground : c.surface, borderBottomColor: c.line },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${n.readAt ? '' : i.t('notif.unread') + ', '}${text.title}. ${text.body}. ${i.ago(n.createdAt)}`}
    >
      <View style={[s.icon, { backgroundColor: tint[0] }]}>
        <Icon name={look.icon} size={20} color={tint[1]!} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant={n.readAt ? 'body' : 'bodyStrong'}>{text.title}</Text>
        <Text variant="small" tone="muted">
          {text.body}
        </Text>
        <Text variant="small" tone="muted">
          {i.ago(n.createdAt)}
        </Text>
      </View>
      {n.readAt ? null : <View style={[s.unread, { backgroundColor: c.action }]} />}
    </Pressable>
  );
});

const s = StyleSheet.create({
  head: { padding: space.lg },
  headerBtn: {
    minWidth: 44,
    height: 44,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    alignItems: 'flex-start',
  },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  unread: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
});
