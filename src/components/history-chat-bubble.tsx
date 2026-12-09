import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { StatusBadge } from '@/components/status-badge';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Transmission } from '@/types/transmission';
import { formatRelativeTime } from '@/utils/format';
import { getSafeUrl } from '@/utils/payload';

/**
 * Two-sided chat presentation for the All filter. The bubble and action
 * buttons are siblings to avoid nested <button> elements on React Native Web.
 */
export const HistoryChatBubble = memo(function HistoryChatBubble({
  item, now, onPress, onRebroadcast, onCopy, onOpen,
}: {
  item: Transmission;
  now: number;
  onPress: (item: Transmission) => void;
  onRebroadcast: (item: Transmission) => void;
  onCopy: (item: Transmission) => void;
  onOpen: (item: Transmission) => void;
}) {
  const theme = useTheme();
  const isSent = item.direction === 'sent';
  const foreground = isSent ? theme.onPrimary : theme.text;
  const canOpen = getSafeUrl(item.payload) !== null;
  const sender = isSent ? 'You' : 'Unverified sender';
  const age = formatRelativeTime(item.createdAt, now);

  return (
    <View style={[styles.messageRow, isSent ? styles.sentRow : styles.receivedRow]}>
      <View style={styles.messageGroup}>
        <View style={[styles.meta, isSent && styles.sentMeta]}>
          <ThemedText type="small" themeColor="textSecondary">{sender}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">{age}</ThemedText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${isSent ? 'Sent' : 'Received'} message from ${sender}, ${age}. View details`}
          onPress={() => onPress(item)}
          style={({ pressed }) => [
            styles.bubble,
            {
              backgroundColor: isSent ? theme.primary : theme.backgroundElement,
              borderColor: isSent ? theme.primary : theme.border,
              opacity: pressed ? 0.85 : 1,
            },
          ]}>
          <ThemedText selectable style={[styles.messageText, { color: foreground }]}>
            {item.payload}
          </ThemedText>
        </Pressable>
        {item.kind === 'url' && item.direction === 'received' &&
          (item.status === 'accepted' || item.status === 'declined') && (
            <View style={styles.decisionStatus}>
              <StatusBadge status={item.status} />
            </View>
          )}
        <View style={[styles.actions, isSent && styles.sentActions]}>
          <ChatAction label="Re-broadcast" onPress={() => onRebroadcast(item)} />
          <ChatAction label="Copy" onPress={() => onCopy(item)} />
          {canOpen && <ChatAction label="Open" onPress={() => onOpen(item)} />}
        </View>
      </View>
    </View>
  );
});

function ChatAction({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.actionButton, pressed && { backgroundColor: theme.backgroundSelected }]}>
      <ThemedText type="small" style={{ color: theme.primary }}>{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  messageRow: {
    width: '100%',
    flexDirection: 'row',
  },
  sentRow: {
    justifyContent: 'flex-end',
  },
  receivedRow: {
    justifyContent: 'flex-start',
  },
  messageGroup: {
    maxWidth: '84%',
    minWidth: 100,
    flexShrink: 1,
    gap: Spacing.one,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sentMeta: {},
  bubble: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + Spacing.one,
  },
  messageText: {
    fontSize: 16,
    lineHeight: 24,
    flexShrink: 1,
  },
  decisionStatus: { alignSelf: 'flex-start' },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.one,
  },
  sentActions: {
    justifyContent: 'flex-end',
  },
  actionButton: {
    paddingHorizontal: Spacing.one,
    paddingVertical: Spacing.one,
    borderRadius: Spacing.one,
  },
});
