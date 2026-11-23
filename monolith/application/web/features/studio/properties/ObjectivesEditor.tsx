"use client";

import { useSyncedState } from "../useSyncedState";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/antd";
import { Plus, Trash2 } from "lucide-react";
import { TextField } from "../editors/fields";

export function ObjectivesEditor({
  objectives,
  onChange,
}: {
  objectives: string[];
  onChange: (objectives: string[]) => void;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useSyncedState(objectives);

  function publish(next: string[]) {
    const cleaned = next.map(item => item.trim()).filter(Boolean);
    onChange(cleaned);
  }

  return (
    <div className="space-y-2">
      <span className="block text-sm font-label text-foreground">
        {t("Learning objectives")}
      </span>
      <ul className="space-y-2">
        {items.map((objective, index) => (
          <li key={index} className="flex items-end gap-1">
            <div className="flex-1">
              <TextField
                label={t("Objective {{index}}", { index: index + 1 })}
                value={objective}
                allowEmpty
                onChange={value => {
                  const next = items.map((item, itemIndex) =>
                    itemIndex === index ? value : item,
                  );
                  setItems(next);
                  publish(next);
                }}
              />
            </div>
            <Button
              type="text"
              danger
              aria-label={t("Remove objective {{index}}", { index: index + 1 })}
              icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
              onClick={() => {
                const next = items.filter((_, itemIndex) => itemIndex !== index);
                setItems(next);
                publish(next);
              }}
            />
          </li>
        ))}
      </ul>
      <Button
        size="small"
        icon={<Plus className="h-4 w-4" aria-hidden="true" />}
        onClick={() => setItems([...items, ""])}
      >
        {t("Add objective")}
      </Button>
    </div>
  );
}
