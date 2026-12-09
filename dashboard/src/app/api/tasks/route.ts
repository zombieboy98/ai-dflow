import { demoTasks } from "../../demo-data";
import { listTaskBoardEntries } from "../../../services/task-board-service";
import { DeliveryDatabaseError } from "../../../services/postgres";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  if (
    !process.env["DATABASE_URL"] &&
    process.env["NODE_ENV"] !== "production"
  ) {
    const tasks = demoTasks.map(({ id, title, stage, readiness }) => ({
      id,
      title,
      stage,
      readiness,
    }));
    return Response.json({ mode: "demo", tasks }, { headers });
  }

  const startedAt = Date.now();
  try {
    return Response.json(
      { mode: "live", tasks: await listTaskBoardEntries() },
      { headers },
    );
  } catch (error) {
    const requestId = crypto.randomUUID();
    console.error("Taskboard database read failed", {
      requestId,
      code:
        error instanceof DeliveryDatabaseError
          ? (error.code ?? "DATABASE_READ_ERROR")
          : "UNEXPECTED_ERROR",
      durationMs: Date.now() - startedAt,
    });
    return Response.json(
      { error: "taskboard-unavailable", requestId },
      { headers, status: 503 },
    );
  }
}
