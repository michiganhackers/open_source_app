import { useRouter } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";

import { AnimatedIcon } from "@/components/animated-icon";
import { PrimaryButton } from "@/components/primary-button";
import { useScreenPadding } from "@/components/screen-container";
import { SegmentedControl } from "@/components/segmented-control";
import { ThemedText } from "@/components/themed-text";
import { TransmissionCard } from "@/components/transmission-card";
import { HistoryChatBubble } from "@/components/history-chat-bubble";
import { MaxContentWidth, Spacing } from "@/constants/theme";
import { usePayloadActions } from "@/hooks/use-payload-actions";
import { clearLocalHistory } from "@/services/history-store";
import { useRebroadcast } from "@/hooks/use-rebroadcast";
import { useTheme } from "@/hooks/use-theme";
import { useTransmissions } from "@/hooks/use-transmissions";
import { useHistoryClock } from "@/hooks/use-history-clock";
import type { HistoryFilter, Transmission } from "@/types/transmission";

const FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "sent", label: "Sent" },
  { value: "received", label: "Received" },
] as const;

export default function HistoryScreen() {
  const theme = useTheme();
  const router = useRouter();
  const padding = useScreenPadding();
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [tabPress, setTabPress] = useState(0);
  const history = useTransmissions(filter);
  // Recompute ages on return to History and when switching All/Sent/Received.
  const now = useHistoryClock(`${filter}:${tabPress}`);
  // Newest saved record is first; conversation display is oldest-to-newest.
  const displayItems = useMemo(
    () => filter === 'all' ? [...history.items].reverse() : history.items,
    [filter, history.items],
  );
  const listRef = useRef<FlatList<Transmission>>(null);
  const nearBottomRef = useRef(true);
  const canTrackScrollRef = useRef(false);

  const { copy, requestOpen, linkSheet } = usePayloadActions();
  const { requestRebroadcast, confirmSheet } = useRebroadcast();

  const onPress = useCallback(
    (item: Transmission) =>
      router.push({ pathname: "/history/[id]", params: { id: item.id } }),
    [router],
  );
  const onCopy = useCallback(
    (item: Transmission) => copy(item.payload),
    [copy],
  );
  const onOpen = useCallback(
    (item: Transmission) => requestOpen(item.payload),
    [requestOpen],
  );
  const onClearHistory = useCallback(() => {
    const clear = () => {
      void clearLocalHistory().catch((error) => {
        console.error('[History] Could not clear history:', error);
      });
    };
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' &&
          window.confirm('Delete all saved GGWave history on this browser?')) clear();
    } else {
      Alert.alert('Clear history?', 'Delete all saved GGWave history on this device?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: clear },
      ]);
    }
  }, []);

  const header = (
    <View style={styles.header}>
      <View>
        <ThemedText type="subtitle" style={{ color: theme.primary }}>
          History
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Everything this device has sent or received.
        </ThemedText>
      </View>
      <SegmentedControl
        options={FILTER_OPTIONS}
        value={filter}
        onChange={(nextFilter) => {
          nearBottomRef.current = true;
          canTrackScrollRef.current = false;
          setFilter(nextFilter);
          setTabPress(n => n + 1);
        }}
        accessibilityLabel="Filter history"
      />
      <PrimaryButton label="Clear history" variant="ghost" size="small" onPress={onClearHistory} />
    </View>
  );

  const renderEmpty = () => {
    if (history.loading) return <SkeletonList />;
    if (history.error) {
      return (
        <View style={styles.centered}>
          <ThemedText type="smallBold" style={{ color: theme.danger }}>
            Couldn't load saved history
          </ThemedText>
          <ThemedText
            type="small"
            themeColor="textSecondary"
            style={styles.centerText}
          >
            History is stored on this device. Tap Retry to reload it.
          </ThemedText>
          <PrimaryButton label="Retry" onPress={history.retry} />
        </View>
      );
    }
    return (
      <View style={styles.centered}>
        <AnimatedIcon />
        <ThemedText type="smallBold">Nothing here yet</ThemedText>
        <ThemedText
          type="small"
          themeColor="textSecondary"
          style={styles.centerText}
        >
          {filter === "received"
            ? "Messages you receive will show up here."
            : "Broadcast a message and it will show up here."}
        </ThemedText>
        <PrimaryButton
          label="Go to Share"
          icon="share"
          onPress={() => router.navigate("/")}
        />
      </View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View style={[styles.fixedHeader, { paddingTop: padding.paddingTop, borderBottomColor: theme.border }]}>
        {header}
      </View>
      <FlatList
        ref={listRef}
        data={history.loading ? [] : displayItems}
        extraData={now}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          filter === 'all' ? (
            <HistoryChatBubble
              item={item}
              now={now}
              onPress={onPress}
              onRebroadcast={requestRebroadcast}
              onCopy={onCopy}
              onOpen={onOpen}
            />
          ) : (
            <TransmissionCard
              item={item}
              now={now}
              onPress={onPress}
              onRebroadcast={requestRebroadcast}
              onCopy={onCopy}
              onOpen={onOpen}
            />
          )
        )}
        ListEmptyComponent={renderEmpty}
        ListFooterComponent={
          history.loadingMore ? (
            <ActivityIndicator color={theme.primary} style={styles.footer} />
          ) : undefined
        }
        ItemSeparatorComponent={() => <View style={filter === 'all' ? styles.chatSeparator : styles.separator} />}
        onScroll={(event) => {
          if (filter !== 'all' || !canTrackScrollRef.current) return;
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          nearBottomRef.current =
            contentSize.height - contentOffset.y - layoutMeasurement.height < 120;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={() => {
          if (filter === 'all' && nearBottomRef.current && !history.loading) {
            listRef.current?.scrollToEnd({ animated: false });
            canTrackScrollRef.current = true;
          }
        }}
        onEndReached={filter === 'all' ? undefined : history.loadMore}
        onEndReachedThreshold={0.4}
        refreshControl={
          <RefreshControl
            refreshing={history.refreshing}
            onRefresh={history.refresh}
            tintColor={theme.primary}
            colors={[theme.primary]}
          />
        }
        contentContainerStyle={[
          styles.content,
          { paddingTop: Spacing.three, paddingBottom: padding.paddingBottom },
        ]}
      />
      {linkSheet}
      {confirmSheet}
    </View>
  );
}

