"use client";

import { useEffect, useSyncExternalStore } from "react";

import {
  marketplaceAccount,
  type MarketplaceAccountController,
  type MarketplaceAccountState,
} from "./account-state";

/**
 * The marketplace identity for a component: its state, and a restore on first use so a stored
 * session is confirmed when settings opens. Pass a controller only in tests.
 */
export function useMarketplaceAccount(
  controller: MarketplaceAccountController = marketplaceAccount(),
): { state: MarketplaceAccountState; controller: MarketplaceAccountController } {
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  useEffect(() => {
    void controller.restore();
  }, [controller]);
  return { state, controller };
}
