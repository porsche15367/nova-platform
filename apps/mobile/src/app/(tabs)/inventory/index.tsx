import { PROPERTY_TYPES, type PropertyItem, type PropertyStatus, type PropertyType } from '@nova/shared';
import { FlashList } from '@shopify/flash-list';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { space } from '@/lib/theme';
import { useDebounced } from '@/lib/use-debounced';
import { useColors } from '@/lib/use-theme';
import { ltr, StateView } from '@/ui/bits';
import { ChipRow, Segmented } from '@/ui/choice';
import { Icon } from '@/ui/icon';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { PropertySheet } from '@/features/inventory/property-sheet';
import { roomsText } from '@/features/leads/lead-text';

type St = PropertyStatus | 'ALL';
const ANY = 'ANY';

/** Inventory, read only: search by unit, project or developer, filter by status and type, tap a unit for details. */
export default function Inventory() {
  const c = useColors();
  const i = useI18n();
  const [status, setStatus] = useState<St>('AVAILABLE');
  const [ptype, setPtype] = useState<PropertyType | typeof ANY>(ANY);
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 300);
  const [picked, setPicked] = useState<PropertyItem | null>(null);
  const sheet = useSheet();
  const list = useInfiniteQuery({
    queryKey: ['inventory', status, ptype, query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.inventory.properties({
        status: status === 'ALL' ? undefined : status,
        propertyType: ptype === ANY ? undefined : ptype,
        q: query || undefined,
        limit: 50,
        cursor: pageParam,
      }),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const open = useCallback(
    (u: PropertyItem) => {
      setPicked(u);
      sheet.open();
    },
    [sheet],
  );
  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: i.t('inv.search'),
            onChangeText: (e) => setQ(e.nativeEvent.text),
            onCancelButtonPress: () => setQ(''),
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            tintColor: c.action,
            textColor: c.ink,
          },
        }}
      />
      <FlashList
        data={items}
        keyExtractor={(u) => u.id}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={
          <View style={s.head}>
            <View style={{ paddingHorizontal: space.lg }}>
              <Segmented
                label={i.t('common.status')}
                value={status}
                onChange={setStatus}
                options={[
                  { key: 'AVAILABLE', label: i.t('propStatus.AVAILABLE') },
                  { key: 'RESERVED', label: i.t('propStatus.RESERVED') },
                  { key: 'SOLD', label: i.t('propStatus.SOLD') },
                  { key: 'ALL', label: i.t('common.all') },
                ]}
              />
            </View>
            <ChipRow
              label={i.t('inv.type')}
              value={ptype}
              onChange={setPtype}
              options={[
                { key: ANY, label: i.t('leads.anyType') },
                ...PROPERTY_TYPES.map((k) => ({ key: k, label: i.t(`types.${k}`) })),
              ]}
            />
          </View>
        }
        renderItem={({ item }) => <UnitRow u={item} onOpen={open} />}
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
            icon="home"
            loading={list.isLoading}
            error={list.error ? errorText(list.error, i.t('common.error')) : null}
            onRetry={() => void list.refetch()}
            empty={i.t('inv.noProperties')}
          />
        }
        ListFooterComponent={list.isFetchingNextPage ? <StateView loading /> : null}
      />
      <PropertySheet ref={sheet.ref} unit={picked} onClose={sheet.close} />
    </>
  );
}

const UnitRow = memo(function UnitRow({ u, onOpen }: { u: PropertyItem; onOpen: (u: PropertyItem) => void }) {
  const c = useColors();
  const i = useI18n();
  const meta = [u.projectName, u.developerName].join(' · ');
  const spec = [
    u.areaSqm ? `${i.num(u.areaSqm)} ${i.t('inv.sqm')}` : null,
    u.rooms != null ? roomsText(i, u.rooms) : null,
    u.finishing ? i.t(`finishing.${u.finishing}`) : null,
  ]
    .filter(Boolean)
    .join(i.sep);
  return (
    <Pressable
      onPress={() => onOpen(u)}
      android_ripple={{ color: c.sunken }}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.sunken : c.surface, borderBottomColor: c.line },
      ]}
      accessibilityRole="button"
      accessibilityLabel={i.t('inv.detailsOf', { code: u.code })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          variant="bodyStrong"
          numberOfLines={1}
        >{`${ltr(u.code)} · ${i.t(`types.${u.propertyType}`)}`}</Text>
        <Text variant="small" numberOfLines={1}>
          {meta}
        </Text>
        {spec ? (
          <Text variant="small" tone="muted" numberOfLines={1}>
            {spec}
          </Text>
        ) : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text variant="bodyStrong" tabular>
          {u.price > 0 ? i.money(u.price) : i.t('inv.onRequest')}
        </Text>
        <Text variant="small" tone={u.status === 'AVAILABLE' ? 'positive' : 'muted'}>
          {i.t(`propStatus.${u.status}`)}
        </Text>
      </View>
      <Icon name="chevron" rotate={-90} size={18} color={c.lineStrong} />
    </Pressable>
  );
});

const s = StyleSheet.create({
  head: { gap: space.sm, paddingVertical: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 72,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
