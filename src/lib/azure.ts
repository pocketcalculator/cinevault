import "server-only";
import { unstable_rethrow } from "next/navigation";
import { AppError } from "./errors";

export async function azureResponse(
  body: Record<string, unknown>,
  feature: string,
  signal = AbortSignal.timeout(30_000),
): Promise<unknown> {
  const endpoint = process.env.AZURE_OPENAI_ENDPOINT?.trim();
  const key = process.env.AZURE_OPENAI_API_KEY?.trim();
  const deployment = process.env.AZURE_OPENAI_DEPLOYMENT_NAME?.trim();
  if (!endpoint || !key || !deployment) {
    throw new AppError(
      `${feature} needs AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, and AZURE_OPENAI_DEPLOYMENT_NAME in .env.local. You can still search by title.`,
      503,
    );
  }
  let url: URL;
  try {
    url = new URL(endpoint);
    if (
      url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      ![".openai.azure.com", ".services.ai.azure.com"].some((suffix) => url.hostname.endsWith(suffix)) ||
      !/^\/openai\/v1\/?$/u.test(url.pathname)
    ) {
      throw new Error("Invalid endpoint");
    }
    url.pathname = "/openai/v1/responses";
  } catch {
    throw new AppError("AZURE_OPENAI_ENDPOINT must be your Azure OpenAI base URL ending in /openai/v1/.", 503);
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { "Content-Type": "application/json", "api-key": key },
      body: JSON.stringify({ ...body, model: deployment, store: false }),
    });
  } catch (error) {
    unstable_rethrow(error);
    throw new AppError(`Azure ${feature.toLowerCase()} could not be reached. Try again or use Find as film title in chat.`, 502);
  }
  if ([401, 403, 404].includes(response.status)) {
    throw new AppError(`Azure rejected the ${feature.toLowerCase()} configuration. Check the endpoint, key, and deployment name.`, 503);
  }
  if (response.status === 429) {
    throw new AppError(`Azure ${feature.toLowerCase()} is busy or its quota was reached. Try later or use Find as film title in chat.`, 429);
  }
  if (!response.ok) {
    if (response.status === 400) {
      const body = await response.json().catch(() => null);
      const codes = [body?.error?.code, body?.error?.innererror?.code];
      if (codes.some((code) => ["content_filter", "ContentFiltered", "ResponsibleAIPolicyViolation"].includes(code))) {
        const fallback = feature === "Chat"
          ? "Enter only the film title and select Find as film title or Check my catalog."
          : "Enter the film title and select Find as film title in chat.";
        throw new AppError(
          `Azure's content filters blocked this ${feature.toLowerCase()} request. Film titles can trigger false positives. ${fallback}`,
          422,
        );
      }
    }
    throw new AppError(`Azure ${feature.toLowerCase()} failed (HTTP ${response.status}). Try again or use Find as film title in chat.`, 502);
  }
  try {
    return await response.json();
  } catch {
    throw new AppError(`Azure returned an invalid ${feature.toLowerCase()} response. Try again or use Find as film title in chat.`, 502);
  }
}
