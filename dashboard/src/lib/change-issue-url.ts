import {
  changeRequestKinds,
  type ChangeRequest,
} from "@ai-dflow/contracts/intake";

export function getGitHubRepository(): URL | null {
  const value = process.env["GITHUB_REPOSITORY_URL"];
  if (!value) {
    return null;
  }

  const repository = new URL(value);
  if (
    repository.origin !== "https://github.com" ||
    repository.username ||
    repository.password ||
    !/^\/[\w.-]+\/[\w.-]+\/?$/.test(repository.pathname)
  ) {
    throw new Error("GITHUB_REPOSITORY_URL must point to a GitHub repository");
  }

  return repository;
}

export function changeIssueUrl(request: ChangeRequest): string | null {
  const repository = getGitHubRepository();
  if (!repository) return null;
  const issue = new URL(
    `${repository.pathname.replace(/\/$/, "")}/issues/new`,
    repository,
  );
  issue.search = new URLSearchParams({
    template: "change.yml",
    title: `[Game] ${request.title}`,
    kind: changeRequestKinds[request.kind],
    proposal: request.proposal,
    acceptance: request.acceptance,
  }).toString();
  return issue.href;
}
