export const openAIResponsesEndpoint = "https://api.openai.com/v1/responses";
export const openRouterResponsesEndpoint =
  "https://openrouter.ai/api/v1/responses";

export type ResponsesProvider = Readonly<{
  endpoint: URL;
  apiKey: string;
  modelPrefix: string;
}>;

export function configuredResponsesProvider(
  env: Readonly<Record<string, string | undefined>>,
): ResponsesProvider | null {
  const routerKey = env["OPEN_ROUTER_KEY"]?.trim();
  if (routerKey) {
    return {
      endpoint: new URL(openRouterResponsesEndpoint),
      apiKey: routerKey,
      modelPrefix: "openai/",
    };
  }

  const openAIKey = env["OPENAI_API_KEY"]?.trim();
  return openAIKey
    ? {
        endpoint: new URL(openAIResponsesEndpoint),
        apiKey: openAIKey,
        modelPrefix: "",
      }
    : null;
}
