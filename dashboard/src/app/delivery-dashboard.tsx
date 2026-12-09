"use client";

import { useCallback, useState, type ReactNode } from "react";
import { SuggestChange } from "./suggest-change";
import { TaskBoard } from "./task-board";
import { TaskDetailsProvider } from "./task-details-dialog";

export function DeliveryDashboard({
  children,
  canResetTestData,
  engineer,
}: Readonly<{
  children: ReactNode;
  canResetTestData: boolean;
  engineer: boolean;
}>) {
  const [boardVersion, setBoardVersion] = useState(0);
  const [resetVersion, setResetVersion] = useState(0);
  const refreshTaskBoard = useCallback(
    () => setBoardVersion((version) => version + 1),
    [],
  );

  function onReset() {
    setResetVersion((version) => version + 1);
    refreshTaskBoard();
  }

  return (
    <TaskDetailsProvider>
      <SuggestChange
        key={resetVersion}
        engineer={engineer}
        onTaskBoardChange={refreshTaskBoard}
      />
      <div className="workspace">
        {children}
        <TaskBoard
          version={boardVersion}
          onRetry={refreshTaskBoard}
          canResetTestData={canResetTestData}
          onReset={onReset}
        />
      </div>
    </TaskDetailsProvider>
  );
}
