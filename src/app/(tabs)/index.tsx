// WEB_ALWAYS_LISTEN_NO_RECEIVE_TAB_V1
import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Switch, View } from 'react-native';

import { ConfirmSheet, type ConfirmRequest } from '@/components/confirm-sheet';
import { PayloadInput } from '@/components/payload-input';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Waveform } from '@/components/waveform';
import { MAX_PAYLOAD_LENGTH } from '@/constants/limits';
import { Spacing } from '@/constants/theme';
import { useBroadcast } from '@/hooks/use-broadcast';
import { useTokenBroadcast } from '@/hooks/use-token-broadcast';
import { useTheme } from '@/hooks/use-theme';
import { useShareDraft, type ShareDraft } from '@/state/share-draft';
import type { TransmissionOrigin } from '@/types/transmission';
import { sanitizePayload } from '@/utils/payload';
import { findSensitiveReasons } from '@/utils/sensitive';

/** Web Share screen: send only. A root-level listener handles all incoming audio. */
export default function ShareScreen() {
  const theme = useTheme();
  const broadcast = useBroadcast();
  const tokenBroadcast = useTokenBroadcast(broadcast);
  const { draft, clearDraft } = useShareDraft();
  // INVISIBLE_MAIN_V1: opt in; audible transport remains the default.
  const [invisible, setInvisible] = useState(false);
  const [text, setText] = useState('');
  const [origin, setOrigin] = useState<TransmissionOrigin>('local');
  const [sensitiveCheck, setSensitiveCheck] = useState<ConfirmRequest | null>(null);

  // GGWAVE_REAL_TX_ANIMATION_V1: prepare and actual audio are distinct stages.
  const isBroadcasting = tokenBroadcast.transmitting;
  const isPreparing = tokenBroadcast.preparing && !isBroadcasting;
  const busy = tokenBroadcast.preparing;
  const statusLabel = isBroadcasting ? 'Broadcasting' : isPreparing ? 'Preparing' : 'Ready';
  const trimmedLength = text.trim().length;
  const canBroadcast = trimmedLength > 0 && trimmedLength <= MAX_PAYLOAD_LENGTH && !busy;

  // Keep the original re-broadcast draft behavior from History.
  const [appliedDraft, setAppliedDraft] = useState<ShareDraft | null>(null);
  if (draft && draft !== appliedDraft) {
    setAppliedDraft(draft);
    setText(draft.payload);
    setOrigin(draft.origin);
  }
  useEffect(() => {
    if (draft) clearDraft();
  }, [draft, clearDraft]);

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(statusLabel);
  }, [statusLabel]);

  const onChangeText = (value: string) => {
    setText(value);
    if (!value.trim()) setOrigin('local');
    if (broadcast.status === 'sent' || broadcast.status === 'error') broadcast.reset();
  };

  const onBroadcastPress = () => {
    if (busy) return;
    const payload = sanitizePayload(text);
    if (!payload) return;
    const reasons = findSensitiveReasons(payload);
    if (reasons.length > 0) {
      setSensitiveCheck({
        title: 'This might be private',
        message: 'Anyone nearby can hear and decode a broadcast. Make sure this is safe to share publicly.',
        reasons,
        confirmLabel: 'Broadcast anyway',
      });
      return;
    }
    void tokenBroadcast.send(payload, origin, invisible ? 'high' : 'audible');
  };

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <ThemedText type="subtitle" style={{ color: theme.primary }}>Share</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Send messages over sound. Nearby messages are received automatically.
          </ThemedText>
        </View>
        <View style={[
          styles.statusPill,
          { backgroundColor: busy ? theme.primary : theme.backgroundElement },
        ]} accessibilityLabel={`Status: ${statusLabel}`}>
          <ThemedText type="smallBold" style={{ color: busy ? theme.onPrimary : theme.textSecondary }}>
            {statusLabel}
          </ThemedText>
        </View>
      </View>

      <ThemedView type="backgroundElement" style={styles.panel}>
        <PayloadInput value={text} onChange={onChangeText} editable={!busy} />
        {origin === 'received' && (
          <ThemedText type="small" style={{ color: theme.danger }}>
            This text came from an unverified sender.
          </ThemedText>
        )}
        {/* INVISIBLE_MAIN_V1: Optional high-frequency transport. */}
        <View style={styles.invisibleModeRow}>
          <View style={{ flex: 1 }}>
            <ThemedText type="smallBold">Invisible (experimental)</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              High-frequency audio. May still be audible; device support varies.
            </ThemedText>
          </View>
          <Switch
            value={invisible}
            onValueChange={setInvisible}
            accessibilityLabel="Experimental high-frequency transmission"
          />
        </View>
        <Waveform active={isBroadcasting} progress={broadcast.progress} />
        <PrimaryButton
          label={isBroadcasting ? 'Broadcasting…' : isPreparing ? 'Preparing…' : 'Broadcast'}
          icon="share"
          variant="filled"
          size="large"
          disabled={!canBroadcast}
          onPress={onBroadcastPress}
          accessibilityLabel="Broadcast message"
        />
      </ThemedView>

      <ConfirmSheet
        request={sensitiveCheck}
        onCancel={() => setSensitiveCheck(null)}
        onConfirm={() => {
          setSensitiveCheck(null);
          const payload = sanitizePayload(text);
          if (payload) void tokenBroadcast.send(payload, origin, invisible ? 'high' : 'audible');
        }}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.three,
  },
  headerText: { flex: 1 },
  statusPill: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
    borderRadius: Spacing.four,
    marginTop: Spacing.two,
  },
  invisibleModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  panel: {
    borderRadius: Spacing.four,
    padding: Spacing.four,
    gap: Spacing.four,
  },
});
