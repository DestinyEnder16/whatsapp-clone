// The Analytics name of every screen, keyed by its route file. Add new routes
// here: a test compares this list with src/app.
const SCREEN_NAMES: Record<string, string> = {
  onboarding: 'onboarding',
  '(auth)/phone': 'phone',
  '(auth)/verify-otp': 'verify-otp',
  '(auth)/profile': 'profile',
  '(auth)/upload-photo': 'upload-photo',
  '(tabs)': 'chats',
  '(tabs)/call': 'call',
  '(tabs)/setting': 'setting',
  'chat/[id]': 'chat/[id]',
  'pin-setup': 'pin-setup',
  'settings/appearance': 'settings/appearance',
  'settings/auto-download': 'settings/auto-download',
  'settings/blocked-contacts': 'settings/blocked-contacts',
  'settings/data-storage': 'settings/data-storage',
  'settings/edit-profile': 'settings/edit-profile',
  'settings/faq': 'settings/faq',
  'settings/last-call': 'settings/last-call',
  'settings/manage-storage': 'settings/manage-storage',
  'settings/notification': 'settings/notification',
  'settings/privacy': 'settings/privacy',
  'settings/privacy-option': 'settings/privacy-option',
  'settings/qr-code': 'settings/qr-code',
  'settings/star-message': 'settings/star-message',
};

/**
 * The Analytics name for a route, or null for the root route, which only
 * redirects.
 *
 * Only names from the list above are ever returned, so conversation IDs, query
 * params and the text of an unknown link are never sent to Analytics.
 */
export function screenNameFromSegments(
  segments: readonly string[]
): string | null {
  const route = segments.filter((segment) => segment !== 'index');
  if (route.length === 0) return null;
  if (route[0] === 'chat') return SCREEN_NAMES['chat/[id]'];
  return SCREEN_NAMES[route.join('/')] ?? 'not-found';
}
