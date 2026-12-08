import Link from "next/link";
import { DeliveryDashboard } from "./delivery-dashboard";
import { GameFrame } from "./game-frame";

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
      <DeliveryDashboard>
        <section aria-label="Pocket Courier" className="panel game-panel">
          <div className="game-toolbar">
            <div>
              <span className="release-label">Game build</span>
              <strong>Local development</strong>
            </div>
          </div>
          <GameFrame gameOrigin={gameOrigin} />
        </section>
      </DeliveryDashboard>
    </main>
  );
}
