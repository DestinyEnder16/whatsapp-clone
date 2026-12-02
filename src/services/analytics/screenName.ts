/**
 * The Analytics name for a route, or null for the root route, which only
 * redirects.
 *
 * Built from route segments rather than the URL, so conversation IDs and query
 * params (e.g. the phone number on verify-otp) are never sent to Analytics.
 */
export function screenNameFromSegments(
  segments: readonly string[],
): string | null {
  if (segments.length === 0) return null;
  if (segments[0] === 'chat') return 'chat/[id]';

  const name = segments
    .filter((segment) => !/^\(.*\)$/.test(segment) && segment !== 'index')
    .join('/');
  // The tabs index is the chat list.
  return name || 'chats';
}
