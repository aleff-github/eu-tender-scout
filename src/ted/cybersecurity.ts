export const HIGH_PRECISION_CYBERSECURITY_TERMS = [
  'FT ~ cybersecurity',
  'FT ~ "cyber security"',
  'FT ~ "sicurezza informatica"',
  'FT ~ "incident response"',
  'FT ~ "network security"',
  'FT ~ "security operations center"',
  "FT ~ SIEM",
  "FT ~ CSIRT"
] as const;

function compactTedDate(value: string): string {
  const clean = value.trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (!match) {
    throw new Error("Publication dates must use YYYY-MM-DD.");
  }

  // Date rolls impossible days over (Feb 30 becomes Mar 2), so compare back.
  const parsed = new Date(`${clean}T00:00:00Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== clean
  ) {
    throw new Error(`Publication date ${clean} is not a real calendar date.`);
  }

  return `${match[1]}${match[2]}${match[3]}`;
}

export function buildCybersecurityTenderQuery(options: {
  country?: string;
  publicationFrom?: string;
  publicationTo?: string;
} = {}): string {
  const clauses: string[] = [];

  if (options.country) {
    const country = options.country.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(country)) {
      throw new Error("Country must be a three-letter TED country code such as ITA.");
    }
    clauses.push(`buyer-country = ${country}`);
  }

  const from = options.publicationFrom && compactTedDate(options.publicationFrom);
  const to = options.publicationTo && compactTedDate(options.publicationTo);

  if (from && to) {
    clauses.push(`publication-date = (${from} <> ${to})`);
  } else if (from) {
    clauses.push(`publication-date >= ${from}`);
  } else if (to) {
    clauses.push(`publication-date <= ${to}`);
  }

  clauses.push(`(${HIGH_PRECISION_CYBERSECURITY_TERMS.join(" OR ")})`);

  return clauses.join(" AND ");
}
