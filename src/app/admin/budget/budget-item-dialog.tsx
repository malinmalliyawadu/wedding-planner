"use client";

import { useId, useState, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { DeleteButton } from "@/components/delete-button";
import { Dialog } from "@/components/dialog";
import { Field, IconButton, inputClass } from "@/components/ui";
import type { BudgetItem, BudgetOption } from "@/lib/budget";
import { centsToInput, formatCentsWhole } from "@/lib/money";
import {
  createBudgetItem,
  createItemOption,
  deleteItemOption,
  updateBudgetItem,
  updateItemOption,
} from "./actions";

export function BudgetItemDialog({
  item,
  trigger,
  categories,
  names,
}: {
  item?: BudgetItem;
  trigger?: ReactNode;
  /** The categories already in use, offered as you type one. */
  categories: string[];
  names: { a: string; b: string };
}) {
  const [open, setOpen] = useState(false);
  const editing = item !== undefined;

  return (
    <>
      {trigger ? (
        <span onClick={() => setOpen(true)}>{trigger}</span>
      ) : (
        <IconButton
          label={`Edit ${item?.name ?? "item"}`}
          onClick={() => setOpen(true)}
        >
          <Pencil size={15} aria-hidden />
        </IconButton>
      )}

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Edit ${item.name}` : "Add budget item"}
      >
        <ActionForm
          action={editing ? updateBudgetItem : createBudgetItem}
          onSuccess={() => setOpen(false)}
          submitLabel={editing ? "Save changes" : "Add item"}
        >
          {editing && <input type="hidden" name="id" value={item.id} />}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Name">
              <input
                name="name"
                defaultValue={item?.name}
                className={inputClass}
                required
                autoFocus
              />
            </Field>
            <CategoryField initial={item?.category ?? ""} categories={categories} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Fixed cost" hint="Whatever the numbers">
              <input
                name="fixedCost"
                inputMode="decimal"
                defaultValue={centsToInput(item?.fixedCostCents ?? 0)}
                className={inputClass}
              />
            </Field>
            <Field label="Per adult">
              <input
                name="perHeadCost"
                inputMode="decimal"
                defaultValue={centsToInput(item?.perHeadCostCents ?? 0)}
                className={inputClass}
              />
            </Field>
            <Field label="Per child" hint="Blank = adult rate">
              <input
                name="perChildCost"
                inputMode="decimal"
                defaultValue={centsToInput(item?.perChildCostCents ?? null)}
                className={inputClass}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PriorityPicker name="priorityA" who={names.a} initial={item?.priorityA ?? 3} />
            <PriorityPicker name="priorityB" who={names.b} initial={item?.priorityB ?? 3} />
          </div>

          <Field label="Notes">
            <textarea
              name="notes"
              defaultValue={item?.notes ?? ""}
              rows={2}
              className={inputClass}
            />
          </Field>
        </ActionForm>

        {editing && <TierEditor item={item} />}
      </Dialog>
    </>
  );
}

/** Tiers for an item, managed inside the item dialog. */
/**
 * The category, typed but offered from the ones already in use. A typo
 * used to start a new group without a word - "Food and drink" beside
 * "Food & drink" - so a name matching an existing one in all but case
 * takes that one's spelling, and a genuinely new one says so.
 */
function CategoryField({ initial, categories }: { initial: string; categories: string[] }) {
  const [value, setValue] = useState(initial);
  const listId = useId();
  const typed = value.trim();
  const existing = categories.find((c) => c.toLowerCase() === typed.toLowerCase());
  return (
    <Field label="Category">
      <input
        name="category"
        list={listId}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => {
          if (existing && existing !== typed) setValue(existing);
        }}
        placeholder="e.g. Food & drink"
        autoComplete="off"
        className={inputClass}
        required
      />
      <datalist id={listId}>
        {categories.map((category) => (
          <option key={category} value={category} />
        ))}
      </datalist>
      {typed !== "" && !existing && categories.length > 0 && (
        <span className="mt-1 block text-xs text-brass">A new category.</span>
      )}
    </Field>
  );
}

const PRIORITY_WORDS = ["Could lose it", "Nice to have", "Want it", "Really want it", "Essential"];

/**
 * How much one of you wants a line, as five steps rather than a number
 * box: a spinner for a 1-5 scale invited typing 7, and "Priority A" made
 * you remember which of you was A. Radios underneath, so it posts like
 * the field it replaced and the arrow keys move along it.
 */
function PriorityPicker({ name, who, initial }: { name: string; who: string; initial: number }) {
  const [value, setValue] = useState(initial);
  const legendId = useId();
  return (
    <fieldset aria-labelledby={legendId}>
      <legend id={legendId} className="mb-1.5 block text-xs font-semibold tracking-wide text-ink-soft">
        How much {who} wants it
      </legend>
      <div className="grid grid-cols-5 overflow-hidden rounded-md border border-hairline-strong bg-card">
        {[1, 2, 3, 4, 5].map((step) => (
          <label
            key={step}
            className={`relative flex min-h-9 cursor-pointer items-center justify-center text-sm transition-colors duration-150 not-first:border-l not-first:border-hairline pointer-coarse:min-h-11 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-brass ${
              step === value ? "bg-ink font-semibold text-paper" : "text-ink-soft hover:bg-paper"
            }`}
          >
            <input
              type="radio"
              name={name}
              value={step}
              checked={step === value}
              onChange={() => setValue(step)}
              className="sr-only"
              aria-label={`${step}: ${PRIORITY_WORDS[step - 1]}`}
            />
            <span className="figures" aria-hidden>
              {step}
            </span>
          </label>
        ))}
      </div>
      <span className="mt-1 block text-xs text-ink-faint" aria-hidden>
        {PRIORITY_WORDS[value - 1]}
      </span>
    </fieldset>
  );
}

function TierEditor({ item }: { item: BudgetItem }) {
  const [adding, setAdding] = useState(false);
  const sorted = [...item.options].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <section className="mt-6 border-t border-hairline pt-5">
      <div className="flex items-center justify-between">
        <h3 className="eyebrow text-brass">Tiers</h3>
        <button
          onClick={() => setAdding((v) => !v)}
          className="inline-flex items-center gap-1 text-xs text-ink-soft hover:text-ink"
        >
          <Plus size={12} aria-hidden />
          Add tier
        </button>
      </div>

      {sorted.length === 0 && !adding && (
        <p className="mt-2 text-xs text-ink-faint">
          No tiers. Add two or more to get a slider on this row.
        </p>
      )}

      <ul className="mt-3 space-y-1.5">
        {sorted.map((option) => (
          <TierRow key={option.id} item={item} option={option} />
        ))}
      </ul>

      {adding && (
        <div className="mt-3 rounded-md border border-hairline bg-paper/60 p-3">
          <TierForm
            item={item}
            sortOrder={sorted.length}
            onDone={() => setAdding(false)}
          />
        </div>
      )}
    </section>
  );
}

function TierRow({ item, option }: { item: BudgetItem; option: BudgetOption }) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <li className="rounded-md border border-hairline bg-paper/60 p-3">
        <TierForm
          item={item}
          option={option}
          sortOrder={option.sortOrder}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-brass-tint/40">
      <span className="min-w-0 flex-1 truncate">{option.label}</span>
      <span className="figures text-xs text-ink-soft">
        {formatCentsWhole(option.fixedCostCents)}
        {option.perHeadCostCents > 0 && (
          <span className="text-ink-faint">
            {" + "}
            {formatCentsWhole(option.perHeadCostCents)}/head
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 row-actions">
        <button
          onClick={() => setEditing(true)}
          aria-label={`Edit tier ${option.label}`}
          className="rounded-md p-1 text-ink-faint hover:bg-brass-tint hover:text-ink"
        >
          <Pencil size={13} aria-hidden />
        </button>
        <DeleteButton
          action={deleteItemOption.bind(null, option.id)}
          label={`Delete tier ${option.label}`}
        />
      </span>
    </li>
  );
}

function TierForm({
  item,
  option,
  sortOrder,
  onDone,
}: {
  item: BudgetItem;
  option?: BudgetOption;
  sortOrder: number;
  onDone: () => void;
}) {
  return (
    <ActionForm
      action={option ? updateItemOption : createItemOption}
      onSuccess={onDone}
      submitLabel={option ? "Save tier" : "Add tier"}
    >
      {option && <input type="hidden" name="id" value={option.id} />}
      <input type="hidden" name="budgetItemId" value={item.id} />
      <input type="hidden" name="sortOrder" value={sortOrder} />
      <Field label="Label">
        <input
          name="label"
          defaultValue={option?.label}
          placeholder="e.g. Full day + second shooter"
          className={inputClass}
          required
          autoFocus
        />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Fixed">
          <input
            name="fixedCost"
            inputMode="decimal"
            defaultValue={centsToInput(option?.fixedCostCents ?? 0)}
            className={inputClass}
          />
        </Field>
        <Field label="Per adult">
          <input
            name="perHeadCost"
            inputMode="decimal"
            defaultValue={centsToInput(option?.perHeadCostCents ?? 0)}
            className={inputClass}
          />
        </Field>
        <Field label="Per child">
          <input
            name="perChildCost"
            inputMode="decimal"
            defaultValue={centsToInput(option?.perChildCostCents ?? null)}
            className={inputClass}
          />
        </Field>
      </div>
    </ActionForm>
  );
}
