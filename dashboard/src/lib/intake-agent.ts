import { rulesIntakeAgent, type IntakeAgent } from "@ai-dflow/agents/intake";
import { createResponsesIntakeAgent } from "@ai-dflow/agents/responses-intake";
import {
  configuredResponsesProvider,
  openAIResponsesEndpoint,
  openRouterResponsesEndpoint,
} from "@ai-dflow/agents/responses-provider";

const intakeModel = "gpt-5.4-mini";

export function intakeAgent(): IntakeAgent {
  const target = process.env["INTAKE_RESPONSES_URL"]?.trim();
  if (!target) {
    const provider = configuredResponsesProvider(process.env);
    if (provider) {
      return createResponsesIntakeAgent({
        endpoint: provider.endpoint,
        apiKey: provider.apiKey,
        model: provider.modelPrefix + intakeModel,
      });
    }
    if (process.env["NODE_ENV"] !== "production") return rulesIntakeAgent;
    throw new Error(
      "Set OPEN_ROUTER_KEY or OPENAI_API_KEY to enable AI intake",
    );
  }

  const endpoint = new URL(target);
  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash
  ) {
    throw new Error("INTAKE_RESPONSES_URL must be an HTTPS Responses endpoint");
  }
  const usesOpenAI =
    endpoint.origin === new URL(openAIResponsesEndpoint).origin;
  const usesRouter =
    endpoint.origin === new URL(openRouterResponsesEndpoint).origin;
  const apiKey = (
    usesOpenAI
      ? process.env["OPENAI_API_KEY"]
      : usesRouter
        ? process.env["OPEN_ROUTER_KEY"]
        : process.env["INTAKE_API_KEY"]
  )?.trim();
  if ((usesOpenAI || usesRouter) && !apiKey)
    throw new Error("The selected intake provider requires an API key");
  return createResponsesIntakeAgent({
    endpoint,
    model: usesRouter ? "openai/" + intakeModel : intakeModel,
    ...(apiKey ? { apiKey } : {}),
  });
}
