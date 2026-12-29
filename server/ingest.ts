import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import * as cheerio from 'cheerio';
import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import type { RawSectionInput } from './retrieval.ts';
import type { SourceType } from './types.ts';

const MAX_FILE_BYTES = 12 * 1024 * 1024; // 12 MB
const MAX_URL_BYTES = 3 * 1024 * 1024; // 3 MB

export function sha256Hex(buffer: Buffer | string): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

export async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only public http:// and https:// URLs are allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private or loopback network URLs are blocked.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Private IP addresses are blocked.');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) {
      throw new Error('Could not resolve target hostname.');
    }
    for (const r of records) {
      if (isPrivateIp(r.address)) {
        throw new Error('Target hostname resolves to a private network address.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('private network')) throw err;
    throw new Error(`DNS resolution failed for ${host}.`);
  }

  return parsed;
}

export interface ParsedDocumentOutput {
  title: string;
  sourceType: SourceType;
  pageCount: number;
  needsOcr: boolean;
  sections: RawSectionInput[];
  rawText: string;
}

function splitMarkdownOrTextIntoSections(text: string, fallbackTitle: string): RawSectionInput[] {
  const lines = text.split(/\r?\n/);
  const sections: RawSectionInput[] = [];
  let currentSection = 'Overview';
  let currentPage = 1;
  let buffer: string[] = [];

  const flush = () => {
    const body = buffer.join(' ').replace(/\s+/g, ' ').trim();
    if (body) {
      sections.push({
        page: currentPage,
        section: currentSection,
        text: body,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Detect page break markers
    if (/^---\s*page\s+(\d+)\s*---$/i.test(trimmed)) {
      flush();
      const match = trimmed.match(/(\d+)/);
      currentPage = match ? Number(match[1]) : currentPage + 1;
      continue;
    }

    // Detect Markdown or numbered paper headings
    if (
      /^#{1,4}\s+/.test(trimmed) ||
      /^(Abstract|Introduction|Background|Related Work|Methods?|Methodology|Dataset|Population|Experiments?|Results?|Discussion|Limitations?|Conclusion|References)\b/i.test(
        trimmed
      ) &&
        trimmed.length < 72
    ) {
      flush();
      currentSection = trimmed.replace(/^#{1,4}\s+/, '').trim() || fallbackTitle;
      continue;
    }

    buffer.push(trimmed);
    if (buffer.join(' ').length > 2600) {
      flush();
      currentPage += 1;
    }
  }
  flush();

  if (sections.length === 0 && text.trim()) {
    sections.push({ page: 1, section: fallbackTitle, text: text.trim() });
  }
  return sections;
}

export async function parseUploadedFile(
  buffer: Buffer,
  originalName: string,
  mimeType: string
): Promise<ParsedDocumentOutput> {
  if (buffer.byteLength === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.byteLength > MAX_FILE_BYTES) {
    throw new Error('File exceeds the 12 MB upload limit.');
  }

  const ext = (originalName.split('.').pop() || '').toLowerCase();
  const baseTitle = originalName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || originalName;

  if (ext === 'pdf' || mimeType === 'application/pdf') {
    const uint8 = new Uint8Array(buffer);
    const pdfData = await extractText(uint8, { mergePages: false });
    const pages = Array.isArray(pdfData.text) ? pdfData.text : [String(pdfData.text || '')];
    const totalChars = pages.reduce((acc, p) => acc + p.trim().length, 0);
    const needsOcr = totalChars < 80;
    const sections: RawSectionInput[] = [];

    pages.forEach((pageText, idx) => {
      const cleaned = pageText.trim();
      if (!cleaned) return;
      sections.push({
        page: idx + 1,
        section: `Page ${idx + 1}`,
        text: cleaned,
      });
    });

    if (needsOcr && sections.length === 0) {
      sections.push({
        page: 1,
        section: 'OCR Notice',
        text: `This PDF (${originalName}) contains very little extractable text and appears to be scanned. OCR preprocessing is recommended before deep citation retrieval.`,
      });
    }

    return {
      title: baseTitle,
      sourceType: 'pdf',
      pageCount: Math.max(1, pages.length),
      needsOcr,
      sections,
      rawText: pages.join('\n\n'),
    };
  }

  if (
    ext === 'docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const rawText = result.value || '';
    const sections = splitMarkdownOrTextIntoSections(rawText, baseTitle);
    return {
      title: baseTitle,
      sourceType: 'docx',
      pageCount: Math.max(1, sections.length),
      needsOcr: false,
      sections,
      rawText,
    };
  }

  if (ext === 'csv' || mimeType === 'text/csv') {
    const rawText = buffer.toString('utf-8');
    const lines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const header = lines[0] || 'columns';
    const sections: RawSectionInput[] = [];
    const batchSize = 15;
    for (let i = 1; i < lines.length; i += batchSize) {
      const slice = lines.slice(i, i + batchSize);
      const endRow = Math.min(i + batchSize - 1, lines.length - 1);
      sections.push({
        page: Math.floor(i / batchSize) + 1,
        section: `Rows ${i}-${endRow}`,
        rowRange: `${i}-${endRow}`,
        text: `Header: ${header}. Rows: ${slice.join(' | ')}`,
      });
    }
    if (sections.length === 0) {
      sections.push({ page: 1, section: 'CSV Header', rowRange: '0-0', text: header });
    }
    return {
      title: baseTitle,
      sourceType: 'csv',
      pageCount: Math.max(1, sections.length),
      needsOcr: false,
      sections,
      rawText,
    };
  }

  if (ext === 'txt' || ext === 'md' || mimeType.startsWith('text/')) {
    const rawText = buffer.toString('utf-8');
    const sections = splitMarkdownOrTextIntoSections(rawText, baseTitle);
    return {
      title: baseTitle,
      sourceType: 'txt',
      pageCount: Math.max(1, sections.length),
      needsOcr: false,
      sections,
      rawText,
    };
  }

  throw new Error('Unsupported file type. Upload PDF, DOCX, TXT, MD, or CSV files.');
}

export async function fetchAndParsePublicUrl(rawUrl: string): Promise<ParsedDocumentOutput> {
  const safeUrl = await validatePublicHttpUrl(rawUrl);

  // Convert GitHub blob URLs to raw content URL when importing public documentation
  let fetchTarget = safeUrl.toString();
  let sourceType: SourceType = 'web';
  if (safeUrl.hostname === 'github.com' && safeUrl.pathname.includes('/blob/')) {
    fetchTarget = `https://raw.githubusercontent.com${safeUrl.pathname.replace('/blob/', '/')}`;
    sourceType = 'github';
    await validatePublicHttpUrl(fetchTarget);
  } else if (safeUrl.hostname === 'raw.githubusercontent.com' || safeUrl.hostname === 'github.com') {
    sourceType = 'github';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  let currentUrl = fetchTarget;
  let res: Response | null = null;
  try {
    // Manually handle up to 3 redirects and re-validate every hop against SSRF
    for (let hop = 0; hop <= 3; hop++) {
      res = await fetch(currentUrl, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'SynapseAI-ResearchImporter/1.0' },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) break;
        const nextUrl = new URL(loc, currentUrl).toString();
        await validatePublicHttpUrl(nextUrl);
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
  } finally {
    clearTimeout(timer);
  }

  if (!res || !res.ok) {
    throw new Error(`Could not fetch URL (HTTP ${res?.status ?? 'error'}).`);
  }

  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > MAX_URL_BYTES) {
    throw new Error('Remote page exceeds the 3 MB import limit.');
  }

  const bodyText = await res.text();
  if (bodyText.length > MAX_URL_BYTES) {
    throw new Error('Remote page content exceeds the 3 MB import limit.');
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html') || /<html[\s>]/i.test(bodyText)) {
    const $ = cheerio.load(bodyText);
    $('script, style, nav, footer, header, noscript, iframe, svg').remove();
    const pageTitle = ($('title').first().text() || safeUrl.hostname).trim();
    const mainText = ($('article, main').first().text() || $('body').text() || '').replace(/\s+/g, ' ').trim();
    const sections = splitMarkdownOrTextIntoSections(mainText, pageTitle);
    return {
      title: pageTitle.slice(0, 120),
      sourceType,
      pageCount: Math.max(1, sections.length),
      needsOcr: false,
      sections,
      rawText: mainText,
    };
  }

  const fallbackTitle = safeUrl.pathname.split('/').filter(Boolean).pop() || safeUrl.hostname;
  const sections = splitMarkdownOrTextIntoSections(bodyText, fallbackTitle);
  return {
    title: fallbackTitle,
    sourceType,
    pageCount: Math.max(1, sections.length),
    needsOcr: false,
    sections,
    rawText: bodyText,
  };
}
