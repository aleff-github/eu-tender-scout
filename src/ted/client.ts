const TED_SEARCH_ENDPOINT = "https://api.ted.europa.eu/v3/notices/search";
const TED_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_DELAY_MS = 1_500;
const MAX_RETRY_DELAY_MS = 5_000;

export const DEFAULT_TENDER_FIELDS = [
  "publication-number",
  "notice-title",
  "notice-type",
  "publication-date",
  "buyer-name",
  "buyer-country",
  "classification-cpv",
  "place-of-performance",
  "estimated-value-proc",
  "estimated-value-cur-proc",
  "deadline-receipt-tender-date-lot"
] as const;

export const TED_SEARCH_SCOPES = ["ACTIVE", "LATEST", "ALL"] as const;

export type TedSearchScope = (typeof TED_SEARCH_SCOPES)[number];

/** Hard limits applied to every TED request, shared with the tool schemas. */
export const MAX_NOTICES_PER_PAGE = 50;
export const DEFAULT_NOTICES_PER_PAGE = 20;
export const MAX_RESPONSE_FIELDS = 25;

export interface TedSearchRequest {
  query: string;
  fields?: string[];
  page?: number;
  limit?: number;
  scope?: TedSearchScope;
  onlyLatestVersions?: boolean;
  checkQuerySyntax?: boolean;
}

export interface TedSearchEnvelope {
  notices?: unknown[];
  totalNoticeCount?: number;
  iterationNextToken?: string | null;
  timedOut?: boolean;
  [key: string]: unknown;
}

export interface TedSearchResult {
  request: Record<string, unknown>;
  response: TedSearchEnvelope;
}

function cleanQuery(query: string): string {
  const cleaned = query.trim();

  if (!cleaned) {
    throw new Error("TED expert query must not be empty.");
  }

  if (cleaned.length > 4000) {
    throw new Error("TED expert query exceeds the 4,000-character MVP limit.");
  }

  return cleaned;
}

function cleanFields(fields?: string[]): string[] {
  const selected =
    fields && fields.length > 0
      ? fields
      : [...DEFAULT_TENDER_FIELDS];

  const deduplicated = Array.from(
    new Set(selected.map((field) => field.trim()).filter(Boolean))
  );

  if (deduplicated.length === 0) {
    throw new Error("At least one TED response field is required.");
  }

  if (deduplicated.length > MAX_RESPONSE_FIELDS) {
    throw new Error(`EU Tender Scout supports at most ${MAX_RESPONSE_FIELDS} fields per request.`);
  }

  for (const field of deduplicated) {
    if (!/^[A-Za-z0-9_.()\-]+$/.test(field)) {
      throw new Error(`Unsupported TED field syntax: ${field}`);
    }
  }

  return deduplicated;
}

/** Delay before retrying a 429, or null when TED asks for a longer wait. */
function retryDelay(response: Response): number | null {
  const header = response.headers.get("retry-after")?.trim();
  if (!header) return DEFAULT_RETRY_DELAY_MS;

  const requested = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  if (Number.isNaN(requested)) return DEFAULT_RETRY_DELAY_MS;

  return requested <= MAX_RETRY_DELAY_MS ? Math.max(0, requested) : null;
}

/**
 * Sends the request and reads the whole body within a single time budget,
 * retrying once when TED rate-limits it.
 */
async function fetchTed(
  body: Record<string, unknown>
): Promise<{ response: Response; text: string }> {
  const signal = AbortSignal.timeout(TED_TIMEOUT_MS);

  try {
    const send = () =>
      fetch(TED_SEARCH_ENDPOINT, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "eu-tender-scout-mcp"
        },
        body: JSON.stringify(body),
        signal
      });

    let response = await send();
    const delay = response.status === 429 ? retryDelay(response) : null;

    if (delay !== null) {
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, delay));
      response = await send();
    }

    return { response, text: await response.text() };
  } catch (error) {
    if (signal.aborted) {
      throw new Error(
        `TED Search API did not respond within ${TED_TIMEOUT_MS / 1000} seconds. Try again later or narrow the query.`
      );
    }
    throw error;
  }
}

async function postTed(body: Record<string, unknown>): Promise<TedSearchEnvelope> {
  const { response, text } = await fetchTed(body);

  if (response.status === 429) {
    throw new Error(
      "TED Search API is receiving too many requests right now (HTTP 429). Wait a minute and try again."
    );
  }

  if (!response.ok) {
    // Gateway error pages are HTML and say nothing useful beyond the status.
    const isHtml = text.trimStart().startsWith("<");
    const detail = isHtml ? "" : text.trim().slice(0, 1200);
    throw new Error(
      `TED Search API request failed with HTTP ${response.status}${detail ? `: ${detail}` : "."}`
    );
  }

  try {
    return JSON.parse(text) as TedSearchEnvelope;
  } catch {
    throw new Error("TED Search API returned a non-JSON response.");
  }
}

export async function searchTedNotices(
  request: TedSearchRequest
): Promise<TedSearchResult> {
  const query = cleanQuery(request.query);
  const fields = cleanFields(request.fields);
  const page = Math.max(1, Math.floor(request.page ?? 1));
  const limit = Math.max(
    1,
    Math.min(
      Math.floor(request.limit ?? DEFAULT_NOTICES_PER_PAGE),
      MAX_NOTICES_PER_PAGE
    )
  );
  const scope = request.scope ?? "ACTIVE";
  const onlyLatestVersions = request.onlyLatestVersions ?? true;

  const body = {
    query,
    fields,
    page,
    limit,
    scope,
    checkQuerySyntax: request.checkQuerySyntax ?? false,
    paginationMode: "PAGE_NUMBER",
    onlyLatestVersions
  };

  return {
    request: body,
    response: await postTed(body)
  };
}

export async function validateTedQuery(
  query: string,
  options: {
    scope?: TedSearchScope;
    onlyLatestVersions?: boolean;
  } = {}
): Promise<{
  query: string;
  validation: TedSearchEnvelope;
}> {
  const cleaned = cleanQuery(query);

  const body = {
    query: cleaned,
    fields: ["publication-number"],
    page: 1,
    limit: 1,
    scope: options.scope ?? "ACTIVE",
    checkQuerySyntax: true,
    paginationMode: "PAGE_NUMBER",
    onlyLatestVersions: options.onlyLatestVersions ?? true
  };

  return {
    query: cleaned,
    validation: await postTed(body)
  };
}
