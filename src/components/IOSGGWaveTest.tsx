import React from "react";
import { Alert, Button, StyleSheet, View } from "react-native";
import { play_string_as_ggwave } from "@/utils/ggwave-utils";

/** Development-only direct beeps: bypasses Firebase token registration. */
export default function IOSGGWaveTest() {
  return (
    <View style={styles.badge}>
      <Button title="iOS beep test" onPress={() => {
        console.log("[IOS GG DIAG] Manual TX requested");
        play_string_as_ggwave("IOS-RAW-TEST")
          .then(() => {
            console.log("[IOS GG DIAG] Manual TX completed");
            Alert.alert("GGWave", "Test audio finished playing");
          })
          .catch(error => {
            console.error("[IOS GG DIAG] Manual TX failed", String(error));
            Alert.alert("GGWave TX error", String(error));
          });
      }} />
    </View>
  );
}
const styles = StyleSheet.create({
  badge: { position: "absolute", top: 52, right: 8, zIndex: 100, backgroundColor: "white" }
});