function SkeletonList() {
  const theme = useTheme();
  return (
    <View style={styles.skeletonList} accessibilityLabel="Loading history">
      {[0, 1, 2, 3].map((key) => (
        <View
          key={key}
          style={[
            styles.skeleton,
            { backgroundColor: theme.backgroundElement },
          ]}
        >
          <View
            style={[
              styles.skeletonLine,
              { width: "40%", backgroundColor: theme.backgroundSelected },
            ]}
          />
          <View
            style={[
              styles.skeletonLine,
              { width: "85%", backgroundColor: theme.backgroundSelected },
            ]}
          />
          <View
            style={[
              styles.skeletonLine,
              { width: "60%", backgroundColor: theme.backgroundSelected },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    width: "100%",
    maxWidth: MaxContentWidth,
    alignSelf: "center",
    paddingHorizontal: Spacing.four,
    flexGrow: 1,
  },
  header: {
    gap: Spacing.three,
    marginBottom: Spacing.three,
  },
  fixedHeader: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    borderBottomWidth: 1,
  },
  chatSeparator: {
    height: Spacing.two,
  },
  separator: {
    height: Spacing.three,
  },
  footer: {
    marginVertical: Spacing.four,
  },
  centered: {
    alignItems: "center",
    gap: Spacing.three,
    paddingVertical: Spacing.five,
  },
  centerText: {
    textAlign: "center",
  },
  skeletonList: {
    gap: Spacing.three,
  },
  skeleton: {
    borderRadius: Spacing.three,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  skeletonLine: {
    height: 12,
    borderRadius: 6,
  },
});
