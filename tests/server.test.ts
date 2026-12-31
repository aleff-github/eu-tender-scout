import { afterEach, describe, expect, it, vi } from "vitest";
import packageJson from "../package.json";
import pluginJson from "../plugin/plugin.json";
import worker from "../src/index";

const context = {
  waitUntil() {},
  passThroughOnException() {},
  props: {}
} as unknown as Parameters<typeof worker.fetch>[2];

async function rpc(method: string, params: unknown = {}) {
  const response = await worker.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        "content-type": "application/json",
        accept: "application/json, text/event-stream"
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
    }),
    {},
    context
  );
  const text = await response.text();
  const data = text.match(/^data: (.+)$/m)?.[1] ?? text;
  return JSON.parse(data).result;
}

async function callTool(name: string, args: unknown) {
  const result = await rpc("tools/call", { name, arguments: args });
  return {
    isError: result.isError ?? false,
    payload: JSON.parse(result.content[0].text)
  };
}

function mockTed(body: unknown, status = 200) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response(JSON.stringify(body), { status }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("published tool contract", () => {
  it("exposes the published tools as read-only", async () => {
    const { tools } = await rpc("tools/list");

    expect(tools.map((tool: { name: string }) => tool.name)).toEqual([
      "validate_tender_query",
      "search_tenders",
      "triage_tenders",
      "find_cybersecurity_opportunities",
      "build_notice_links"
    ]);
    for (const tool of tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.openWorldHint).toBe(
        tool.name !== "build_notice_links"
      );
    }
  });

  it("keeps the server, package, and plugin versions aligned", async () => {
    const { serverInfo } = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" }
    });

    expect(serverInfo.version).toBe(packageJson.version);
    expect(pluginJson.version).toBe(packageJson.version);
  });
});

describe("tool calls", () => {
  it("applies the documented search defaults", async () => {
    const ted = mockTed({ notices: [] });
    const { payload } = await callTool("search_tenders", {
      query: "buyer-country = ITA"
    });

    expect(ted).toHaveBeenCalledTimes(1);
    expect(payload.request).toMatchObject({
      page: 1,
      limit: 20,
      scope: "ACTIVE",
      onlyLatestVersions: true,
      checkQuerySyntax: false
    });
  });

  it("returns the cybersecurity preset query it actually sent", async () => {
    mockTed({ notices: [] });
    const { payload } = await callTool("find_cybersecurity_opportunities", {
      country: "ita",
      publicationFrom: "2026-09-01",
      limit: 5
    });

    expect(payload.preset.query).toContain(
      "buyer-country = ITA AND publication-date >= 20260901"
    );
    expect(payload.request.query).toBe(payload.preset.query);
    expect(payload.request.limit).toBe(5);
  });

  it("passes scope and version options to query validation", async () => {
    const ted = mockTed({ notices: [] });
    await callTool("validate_tender_query", {
      query: "FT ~ cybersecurity",
      scope: "ALL",
      onlyLatestVersions: false
    });

    expect(JSON.parse(String(ted.mock.calls[0][1]?.body))).toMatchObject({
      scope: "ALL",
      onlyLatestVersions: false,
      checkQuerySyntax: true
    });
  });

  it("reports upstream and input failures as tool errors", async () => {
    mockTed({ message: "bad query" }, 400);

    const upstream = await callTool("triage_tenders", { query: "x = y" });
    expect(upstream.isError).toBe(true);
    expect(upstream.payload.error).toContain("HTTP 400");

    const input = await callTool("build_notice_links", {
      publicationNumber: "bad-id"
    });
    expect(input.isError).toBe(true);
    expect(input.payload.error).toContain("Publication number");
  });
});

describe("OpenAI apps challenge", () => {
  const request = new Request(
    "http://localhost/.well-known/openai-apps-challenge"
  );

  it("serves the configured token and 404s without one", async () => {
    const configured = await worker.fetch(
      request,
      { OPENAI_APPS_CHALLENGE: "token" },
      context
    );
    expect(configured.status).toBe(200);
    expect(await configured.text()).toBe("token");

    expect((await worker.fetch(request, {}, context)).status).toBe(404);
  });
});
