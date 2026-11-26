"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Select } from "@/shared/ui/Select";
import { TextField } from "../editors/fields";
import { useSyncedState } from "../useSyncedState";

const OTHER = "__other__";

// The course stores the identifier string itself, so these ids are what is saved.
const COMMON_LICENSES = [
  { id: "CC-BY-4.0", label: "CC BY 4.0" },
  { id: "CC-BY-SA-4.0", label: "CC BY-SA 4.0" },
  { id: "CC-BY-NC-4.0", label: "CC BY-NC 4.0" },
  { id: "CC0-1.0", label: "CC0 1.0" },
];

const ALL_RIGHTS_RESERVED = "all-rights-reserved";

export function LicensePicker({
  value,
  onChange,
}: {
  value: string;
  /** Resolves when the id is saved; rejects when it is not, and the picker shows the saved id again. */
  onChange: (id: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [id, setId] = useSyncedState(value);
  const [wantsOther, setWantsOther] = useState(false);
  const listed = id === ALL_RIGHTS_RESERVED || COMMON_LICENSES.some(license => license.id === id);
  const showOther = wantsOther || !listed;

  function change(next: string) {
    setId(next);
    onChange(next).catch(() => {
      setId(value);
      setWantsOther(false);
    });
  }

  return (
    <div className="space-y-3">
      <Select
        label={t("License")}
        className="w-full sm:w-72"
        value={showOther ? OTHER : id}
        onChange={next => {
          if (next === OTHER) {
            setWantsOther(true);
            return;
          }
          setWantsOther(false);
          if (next !== id) change(next);
        }}
        options={[
          { value: ALL_RIGHTS_RESERVED, label: t("All rights reserved") },
          ...COMMON_LICENSES.map(license => ({ value: license.id, label: license.label })),
          { value: OTHER, label: t("Other") },
        ]}
      />
      {showOther ? (
        <div className="sm:w-72">
          <TextField
            label={t("Other license")}
            value={id}
            onChange={change}
          />
        </div>
      ) : null}
    </div>
  );
}
