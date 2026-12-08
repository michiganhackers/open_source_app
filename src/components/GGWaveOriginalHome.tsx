import { useEffect, useState } from "react";
import { AccessibilityInfo, Button, StyleSheet, Switch, View } from "react-native";
import { ConfirmSheet, type ConfirmRequest } from "@/components/confirm-sheet";
import { PayloadInput } from "@/components/payload-input";
import { PrimaryButton } from "@/components/primary-button";
import { ScreenContainer } from "@/components/screen-container";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { Waveform } from "@/components/waveform";
import { MAX_PAYLOAD_LENGTH } from "@/constants/limits";
import { Spacing } from "@/constants/theme";
import { useBroadcast } from "@/hooks/use-broadcast";
import { usePayloadActions } from "@/hooks/use-payload-actions";
import { useTokenBroadcast } from "@/hooks/use-token-broadcast";
import { useTheme } from "@/hooks/use-theme";
import { useShareDraft, type ShareDraft } from "@/state/share-draft";
import type { TransmissionOrigin } from "@/types/transmission";
import { sanitizePayload } from "@/utils/payload";
import { findSensitiveReasons } from "@/utils/sensitive";

export default function ShareScreen() {
  const theme = useTheme();
  const broadcast = useBroadcast();
  const tokenBroadcast = useTokenBroadcast(broadcast);
  const { draft, clearDraft } = useShareDraft();
  const { copy, requestOpen, linkSheet } = usePayloadActions();

  // INVISIBLE_MAIN_V1: opt in; audible transport remains the default.
  const [invisible, setInvisible] = useState(false);
  const [text, setText] = useState("");
  const [origin, setOrigin] = useState<TransmissionOrigin>("local");
  const [sensitiveCheck, setSensitiveCheck] = useState<ConfirmRequest | null>(
    null,
  );

  // GGWAVE_REAL_TX_ANIMATION_V1: use real GGWave audio state, not mock server state.
  const isBroadcasting = tokenBroadcast.transmitting;
  const isPreparing = tokenBroadcast.preparing && !isBroadcasting;
  const busy = tokenBroadcast.preparing;
  const statusLabel = isBroadcasting ? "Broadcasting" : isPreparing ? "Preparing" : "Ready";

  // Apply a re-broadcast draft during render (React's "adjust state on prop change" pattern),
  // then clear it from the shared store so it isn't re-applied on remount.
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

  const trimmedLength = text.trim().length;
  const canBroadcast =
    trimmedLength > 0 && trimmedLength <= MAX_PAYLOAD_LENGTH && !busy;

  const onChangeText = (value: string) => {
    setText(value);
    if (value.trim().length === 0) setOrigin("local");
    if (broadcast.status === "sent" || broadcast.status === "error")
      broadcast.reset();
  };

  const onBroadcastPress = async () => {
    if (busy) return;
    const payload = sanitizePayload(text);
    if (!payload) return;
    const reasons = findSensitiveReasons(payload);
    if (reasons.length > 0) {
      setSensitiveCheck({
        title: "This might be private",
        message:
          "Anyone nearby can hear and decode a broadcast. Make sure this is safe to share publicly.",
        reasons,
        confirmLabel: "Broadcast anyway",
      });
      return;
    }
    tokenBroadcast.send(payload, origin, invisible ? 'high' : 'audible');
  };

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <View>
          <ThemedText type="subtitle" style={{ color: theme.primary }}>
            Share
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Send messages over sound. Receiving is automatic.
          </ThemedText>
        </View>
        <View
          style={[
            styles.statusPill,
            { backgroundColor: busy ? theme.primary : theme.backgroundElement },
          ]}
          accessibilityLabel={`Status: ${statusLabel}`}
        >
          <ThemedText
            type="smallBold"
            style={{ color: busy ? theme.onPrimary : theme.textSecondary }}
          >
            {statusLabel}
          </ThemedText>
        </View>
      </View>

      {/* AUTO_GGWAVE_RECEIVE_UI */}
      <ThemedText type="small" themeColor="textSecondary">
        Incoming GGWave messages appear automatically when microphone
        access is available.
      </ThemedText>

      <ThemedView type="backgroundElement" style={styles.panel}>
          <PayloadInput
            value={text}
            onChange={onChangeText}
            editable={!busy}
          />
          {origin === "received" && (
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
            label={isBroadcasting ? "Broadcasting…" : isPreparing ? "Preparing…" : "Broadcast"}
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
          if (payload) tokenBroadcast.send(payload, origin, invisible ? 'high' : 'audible');
        }}
      />
      {linkSheet}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: Spacing.three,
  },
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
  receivePanel: {
    alignItems: "center",
    minHeight: 420,
    justifyContent: "center",
  },
  wideButton: {
    alignSelf: "stretch",
  },
  receivedCard: {
    alignSelf: "stretch",
    gap: Spacing.three,
  },
  payloadBox: {
    borderWidth: 1,
    borderRadius: Spacing.three,
    padding: Spacing.three,
  },
  receivedPayload: {
    fontSize: 18,
    lineHeight: 26,
  },
  receivedActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.two,
  },
});
