import { applyGoalOps } from "@/lib/goals";
import { listOpenGoals } from "@/lib/db/queries";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(listOpenGoals());
}

export async function POST(request: Request) {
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

  const [created] = applyGoalOps([{ op: "create", title }]);
  if (!created) {
    return Response.json({ error: "Goal already exists" }, { status: 409 });
  }

  return Response.json(created, { status: 201 });
}