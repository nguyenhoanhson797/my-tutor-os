"use client";

import Link from "next/link";
import { ArrowLeft, RefreshCw, Upload, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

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
          <button
            onClick={onCreate}
            className="flex items-center gap-1.5 rounded-control px-3 py-1.5 text-sm
                       border border-border text-foreground
                       hover:bg-card transition-colors"
          >
            <UserPlus size={14} />
            {t("Add user")}
          </button>
          <button
            onClick={onImport}
            className="flex items-center gap-1.5 rounded-control px-3 py-1.5 text-sm
                       border border-border text-foreground
                       hover:bg-card transition-colors"
          >
            <Upload size={14} />
            {t("Import users")}
          </button>
          <button
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-control px-3 py-1.5 text-sm
                       border border-border text-muted-foreground
                       hover:text-foreground hover:bg-card
                       disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            {t("Refresh")}
          </button>
        </div>
      </div>
    </div>
  );
}
