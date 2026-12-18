"use client";

import { useActionState } from "react";
import { Check } from "lucide-react";
import { DatePicker } from "@/components/date-picker";
import { Button, Field, MoneyInput, inputClass } from "@/components/ui";
import { idleResult } from "@/lib/action-result";
import { centsToInput } from "@/lib/money";
import type { Settings } from "@/lib/queries";
import { updateSettings } from "./actions";

export function SettingsForm({ settings }: { settings: Settings }) {
  const [state, formAction, pending] = useActionState(
    updateSettings,
    idleResult,
  );

  return (
    <form action={formAction} className="space-y-9">
      <fieldset className="space-y-4">
        <legend className="eyebrow mb-4 w-full border-b border-hairline pb-2 text-brass">The two of you</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Name" hint="Side A, shown in sage">
            <input
              name="partnerAName"
              defaultValue={settings.partnerAName}
              className={inputClass}
              required
            />
          </Field>
          <Field label="Name" hint="Side B, shown in rose">
            <input
              name="partnerBName"
              defaultValue={settings.partnerBName}
              className={inputClass}
              required
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="eyebrow mb-4 w-full border-b border-hairline pb-2 text-brass">The day</legend>
        <Field
          label="Wedding date"
          hint="Everything counts backwards from here"
        >
          <DatePicker
            name="weddingDate"
            defaultValue={settings.weddingDate ?? ""}
            placeholder="Not set yet"
          />
        </Field>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="eyebrow mb-4 w-full border-b border-hairline pb-2 text-brass">Saving</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Monthly contribution" hint="What you put aside">
            <MoneyInput
              name="monthlyContribution"
              defaultValue={centsToInput(settings.monthlyContributionCents)}
            />
          </Field>
          <Field
            label="Day of the month"
            hint="Short months fall back to the last day"
          >
            <input
              type="number"
              name="contributionDayOfMonth"
              min={1}
              max={31}
              defaultValue={settings.contributionDayOfMonth}
              className={inputClass}
              required
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="eyebrow mb-4 w-full border-b border-hairline pb-2 text-brass">Bringing a caterer</legend>
        <p className="text-xs leading-relaxed text-ink-soft">
          What an outside caterer charges. Venues that quote no per-head rate
          of their own are priced with this, so a dry hall and an all-in
          homestead can be compared on the same bill instead of one of them
          appearing to serve dinner for nothing.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Per adult" hint="A plausible figure until you have a quote">
            <MoneyInput
              name="cateringPerHead"
              defaultValue={centsToInput(settings.cateringPerHeadCents)}
              placeholder="145"
            />
          </Field>
          <Field label="Per child" hint="Blank charges them as adults">
            <MoneyInput
              name="cateringPerChild"
              defaultValue={centsToInput(settings.cateringPerChildCents)}
              placeholder="70"
            />
          </Field>
        </div>
      </fieldset>

      {state.status === "error" && (
        <p role="alert" className="text-sm text-madder">
          {state.message}
        </p>
      )}

      <div className="flex items-center justify-end gap-3 border-t border-hairline pt-5">
        {state.status === "success" && (
          <span
            aria-live="polite"
            className="inline-flex items-center gap-1.5 text-xs text-fern"
          >
            <Check size={14} aria-hidden />
            Saved
          </span>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save settings"}
        </Button>
      </div>
    </form>
  );
}
