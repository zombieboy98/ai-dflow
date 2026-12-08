"use client";

import { useCallback, useState, type ReactNode } from "react";
import { SuggestChange } from "./suggest-change";
import { TaskBoard } from "./task-board";
import { TaskDetailsProvider } from "./task-details-dialog";

export function DeliveryDashboard({
  children,
}: Readonly<{ children: ReactNode }>) {
  const [boardVersion, setBoardVersion] = useState(0);
  const refreshTaskBoard = useCallback(
    () => setBoardVersion((version) => version + 1),
    [],
  );

  return (
    <TaskDetailsProvider>
      <SuggestChange onTaskBoardChange={refreshTaskBoard} />
      <div className="workspace">
        {children}
        <TaskBoard version={boardVersion} onRetry={refreshTaskBoard} />
      </div>
    </TaskDetailsProvider>
  );
}
