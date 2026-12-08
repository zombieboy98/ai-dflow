import { rulesIntakeAgent, type IntakeAgent } from "@ai-dflow/agents/intake";
import { createResponsesIntakeAgent } from "@ai-dflow/agents/responses-intake";

const openAIEndpoint = "https://api.openai.com/v1/responses";
const intakeModel = "gpt-5.4-mini";

export function intakeAgent(): IntakeAgent {
  const target = process.env["INTAKE_RESPONSES_URL"]?.trim();
  const openAIKey = process.env["OPENAI_API_KEY"]?.trim();
  if (!openAIKey && !target && process.env["NODE_ENV"] !== "production") {
    return rulesIntakeAgent;
  }

  const endpoint = new URL(target || openAIEndpoint);
  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash
  ) {
    throw new Error("INTAKE_RESPONSES_URL must be an HTTPS Responses endpoint");
  }
  const usesOpenAI = endpoint.origin === "https://api.openai.com";
  const apiKey = usesOpenAI ? openAIKey : process.env["INTAKE_API_KEY"]?.trim();
  if (usesOpenAI && !apiKey)
    throw new Error("Set OPENAI_API_KEY to enable OpenAI intake");
  return createResponsesIntakeAgent({
    endpoint,
    model: intakeModel,
    ...(apiKey ? { apiKey } : {}),
  });
}
