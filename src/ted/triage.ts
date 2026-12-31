import {
  searchTedNotices,
  type TedSearchRequest,
  type TedSearchResult
} from "./client";
import { linkLanguage, localizedText } from "./language";
import {
  buildTedNoticeLinks,
  isTedPublicationNumber,
  type TedNoticeLinks
} from "./links";
import { asRecord, asString, asStringArray, uniqueStrings } from "./values";

export type TenderOpportunityStatus =
  | "open"
  | "closed"
  | "competition-unknown-deadline"
  | "award-or-history"
  | "other";

export interface NormalizedTenderNotice {
  evidence: {
    publicationNumber: string | null;
    title: string | null;
    noticeType: string | null;
    publicationDate: string | null;
    buyer: string | null;
    buyerCountry: string[];
    cpv: string[];
    placeOfPerformance: string[];
    estimatedValue: {
      amount: string | null;
      currency: string | null;
    } | null;
    deadlines: string[];
    tedLinks: TedNoticeLinks | null;
  };
  availability: {
    status: TenderOpportunityStatus;
    reason: string;
    derivedByEuTenderScout: true;
  };
}

export interface TriageOptions {
  preferredLanguage?: string;
  referenceDate?: Date;
}

function submissionDeadlines(record: Record<string, unknown>): string[] {
  return uniqueStrings(
    asStringArray(record["deadline-receipt-tender-date-lot"])
  );
}

function dateOnly(value: string): string | null {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? null;
}

function referenceDateOnly(referenceDate: Date): string {
  if (!Number.isFinite(referenceDate.getTime())) {
    throw new Error("Reference date must be valid.");
  }
  return referenceDate.toISOString().slice(0, 10);
}

export function classifyTenderNotice(
  notice: unknown,
  referenceDate = new Date()
): { status: TenderOpportunityStatus; reason: string } {
  const record = asRecord(notice) ?? {};
  const noticeType = (asString(record["notice-type"]) ?? "").toLowerCase();
  const deadlines = submissionDeadlines(record);
  const datedDeadlines = deadlines
    .map(dateOnly)
    .filter((value): value is string => value !== null);
  const today = referenceDateOnly(referenceDate);

  if (noticeType.startsWith("can-") || noticeType.startsWith("veat-")) {
    return {
      status: "award-or-history",
      reason:
        "TED notice type indicates an award/history notice; it is not treated as an open bidding opportunity."
    };
  }

  const isCompetitionNotice =
    noticeType.startsWith("cn-") || noticeType.startsWith("pin-cfc-");

  if (!isCompetitionNotice) {
    return {
      status: "other",
      reason:
        "TED notice type is not recognized by this release as a competition notice or an award/history notice."
    };
  }

  if (datedDeadlines.some((deadline) => deadline >= today)) {
    return {
      status: "open",
      reason:
        "TED notice type indicates a competition and at least one submission deadline is today or in the future."
    };
  }

  if (datedDeadlines.length > 0) {
    return {
      status: "closed",
      reason:
        "TED notice type indicates a competition, but all returned submission deadlines are in the past."
    };
  }

  return {
    status: "competition-unknown-deadline",
    reason:
      "TED notice type indicates a competition, but the requested TED evidence contains no submission deadline, so openness cannot be confirmed."
  };
}

export function normalizeTenderNotice(
  notice: unknown,
  options: TriageOptions = {}
): NormalizedTenderNotice {
  const record = asRecord(notice) ?? {};
  const preferredLanguage = options.preferredLanguage ?? "en";
  const publicationNumber = asString(record["publication-number"]);
  const amount = asString(record["estimated-value-proc"]);
  const currency = asString(record["estimated-value-cur-proc"]);
  const classification = classifyTenderNotice(
    notice,
    options.referenceDate ?? new Date()
  );

  return {
    evidence: {
      publicationNumber,
      title: localizedText(record["notice-title"], preferredLanguage),
      noticeType: asString(record["notice-type"]),
      publicationDate: asString(record["publication-date"]),
      buyer: localizedText(record["buyer-name"], preferredLanguage),
      buyerCountry: uniqueStrings(asStringArray(record["buyer-country"])),
      cpv: uniqueStrings(asStringArray(record["classification-cpv"])),
      placeOfPerformance: uniqueStrings(
        asStringArray(record["place-of-performance"])
      ),
      estimatedValue:
        amount || currency
          ? {
              amount,
              currency
            }
          : null,
      deadlines: submissionDeadlines(record),
      tedLinks:
        publicationNumber && isTedPublicationNumber(publicationNumber)
          ? buildTedNoticeLinks(
              publicationNumber,
              linkLanguage(preferredLanguage)
            )
          : null
    },
    availability: {
      ...classification,
      derivedByEuTenderScout: true
    }
  };
}

export function triageTenderSearchResult(
  searchResult: TedSearchResult,
  options: TriageOptions = {}
) {
  const normalized = (searchResult.response.notices ?? []).map((notice) =>
    normalizeTenderNotice(notice, options)
  );

  const openOpportunities = normalized.filter(
    (notice) => notice.availability.status === "open"
  );
  const nonOpenNotices = normalized.filter(
    (notice) => notice.availability.status !== "open"
  );

  const statusCounts = normalized.reduce<Record<string, number>>(
    (counts, notice) => {
      const status = notice.availability.status;
      counts[status] = (counts[status] ?? 0) + 1;
      return counts;
    },
    {}
  );

  return {
    request: searchResult.request,
    responseMeta: {
      totalNoticeCount: searchResult.response.totalNoticeCount ?? null,
      returnedNoticeCount: normalized.length,
      iterationNextToken: searchResult.response.iterationNextToken ?? null,
      timedOut: searchResult.response.timedOut ?? false
    },
    statusCounts,
    openOpportunities,
    nonOpenNotices,
    interpretationNote:
      "TED ACTIVE scope is a search population, not proof that every returned notice is currently open for bids. EU Tender Scout derives availability from notice type and returned submission-deadline evidence."
  };
}

export async function searchAndTriageTedNotices(
  request: TedSearchRequest & {
    preferredLanguage?: string;
  }
) {
  const result = await searchTedNotices({
    ...request,
    checkQuerySyntax: false
  });

  return triageTenderSearchResult(result, {
    preferredLanguage: request.preferredLanguage
  });
}
