"use client";

import type { Goal } from "@/lib/db/schema";
import { useEffect, useState } from "react";

export function GoalsSidebar() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  useEffect(() => {
    let active = true;
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    function apply(data: Goal[]) {
      if (!active) return;
      setGoals(data);
      setLoading(false);
    }

    function load() {
      fetch("/api/goals")
        .then((res) => (res.ok ? res.json() : []))
        .then(apply)
        .catch(() => {
          if (active) setLoading(false);
        });
    }

    load();

    function connect() {
      source?.close();
      source = new EventSource("/api/goals/stream");
      source.addEventListener("goals", (event) => {
        try {
          apply(JSON.parse(event.data));
        } catch {
          // ignore malformed payloads
        }
      });
      source.addEventListener("error", () => {
        source?.close();
        if (active) {
          retry = setTimeout(connect, 3000);
        }
      });
    }

    connect();

    return () => {
      active = false;
      source?.close();
      if (retry) clearTimeout(retry);
    };
  }, []);

  async function handleAdd() {
    const title = newTitle.trim();
    if (!title) {
      setAdding(false);
      setNewTitle("");
      return;
    }

    setAdding(false);
    setNewTitle("");

    try {
      const res = await fetch("/api/goals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        const created: Goal = await res.json();
        setGoals((prev) =>
          prev.some((g) => g.id === created.id) ? prev : [...prev, created],
        );
      }
    } catch {
      // SSE stream will reconcile state
    }
  }

  async function handleEditSave(goal: Goal) {
    const title = editTitle.trim();
    setEditingId(null);
    if (!title || title === goal.title) return;

    setGoals((prev) =>
      prev.map((g) => (g.id === goal.id ? { ...g, title } : g)),
    );

    try {
      await fetch(`/api/goals/${goal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
    } catch {
      // SSE stream will reconcile state
    }
  }

  async function handleDelete(id: string) {
    setGoals((prev) => prev.filter((g) => g.id !== id));
    try {
      await fetch(`/api/goals/${id}`, { method: "DELETE" });
    } catch {
      // SSE stream will reconcile state
    }
  }

  return (
    <div className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-tight">Goals</h2>
        <button
          type="button"
          onClick={() => {
            setAdding(true);
            setEditingId(null);
          }}
          aria-label="Add goal"
          className="flex size-5 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          +
        </button>
      </div>
      {loading ? (
        <p className="mt-3 text-xs text-zinc-400 dark:text-zinc-500">
          Loading…
        </p>
      ) : goals.length === 0 && !adding ? (
        <p className="mt-3 text-xs leading-5 text-zinc-500 dark:text-zinc-400">
          No goals yet — add one or ask your coach.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {goals.map((goal) => (
            <li
              key={goal.id}
              className="group flex items-start justify-between gap-2"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <span
                  className={`mt-1.5 size-1.5 shrink-0 rounded-full ${
                    goal.status === "completed"
                      ? "bg-zinc-400 dark:bg-zinc-600"
                      : "bg-emerald-500"
                  }`}
                />
                {editingId === goal.id ? (
                  <input
                    type="text"
                    autoFocus
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleEditSave(goal);
                      } else if (e.key === "Escape") {
                        setEditingId(null);
                      }
                    }}
                    onBlur={() => setEditingId(null)}
                    className="w-full rounded bg-zinc-100 px-1.5 py-0.5 text-xs leading-5 text-zinc-900 outline-none ring-1 ring-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(goal.id);
                      setEditTitle(goal.title);
                      setAdding(false);
                    }}
                    className="min-w-0 flex-1 text-left text-xs leading-5 text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-zinc-100"
                  >
                    {goal.title}
                  </button>
                )}
              </div>
              {editingId !== goal.id && (
                <button
                  type="button"
                  onClick={() => handleDelete(goal.id)}
                  aria-label={`Remove ${goal.title}`}
                  className="mt-0.5 shrink-0 rounded px-1 text-xs leading-4 text-zinc-400 opacity-0 transition-opacity hover:text-zinc-700 focus:opacity-100 group-hover:opacity-100 dark:text-zinc-500 dark:hover:text-zinc-200"
                >
                  ×
                </button>
              )}
            </li>
          ))}
          {adding && (
            <li className="flex items-start gap-2">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500/50" />
              <input
                type="text"
                autoFocus
                placeholder="New goal…"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAdd();
                  } else if (e.key === "Escape") {
                    setAdding(false);
                    setNewTitle("");
                  }
                }}
                onBlur={() => {
                  if (!newTitle.trim()) {
                    setAdding(false);
                    setNewTitle("");
                  }
                }}
                className="w-full rounded bg-zinc-100 px-1.5 py-0.5 text-xs leading-5 text-zinc-900 placeholder:text-zinc-400 outline-none ring-1 ring-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:ring-zinc-700"
              />
            </li>
          )}
        </ul>
      )}
    </div>
  );
}