export interface TedNoticeLinks {
  publicationNumber: string;
  language: string;
  web: string;
  htmlDownload: string;
  pdf: string;
  signedPdf: string;
  xml: string;
}

export function isTedPublicationNumber(value: string): boolean {
  return /^\d+-\d{4}$/.test(value);
}

export function buildTedNoticeLinks(
  publicationNumber: string,
  language = "en"
): TedNoticeLinks {
  const number = publicationNumber.trim();
  const lang = language.trim().toLowerCase();

  if (!isTedPublicationNumber(number)) {
    throw new Error(
      "Publication number must use TED format such as 291298-2024."
    );
  }

  if (!/^[a-z]{2}$/.test(lang)) {
    throw new Error("Language must be a two-letter code such as en or it.");
  }

  const base = `https://ted.europa.eu/${lang}/notice/${encodeURIComponent(number)}`;

  return {
    publicationNumber: number,
    language: lang,
    web: base,
    htmlDownload: `${base}/html`,
    pdf: `${base}/pdf`,
    signedPdf: `${base}/pdfs`,
    xml: `${base}/xml`
  };
}
