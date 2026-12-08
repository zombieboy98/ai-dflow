import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { listTaskBoardEntries } from "../services/task-board-service";
import { demoTasks } from "./demo-data";
import { GameFrame } from "./game-frame";
import { SuggestChange } from "./suggest-change";
import { TaskBoard } from "./task-board";
import { TaskDetailsProvider } from "./task-details-dialog";

function getGameOrigin(): string {
  const url = new URL(process.env["GAME_ORIGIN"] ?? "http://127.0.0.1:5173");

  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(url.hostname)
    )
  ) {
    throw new Error("GAME_ORIGIN must use HTTPS outside local development");
  }

  return url.origin;
}

export default function Home() {
  const gameOrigin = getGameOrigin();

  return (
    <main className="shell">
      <header className="intro">
        <h1>AI Delivery Flow</h1>
        <p>
          Play a grid puzzle and follow a software change from GitHub issue to
          production.
        </p>
        <p>
          <Link href="/engineer">Engineer sign-in</Link>
        </p>
      </header>
      <TaskDetailsProvider>
        <SuggestChange />
        <div className="workspace">
          <section aria-label="Pocket Courier" className="panel game-panel">
            <div className="game-toolbar">
              <div>
                <span className="release-label">Game build</span>
                <strong>Local development</strong>
              </div>
            </div>
            <GameFrame gameOrigin={gameOrigin} />
          </section>
          <Suspense fallback={<TaskBoard tasks={[]} mode="loading" />}>
            <TaskBoardSection />
          </Suspense>
        </div>
      </TaskDetailsProvider>
    </main>
  );
}

async function TaskBoardSection() {
  await connection();
  if (
    !process.env["DATABASE_URL"] &&
    process.env["NODE_ENV"] !== "production"
  ) {
    return (
      <TaskBoard
        tasks={demoTasks.map(({ id, title, stage, readiness }) => ({
          id,
          title,
          stage,
          readiness,
        }))}
        mode="demo"
      />
    );
  }
  const tasks = await listTaskBoardEntries().catch(() => null);
  return (
    <TaskBoard tasks={tasks ?? []} mode={tasks ? "live" : "unavailable"} />
  );
}
