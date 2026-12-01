// src/features/chat/components/UnsentMessagesPanel.tsx
import { useAppTheme } from '@/shared/hooks';
import { Text, View } from 'react-native';
import type { LocalMessageDto } from '../api/useSendMessage';
import { formatMessageTime } from '../utils/formatChatDate';
import { AnimatedMessageBubble } from './AnimatedMessageBubble';

interface UnsentMessagesPanelProps {
  /** Messages this account has not managed to send yet (from the saved outbox). */
  messages: LocalMessageDto[];
  /** Send one of them again. */
  onRetry: (message: LocalMessageDto) => void;
}

/**
 * The account's own unsent messages, shown when the conversation itself cannot
 * be loaded (for example offline right after a restart). They come from the
 * outbox saved on this device, so they are still visible, and each failed one
 * keeps its Retry, instead of being hidden behind a "could not load" screen.
 * Retrying sends to the server, which still decides whether this account may
 * post to the conversation.
 */
export function UnsentMessagesPanel({
  messages,
  onRetry,
}: UnsentMessagesPanelProps) {
  const { colors } = useAppTheme();
  if (messages.length === 0) return null;

  return (
    <View className="w-full mt-8" accessibilityLabel="Unsent messages">
      <Text
        className="text-[16px] font-bold mb-1"
        style={{ color: colors.text }}
        accessibilityRole="header"
      >
        {messages.length === 1
          ? '1 unsent message'
          : `${messages.length} unsent messages`}
      </Text>
      <Text
        className="text-[13px] mb-3 leading-5"
        style={{ color: colors.textSecondary }}
      >
        Saved on this device. Use Retry to send them.
      </Text>
      {messages.map((message) => (
        <AnimatedMessageBubble
          key={message.id}
          id={message.id}
          text={message.text}
          time={formatMessageTime(message.createdAt)}
          isMe
          imageUri={message.localMedia?.uri ?? null}
          isPending={message.sendStatus === 'pending'}
          sendStatus={message.sendStatus}
          onRetry={
            message.sendStatus === 'failed' ? () => onRetry(message) : undefined
          }
        />
      ))}
    </View>
  );
}
