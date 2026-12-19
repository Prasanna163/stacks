// Runs inside the article page, so it must not use anything outside its own body.
// What it returns stays in the extension and is never sent to the MCP server.
export function inspectPage(doi) {
  const meta = (name) => document.querySelector(`meta[name="${name}" i]`)?.content?.trim();
  if (document.contentType === "application/pdf") return { isPdf: true };

  const clean = (s) => s.toLowerCase().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, "");
  const pageDoi = meta("citation_doi");
  const hasArticle = Boolean(pageDoi || meta("citation_title"));
  const challenge = !hasArticle && (
    /just a moment|attention required|are you a robot|security check|verify you are human/i.test(document.title) ||
    Boolean(document.querySelector('#challenge-form, #px-captcha, iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha-delivery.com"], iframe[src*="hcaptcha.com"]'))
  );

  const host = location.hostname;
  // For some institutes MyLOFT opens www.example.com as www-example-com.<institute's host>.
  const on = (domain) => {
    const rewritten = domain.replace(/-/g, "--").replace(/\./g, "-");
    const label = host.split(".")[0];
    return host === domain || host.endsWith(`.${domain}`) || label === rewritten || label.endsWith(`-${rewritten}`);
  };
  const path = encodeURIComponent(doi).replace(/%2F/g, "/");
  const found = [];
  const add = (href) => {
    try {
      const url = new URL(href, location.href);
      if (/^https?:$/.test(url.protocol) && !found.includes(url.href)) found.push(url.href);
    } catch { /* not a URL */ }
  };

  if (hasArticle || !challenge) {
    const ieee = on("ieeexplore.ieee.org") && location.pathname.match(/\/document\/(\d+)/);
    if (on("sciencedirect.com")) document.querySelectorAll('a[href*="/pdfft"]').forEach((a, i) => i === 0 && add(a.href));
    else if (on("onlinelibrary.wiley.com")) add(`/doi/pdfdirect/${path}`);
    else if (["pubs.acs.org", "tandfonline.com", "journals.sagepub.com", "science.org"].some(on)) add(`/doi/pdf/${path}`);
    else if (ieee) add(`/stampPDF/getPDF.jsp?tp=&arnumber=${ieee[1]}`);
    if (meta("citation_pdf_url")) add(meta("citation_pdf_url"));
    if (!found.length) {
      const link = [...document.querySelectorAll("a[href]")].find((a) =>
        /pdf/i.test(a.href) && !/suppl|supporting/i.test(a.href + a.textContent) &&
        /^\s*(download|view|open|full[- ]?text|get)?\s*(article|paper|full[- ]?text|the)?\s*(as\s*)?\(?pdf\b/i.test(a.textContent));
      if (link) add(link.href);
    }
  }
  const same = !pageDoi || clean(pageDoi) === doi || clean(pageDoi).startsWith(doi) || doi.startsWith(clean(pageDoi));
  return { isPdf: false, challenge, wrongArticle: !same, pdfUrl: found[0] ?? null };
}

// Runs inside a tab that shows a PDF.
export async function readOpenPdf() {
  const response = await fetch(location.href, { cache: "force-cache", credentials: "include" });
  const blob = await response.blob();
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return { status: response.status, data };
}
