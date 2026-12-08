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
