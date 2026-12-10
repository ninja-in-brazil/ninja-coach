import { applyGoalOps } from "@/lib/goals";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const title =
    typeof (body as { title?: unknown })?.title === "string"
      ? (body as { title: string }).title.trim()
      : "";

  if (!title) {
    return Response.json({ error: "Title is required" }, { status: 400 });
  }

  const [updated] = applyGoalOps([{ op: "update", id, title }]);
  if (!updated) {
    return Response.json({ error: "Goal not found" }, { status: 404 });
  }

  return Response.json(updated);
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  applyGoalOps([{ op: "delete", id }]);
  return Response.json({ ok: true });
}
