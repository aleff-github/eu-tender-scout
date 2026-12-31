import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

interface Env {
  OPENAI_APPS_CHALLENGE?: string;
}

type McpHandler = ReturnType<typeof createMcpHandler>;
type WorkerContext = Parameters<McpHandler>[2];

/** Serves the domain-ownership token requested by the OpenAI apps review. */
function appsChallengeResponse(token: string | undefined): Response {
  return new Response(token ?? "OpenAI apps challenge not configured", {
    status: token ? 200 : 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

export default {
  fetch(request: Request, env: Env, context: WorkerContext) {
    const { pathname } = new URL(request.url);

    if (pathname === "/.well-known/openai-apps-challenge") {
      return appsChallengeResponse(env.OPENAI_APPS_CHALLENGE);
    }

    return createMcpHandler(createServer)(request, env, context);
  }
};
