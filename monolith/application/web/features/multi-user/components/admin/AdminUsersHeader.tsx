"use client";

import Link from "next/link";
import { ArrowLeft, RefreshCw, Upload, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui";

export function AdminUsersHeader({
  loading,
  onCreate,
  onImport,
  onRefresh,
}: {
  loading: boolean;
  onCreate: () => void;
  onImport: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-8">
      <Link
        href="/"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft size={16} />
        {t("Back")}
      </Link>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-sans text-xl font-strong text-foreground">
            {t("User Management")}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {t("Manage registered accounts")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="secondary" onClick={onCreate}>
            <UserPlus size={14} />
            {t("Add user")}
          </Button>
          <Button type="button" variant="secondary" onClick={onImport}>
            <Upload size={14} />
            {t("Import users")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            loading={loading}
            onClick={onRefresh}
          >
            {loading ? null : <RefreshCw size={14} />}
            {t("Refresh")}
          </Button>
        </div>
      </div>
    </div>
  );
}
