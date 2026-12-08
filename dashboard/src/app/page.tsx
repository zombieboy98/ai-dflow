import { GameFrame } from "./game-frame";
import { TaskBoard } from "./task-board";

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

function getIssueForm(): string | null {
  const value = process.env["GITHUB_REPOSITORY_URL"];
  if (!value) {
    return null;
  }

  const url = new URL(value);
  if (
    url.origin !== "https://github.com" ||
    url.username ||
    url.password ||
    !/^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname)
  ) {
    throw new Error("GITHUB_REPOSITORY_URL must point to a GitHub repository");
  }

  return new URL(
    `${url.pathname.replace(/\/$/, "")}/issues/new?template=change.yml`,
    url,
  ).href;
}

export default function Home() {
  const gameOrigin = getGameOrigin();
  const issueForm = getIssueForm();

  return (
    <main className="shell">
      <header className="intro">
        <h1>AI Delivery Flow</h1>
        <p>
          Play a grid puzzle and follow a software change from GitHub issue to
          production.
        </p>
      </header>
      <div className="workspace">
        <section aria-label="Pocket Courier" className="panel game-panel">
          <div className="game-toolbar">
            <div>
              <span className="release-label">Game build</span>
              <strong>Local development</strong>
            </div>
            {issueForm ? (
              <a className="button" href={issueForm}>
                Suggest a change
              </a>
            ) : (
              <div className="suggestion">
                <button
                  className="button"
                  type="button"
                  disabled
                  aria-describedby="suggestion-note"
                >
                  Suggest a change
                </button>
                <small id="suggestion-note">
                  Requires a connected GitHub repository.
                </small>
              </div>
            )}
          </div>
          <GameFrame gameOrigin={gameOrigin} />
        </section>
        <TaskBoard />
      </div>
    </main>
  );
}
