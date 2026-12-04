import { failureReason, trackEvent, useForegroundVisit } from '@/services/analytics';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef } from 'react';
import type {
  ConversationDetailDto,
  ConversationError,
} from '../api/useConversation';

interface UseConversationOpenedOptions {
  /** Identifies this account's visit to this room. */
  roomKey: string;
  conversation: ConversationDetailDto | undefined;
  error: ConversationError | null;
  isIdValid: boolean;
}

/**
 * Logs the outcome of opening a conversation, once the user can see it.
 *
 * Opening counts once per room while the screen stays open: refetches, later
 * refresh errors and returning from the background are not new openings. Each
 * kind of failure counts once, and a successful Retry afterwards still counts
 * as opened.
 */
export function useConversationOpened({
  roomKey,
  conversation,
  error,
  isIdValid,
}: UseConversationOpenedOptions): void {
  const isFocused = useIsFocused();
  const { isForeground } = useForegroundVisit();
  const logged = useRef({ roomKey, outcomes: new Set<string>() });

  const conversationType = conversation?.type;
  const failure = !isIdValid
    ? 'invalid_request'
    : error && !conversation
      ? failureReason(error)
      : undefined;

  useEffect(() => {
    if (!isFocused || !isForeground) return;
    if (logged.current.roomKey !== roomKey) {
      logged.current = { roomKey, outcomes: new Set() };
    }
    const { outcomes } = logged.current;
    if (outcomes.has('opened')) return;

    if (conversationType) {
      outcomes.add('opened');
      trackEvent('conversation_opened', { conversation_type: conversationType });
    } else if (failure && !outcomes.has(failure)) {
      outcomes.add(failure);
      trackEvent('conversation_open_failed', { reason: failure });
    }
  }, [roomKey, conversationType, failure, isFocused, isForeground]);
}
