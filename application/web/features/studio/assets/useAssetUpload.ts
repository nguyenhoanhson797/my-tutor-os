"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorMessage,
  findMyAsset,
  requestAssetScan,
  uploadAsset,
  type StudioAsset,
} from "../api";

export type AssetUploadState = "idle" | "uploading" | "scanning" | "approved" | "rejected" | "error";

/**
 * Upload -> request scan -> poll the caller's own uploads until the scanner
 * decides. The poll intentionally lists unscoped uploads: a new asset has no
 * course parent until a course PATCH binds it, so a course-scoped listing can
 * never observe it.
 */
export function useAssetUpload({
  onApproved,
  pollDelayMs = 1500,
}: {
  onApproved?: (asset: StudioAsset) => void;
  pollDelayMs?: number;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<AssetUploadState>("idle");
  const [asset, setAsset] = useState<StudioAsset | null>(null);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  const poll = useCallback(
    async (assetId: string, attempt: number) => {
      try {
        const found = await findMyAsset(assetId);
        if (!active.current) return;
        if (found?.status === "approved") {
          setAsset(found);
          setState("approved");
          onApproved?.(found);
          return;
        }
        if (found?.status === "rejected") {
          setAsset(found);
          setState("rejected");
          return;
        }
        if (attempt >= 40) {
          setState("error");
          setError(t("The file is still being scanned. Check the asset library later."));
          return;
        }
        // eslint-disable-next-line react-hooks/immutability -- the poll callback owns this timer
        timer.current = setTimeout(() => void poll(assetId, attempt + 1), pollDelayMs);
      } catch (caught) {
        if (!active.current) return;
        setState("error");
        setError(errorMessage(caught, t("The scan status could not be checked.")));
      }
    },
    [onApproved, pollDelayMs, t],
  );

  const upload = useCallback(
    async (file: File) => {
      setState("uploading");
      setError("");
      setAsset(null);
      try {
        const uploaded = await uploadAsset(file);
        await requestAssetScan(uploaded.id, crypto.randomUUID());
        if (!active.current) return;
        setState("scanning");
        await poll(uploaded.id, 0);
      } catch (caught) {
        if (!active.current) return;
        setState("error");
        setError(errorMessage(caught, t("The file could not be uploaded.")));
      }
    },
    [poll, t],
  );

  const reset = useCallback(() => {
    setState("idle");
    setAsset(null);
    setError("");
  }, []);

  return { state, asset, error, upload, reset };
}
