import { isTaskId } from "@ai-dflow/contracts/change-request";
import { demoTasks } from "../../../demo-data";
import { readTaskDetails } from "../../../../services/task-board-service";

const headers = { "Cache-Control": "no-store" };

export async function GET(
  _request: Request,
  { params }: Readonly<{ params: Promise<{ taskId: string }> }>,
) {
  const { taskId } = await params;
  try {
    const task =
      !process.env["DATABASE_URL"] && process.env["NODE_ENV"] !== "production"
        ? demoTasks.find(({ id }) => String(id) === taskId)
        : isTaskId(taskId)
          ? await readTaskDetails(taskId)
          : null;
    return Response.json(task ?? null, { headers, status: task ? 200 : 404 });
  } catch {
    return Response.json(null, { headers, status: 503 });
  }
}
