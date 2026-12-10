"use client";

import { useEffect, useState } from "react";

interface GoalSummary {
  status: string;
}

/**
 * Tracks whether the user has at least one active goal, updating reactively
 * via the `/api/goals/stream` SSE endpoint.
 */
export function useHasActiveGoals(): {
  hasActiveGoals: boolean;
  isLoading: boolean;
} {
  const [hasActiveGoals, setHasActiveGoals] = useState(true);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function refresh() {
      try {
        const res = await fetch("/api/goals");
        if (!res.ok) return;
        const data = (await res.json()) as { goals?: GoalSummary[] };
        if (active && Array.isArray(data.goals)) {
          setHasActiveGoals(data.goals.some((g) => g.status === "active"));
        }
      } catch {
        // Ignore transient network errors.
      } finally {
        if (active) setIsLoading(false);
      }
    }

    refresh();

    let source: EventSource | undefined;
    try {
      source = new EventSource("/api/goals/stream");
      source.addEventListener("goals", refresh);
    } catch {
      // EventSource not available.
    }

    return () => {
      active = false;
      source?.close();
    };
  }, []);

  return { hasActiveGoals, isLoading };
}
