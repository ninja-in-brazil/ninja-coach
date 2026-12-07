"use client";

import Link from "next/link";

import { useHasActiveGoals } from "@/lib/goals/use-has-active-goals";

const DAILY_DISABLED_TITLE =
  "Create at least one active goal in a weekly check-in first";

export function NavLinks() {
  const { hasActiveGoals, isLoading } = useHasActiveGoals();
  const dailyDisabled = !isLoading && !hasActiveGoals;

  return (
    <nav className="flex shrink-0 items-center gap-2">
      <Link
        href="/new"
        className="rounded-xl bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
      >
        New chat
      </Link>
      {dailyDisabled ? (
        <button
          type="button"
          disabled
          title={DAILY_DISABLED_TITLE}
          className="cursor-not-allowed rounded-xl border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-400 opacity-60 dark:border-zinc-800 dark:text-zinc-500"
        >
          Daily
        </button>
      ) : (
        <Link
          href="/daily-checkin"
          className="rounded-xl border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          Daily
        </Link>
      )}
      <Link
        href="/weekly-checkin"
        className="rounded-xl border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      >
        Weekly
      </Link>
    </nav>
  );
}
