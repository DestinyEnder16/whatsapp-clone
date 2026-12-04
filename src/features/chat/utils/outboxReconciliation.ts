// src/features/chat/utils/outboxReconciliation.ts
import type { SessionOwner } from '@/core/session/sessionOwner';
import { useAuthStore } from '@/core/store/useAuthStore';
import {
  trackEvent,
  type ConfirmedBy,
  type MessageType,
  type Recovery,
} from '@/services/analytics';
import { discardUploadOperation } from '@/services/media/uploadMedia';
import {
  outboxKey,
  useMessageOutboxStore,
  type OutboxMessage,
} from '../store/useMessageOutboxStore';

// Sends running in this process. An outbox entry that is still 'pending' but
// not listed here was interrupted by the app closing.
const sendsInFlight = new Set<string>();

export const beginSend = (key: string) => sendsInFlight.add(key);
export const endSend = (key: string) => sendsInFlight.delete(key);
export const isSendInFlight = (key: string) => sendsInFlight.has(key);

export function outboxMessageType(
  entry: Pick<OutboxMessage, 'attachmentMediaIds' | 'upload'>
): MessageType {
  return entry.attachmentMediaIds?.length || entry.upload ? 'image' : 'text';
}

function recoveryOf(entry: OutboxMessage, key: string): Recovery {
  if ((entry.attempts ?? 1) > 1) return 'retry';
  return entry.status === 'failed' || !isSendInFlight(key)
    ? 'late_confirmation'
    : 'none';
}

/**
 * The server has confirmed this message (HTTP success, a socket delivery, or it
 * appeared in loaded history). Whichever of those arrives first, the durable
 * outbox entry (and any upload record it owned) is finished with: leaving it
 * would show a Retry for a message the recipient already has.
 *
 * Removing the entry is also what counts the confirmation in Analytics. The
 * entry exists once and survives a restart, so a message is counted once
 * however many of the three paths report it.
 *
 * Safe to call repeatedly and for messages that were never in the outbox.
 */
export function confirmOutboxMessage(
  accountId: string,
  conversationId: string,
  clientMessageId: string,
  confirmedBy: ConfirmedBy,
  owner?: SessionOwner
): void {
  const outbox = useMessageOutboxStore.getState();
  const key = outboxKey(accountId, conversationId, clientMessageId);
  const entry = outbox.messages[key];
  if (!entry) return;

  if (entry.upload) {
    discardUploadOperation(accountId, entry.upload.clientUploadId);
  }
  outbox.remove(accountId, conversationId, clientMessageId);

  // Never credit this account's message to whoever is signed in now.
  if (useAuthStore.getState().user?.id !== accountId) return;
  trackEvent(
    'message_send_confirmed',
    {
      message_type: outboxMessageType(entry),
      confirmed_by: confirmedBy,
      recovery: recoveryOf(entry, key),
    },
    owner
  );
}
