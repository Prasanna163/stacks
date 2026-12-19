import crypto from "node:crypto";

export function normalizeDoi(input) {
  let s = String(input).trim();
  s = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
  if (/%2f/i.test(s)) {
    try { s = decodeURIComponent(s); } catch { return null; }
  }
  s = s.toLowerCase();
  return s.length <= 300 && /^10\.\d{4,9}(\.\d+)*\/[^\s\x00-\x1f]+$/.test(s) ? s : null;
}

export const doiPath = (doi) => encodeURIComponent(doi).replace(/%2F/g, "/");

export function fileNameFor(doi) {
  const plain = doi.replace("/", "_");
  const safe = plain.replace(/[^a-z0-9._()-]/g, "_").slice(0, 120);
  if (safe === plain) return `${safe}.pdf`;
  // Two DOIs can collapse to the same safe name, so a hash keeps them apart.
  return `${safe}-${crypto.createHash("sha256").update(doi).digest("hex").slice(0, 8)}.pdf`;
}

/** Looks the DOI up in Crossref, then doi.org for DOIs registered elsewhere (such as DataCite). */
export async function verifyDoi(doi, fetchFn = fetch) {
  const get = (url) => fetchFn(url, {
    headers: { "User-Agent": "bulk-paper-downloader/0.1" },
    signal: AbortSignal.timeout(20000),
  });
  try {
    const crossref = await get(`https://api.crossref.org/works/${doiPath(doi)}`);
    if (crossref.ok) {
      const { message } = await crossref.json();
      return { status: "ok", title: message.title?.[0] ?? "" };
    }
    if (crossref.status !== 404) return { status: "doi_check_failed" };
    const handle = await (await get(`https://doi.org/api/handles/${doiPath(doi)}?type=URL`)).json();
    if (handle.responseCode === 1) return { status: "ok", title: "" };
    // 100 is how doi.org reports an unregistered prefix or handle.
    return { status: [100, 200].includes(handle.responseCode) ? "doi_not_found" : "doi_check_failed" };
  } catch {
    return { status: "doi_check_failed" };
  }
}
