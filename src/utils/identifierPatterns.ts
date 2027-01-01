// Consume the complete DOI token. DOI suffixes may contain almost any printable
// character, e.g. the old SICI form 10.1002/(SICI)...43:4<313::AID-JBM1>3.0.CO;2-X.
const DOI_TOKEN = /\b10\.\d{4,9}(?:\/|%2F)[^\s"]+/gi;

// Page names publishers append to a DOI in article URLs.
const URL_SUFFIX =
  /(?:\/(?:full|fulltext|abstract|summary|pdf|epdf|pdfdirect|epub|html|meta)|\.pdf)$/i;

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function trimEnd(doi: string): string {
  for (;;) {
    const last = doi.at(-1);
    const open =
      last === ")" ? "(" : last === "]" ? "[" : last === ">" ? "<" : "";
    const unbalanced =
      open !== "" && doi.split(last!).length > doi.split(open).length;
    if (!unbalanced && !/[.,;:'}]$/.test(doi)) return doi;
    doi = doi.slice(0, -1);
  }
}

export function matchDOIs(text: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(DOI_TOKEN)) {
    const urlPrefix = /https?:\/\/\S*$/i.exec(text.slice(0, match.index))?.[0];
    let doi = match[0].split("</")[0];
    if (urlPrefix) {
      doi = decode(doi.split(/[?#&]/)[0]);
      if (!/^https?:\/\/(?:dx\.)?doi\.org\//i.test(urlPrefix)) {
        doi = doi.replace(URL_SUFFIX, "");
      }
    } else if (/^[^/]*%2F/i.test(doi)) {
      doi = decode(doi);
    }
    doi = trimEnd(doi);
    if (!/^10\.\d{4,9}\/./.test(doi) || seen.has(doi.toLowerCase())) continue;
    seen.add(doi.toLowerCase());
    results.push(doi);
  }
  return results;
}
