import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { version } from "../package.json";
import {
  buildCybersecurityTenderQuery,
  buildTedNoticeLinks,
  DEFAULT_NOTICES_PER_PAGE,
  DEFAULT_TENDER_FIELDS,
  MAX_NOTICES_PER_PAGE,
  MAX_RESPONSE_FIELDS,
  searchAndTriageTedNotices,
  searchTedNotices,
  TED_SEARCH_SCOPES,
  validateTedQuery
} from "./ted";

/** Every tool is a read-only lookup; most of them call the TED API. */
const TED_LOOKUP = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: true,
  idempotentHint: true
};

const scopeSchema = z.enum(TED_SEARCH_SCOPES).default("ACTIVE");
const pageSchema = z.number().int().min(1).default(1);
const limitSchema = z
  .number()
  .int()
  .min(1)
  .max(MAX_NOTICES_PER_PAGE)
  .default(DEFAULT_NOTICES_PER_PAGE);
const onlyLatestVersionsSchema = z.boolean().default(true);
const preferredLanguageSchema = z
  .string()
  .regex(/^[A-Za-z]{2,3}$/)
  .default("en");
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();

function asTextPayload(value: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(value, null, 2)
      }
    ]
  };
}

/** Runs a tool body and reports any failure as an MCP tool error. */
async function respond(run: () => unknown) {
  try {
    return asTextPayload(await run());
  } catch (error) {
    return {
      ...asTextPayload({
        error: error instanceof Error ? error.message : String(error)
      }),
      isError: true
    };
  }
}

export function createServer() {
  const server = new McpServer({
    name: "eu-tender-scout",
    version
  });

  server.registerTool(
    "validate_tender_query",
    {
      description:
        "Validate a TED expert-search query against the official TED Search API before executing a tender search.",
      annotations: TED_LOOKUP,
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .describe(
            "TED expert-search query, for example: buyer-country = ITA AND FT ~ cybersecurity."
          ),
        scope: scopeSchema.describe("TED search population."),
        onlyLatestVersions: onlyLatestVersionsSchema.describe(
          "Ask TED to prefer only the latest notice versions."
        )
      })
    },
    ({ query, ...options }) => respond(() => validateTedQuery(query, options))
  );

  server.registerTool(
    "search_tenders",
    {
      description:
        "Run a raw TED expert-search query against the official anonymous TED Search API. Use triage_tenders instead when the user asks for bidding opportunities, because TED ACTIVE scope can also contain award/history notices. Results are capped at 50 notices per call.",
      annotations: TED_LOOKUP,
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .describe(
            "TED expert-search query. Examples: buyer-country = ITA; classification-cpv = 72*; FT ~ cybersecurity; combine expressions with AND/OR/NOT."
          ),
        fields: z
          .array(z.string().min(1))
          .max(MAX_RESPONSE_FIELDS)
          .optional()
          .describe(
            `TED fields to return. Defaults to: ${DEFAULT_TENDER_FIELDS.join(", ")}.`
          ),
        page: pageSchema.describe("One-based result page."),
        limit: limitSchema.describe(
          "Number of notices to return. Maximum 50."
        ),
        scope: scopeSchema.describe(
          "ACTIVE for current notices, LATEST for the latest OJ S release, or ALL for the wider searchable archive."
        ),
        onlyLatestVersions: onlyLatestVersionsSchema.describe(
          "Return only the latest versions of notices when supported by TED."
        )
      })
    },
    (request) => respond(() => searchTedNotices(request))
  );

  server.registerTool(
    "triage_tenders",
    {
      description:
        "Search TED and return a compact evidence-first triage that separates confirmed open bidding opportunities from closed competitions, award/history notices, and other notice types. Prefer this tool when the user asks for active or open opportunities.",
      annotations: TED_LOOKUP,
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .describe("TED expert-search query."),
        page: pageSchema.describe("One-based result page."),
        limit: limitSchema.describe(
          "Number of TED notices to triage. Maximum 50."
        ),
        scope: scopeSchema.describe(
          "TED search population. ACTIVE is not itself proof that a notice is open for bids."
        ),
        onlyLatestVersions: onlyLatestVersionsSchema.describe(
          "Return only the latest versions of notices when supported by TED."
        ),
        preferredLanguage: preferredLanguageSchema.describe(
          "Preferred language for normalized title, buyer, and TED links, for example en or it."
        )
      })
    },
    (request) => respond(() => searchAndTriageTedNotices(request))
  );

  server.registerTool(
    "find_cybersecurity_opportunities",
    {
      description:
        "Find and triage cybersecurity procurement opportunities using a high-precision TED full-text preset. The preset favors explicit terms such as cybersecurity, SIEM, CSIRT, incident response, network security, and security operations center, avoiding ambiguous standalone abbreviations such as SOC or EDR.",
      annotations: TED_LOOKUP,
      inputSchema: z.object({
        country: z
          .string()
          .regex(/^[A-Za-z]{3}$/)
          .optional()
          .describe(
            "Optional three-letter TED buyer-country code such as ITA, FRA, or DEU."
          ),
        publicationFrom: isoDateSchema.describe(
          "Optional earliest publication date in YYYY-MM-DD format."
        ),
        publicationTo: isoDateSchema.describe(
          "Optional latest publication date in YYYY-MM-DD format."
        ),
        page: pageSchema,
        limit: limitSchema,
        preferredLanguage: preferredLanguageSchema
      })
    },
    ({ page, limit, preferredLanguage, ...filters }) =>
      respond(async () => {
        const query = buildCybersecurityTenderQuery(filters);

        return {
          preset: {
            name: "cybersecurity-high-precision-v1",
            query
          },
          ...(await searchAndTriageTedNotices({
            query,
            page,
            limit,
            preferredLanguage
          }))
        };
      })
  );

  server.registerTool(
    "build_notice_links",
    {
      description:
        "Build canonical TED web, HTML, PDF, signed-PDF, and XML links for a known TED publication number without making another external request.",
      annotations: { ...TED_LOOKUP, openWorldHint: false },
      inputSchema: z.object({
        publicationNumber: z
          .string()
          .min(1)
          .describe("TED publication number such as 291298-2024."),
        language: z
          .string()
          .regex(/^[A-Za-z]{2}$/)
          .default("en")
          .describe("Two-letter display language, for example en or it.")
      })
    },
    ({ publicationNumber, language }) =>
      respond(() => buildTedNoticeLinks(publicationNumber, language))
  );

  return server;
}
