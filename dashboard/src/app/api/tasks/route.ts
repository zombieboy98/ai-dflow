import { demoTasks } from "../../demo-data";
import { listTaskBoardEntries } from "../../../services/task-board-service";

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

  try {
    return Response.json(
      { mode: "live", tasks: await listTaskBoardEntries() },
      { headers },
    );
  } catch {
    return Response.json(null, { headers, status: 503 });
  }
}
