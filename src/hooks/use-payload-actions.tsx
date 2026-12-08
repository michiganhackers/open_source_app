import * as Clipboard from 'expo-clipboard';
import { useCallback, useRef, useState } from 'react';

import { LinkConfirmSheet } from '@/components/link-confirm-sheet';
import { openSafeUrl } from '@/services/open-link';
import { checkUrls } from '@/services/safe-browsing';
import { useToast } from '@/state/toast';
import { getSafeUrl, type SafeUrl } from '@/utils/payload';

/**
 * Copy and open actions shared by the Share, History, and Detail screens.
 * Render `linkSheet` once in the screen so Open always goes through confirmation.
 */
export function usePayloadActions() {
  const { showToast } = useToast();
  const [pendingUrl, setPendingUrl] = useState<SafeUrl | null>(null);
  const checkingRef = useRef(false);

  const copy = useCallback(
    async (payload: string) => {
      try {
        const ok = await Clipboard.setStringAsync(payload);
        showToast(ok ? 'Copied' : "Couldn't copy", ok ? 'success' : 'danger');
      } catch {
        showToast("Couldn't copy", 'danger');
      }
    },
    [showToast],
  );

  const requestOpen = useCallback((payload: string) => {
    const url = getSafeUrl(payload);
    if (url) setPendingUrl(url);
  }, []);

  const confirmOpen = useCallback(async () => {
    const url = pendingUrl;
    if (!url || checkingRef.current) return;
    checkingRef.current = true;
    try {
      const verdict = await checkUrls([url.href]);
      if (verdict.status !== 'safe') {
        showToast(verdict.status === 'unsafe' ? 'Possibly dangerous link blocked' :
          "Couldn't check link safety", 'danger');
        return;
      }
      setPendingUrl(null);
      await openSafeUrl(url);
    } catch {
      showToast("Couldn't open link", 'danger');
    } finally {
      checkingRef.current = false;
    }
  }, [pendingUrl, showToast]);

  const linkSheet = (
    <LinkConfirmSheet url={pendingUrl} onOpen={confirmOpen} onCancel={() => setPendingUrl(null)} />
  );

  return { copy, requestOpen, linkSheet };
}
