"use client";

import {
  decodeSave,
  defaultSave,
  parseGameMessage,
  SAVE_KEY,
  type DashboardMessage,
} from "@ai-dflow/contracts/save";
import { useEffect, useRef, useSyncExternalStore } from "react";

const subscribe = () => () => undefined;
const getOrigin = () => window.location.origin;
const getServerOrigin = () => null;

export function GameFrame({ gameOrigin }: Readonly<{ gameOrigin: string }>) {
  const frame = useRef<HTMLIFrameElement>(null);
  const dashboardOrigin = useSyncExternalStore(
    subscribe,
    getOrigin,
    getServerOrigin,
  );

  useEffect(() => {
    if (!dashboardOrigin || gameOrigin === dashboardOrigin) {
      return;
    }

    function sendSave() {
      let message: DashboardMessage;
      try {
        const save =
          decodeSave(window.localStorage.getItem(SAVE_KEY)) ?? defaultSave;
        message = { type: "courier:save-ready", save };
      } catch {
        message = { type: "courier:save-unavailable" };
      }
      frame.current?.contentWindow?.postMessage(message, gameOrigin);
    }

    function receive(event: MessageEvent<unknown>) {
      if (
        event.origin !== gameOrigin ||
        event.source !== frame.current?.contentWindow
      ) {
        return;
      }
      const message = parseGameMessage(event.data);

      if (message?.type === "courier:load-save") {
        sendSave();
      } else if (message?.type === "courier:write-save") {
        try {
          window.localStorage.setItem(SAVE_KEY, JSON.stringify(message.save));
        } catch {
          return;
        }
      }
    }

    window.addEventListener("message", receive);
    sendSave();
    return () => window.removeEventListener("message", receive);
  }, [dashboardOrigin, gameOrigin]);

  if (!dashboardOrigin) {
    return <div className="game-frame" />;
  }

  if (gameOrigin === dashboardOrigin) {
    return <p role="status">Pocket Courier needs a separate game origin.</p>;
  }

  return (
    <iframe
      className="game-frame"
      ref={frame}
      src={gameOrigin}
      referrerPolicy="strict-origin"
      sandbox="allow-scripts allow-same-origin"
      title="Play Pocket Courier"
    />
  );
}
