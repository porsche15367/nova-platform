// Native pieces that have no JS implementation under Jest.
jest.mock('expo-secure-store', () => {
  const mem = new Map();
  return {
    getItemAsync: jest.fn(async (k) => mem.get(k) ?? null),
    setItemAsync: jest.fn(async (k, v) => void mem.set(k, v)),
    deleteItemAsync: jest.fn(async (k) => void mem.delete(k)),
  };
});
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error', Warning: 'warning' },
}));
jest.mock('expo-updates', () => ({ reloadAsync: jest.fn() }));
