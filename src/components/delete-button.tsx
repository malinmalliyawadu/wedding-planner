"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Confirm } from "./confirm";
import { IconButton } from "./ui";

/** A row's delete: the bin icon, then the shared inline confirm. */
export function DeleteButton({
  action,
  label,
}: {
  action: () => Promise<void>;
  label: string;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <Confirm
      confirmLabel="Delete"
      pendingLabel="Deleting…"
      pending={pending}
      onConfirm={() => startTransition(async () => action())}
    >
      {(ask) => (
        <IconButton label={label} tone="danger" onClick={ask}>
          <Trash2 size={15} aria-hidden />
        </IconButton>
      )}
    </Confirm>
  );
}
