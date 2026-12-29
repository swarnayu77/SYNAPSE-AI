import crypto from 'node:crypto';
import { backendConfig } from './config.ts';
import type { ChunkRecord, CitationRecord, DocumentRecord } from './types.ts';
import { getDb } from './store.ts';

const EMBED_DIM = 384;

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'of', 'in', 'on', 'at', 'to',
  'for', 'with', 'by', 'from', 'as', 'is', 'was', 'are', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'that', 'this', 'these', 'those', 'it', 'its',
  'into', 'about', 'over', 'after', 'before', 'between', 'under', 'above', 'what', 'which',
  'who', 'whom', 'how', 'when', 'where', 'why', 'can', 'could', 'will', 'would', 'should',
  'may', 'might', 'we', 'our', 'they', 'their', 'both', 'each', 'more', 'most', 'also',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.%/-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

export function estimateTokenCount(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words * 1.32));
}

/**
 * Deterministic normalized 384-dim feature-hashing vector embedding.
 * Mirrors the pgvector vector(384) contract used by the Python BAAI/bge-small-en-v1.5 backend.
 */
export function computeNormalizedEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBED_DIM).fill(0);
  const tokens = tokenize(text);
  if (tokens.length === 0) return vec;

  const features: Array<{ term: string; weight: number }> = [];
  for (let i = 0; i < tokens.length; i++) {
    features.push({ term: tokens[i], weight: 1.0 });
    if (i + 1 < tokens.length) {
      features.push({ term: `${tokens[i]}_${tokens[i + 1]}`, weight: 0.7 });
    }
    // Character trigram fallback for morphological similarity
    if (tokens[i].length >= 4) {
      for (let j = 0; j <= tokens[i].length - 4; j += 2) {
        features.push({ term: `#${tokens[i].slice(j, j + 4)}`, weight: 0.25 });
      }
    }
  }

  for (const feat of features) {
    const hash = crypto.createHash('sha256').update(feat.term).digest();
    const idx = hash.readUInt16BE(0) % EMBED_DIM;
    const sign = (hash[2] & 1) === 0 ? 1 : -1;
    vec[idx] += sign * feat.weight;
  }

  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < EMBED_DIM; i++) vec[i] = vec[i] / norm;
  }
  return vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

export interface RawSectionInput {
  page?: number;
  section: string;
  rowRange?: string;
  text: string;
}

/**
 * Chunk by section and sentence with target 500 tokens and 75-token overlap.
 */
export function chunkSections(
  doc: DocumentRecord,
  sections: RawSectionInput[],
  targetTokens = 500,
  overlapTokens = 75
): ChunkRecord[] {
  const chunks: ChunkRecord[] = [];
  const now = new Date().toISOString();
  let chunkIndex = 0;

  for (const sec of sections) {
    const cleaned = sec.text.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;

    // Split on sentence boundaries
    const sentences = cleaned.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [cleaned];
    let currentSentences: string[] = [];
    let currentTokens = 0;

    const flush = () => {
      if (currentSentences.length === 0) return;
      const chunkText = currentSentences.join(' ').trim();
      if (!chunkText) return;
      chunks.push({
        id: `chk_${crypto.randomUUID().slice(0, 12)}`,
        workspaceId: doc.workspaceId,
        documentId: doc.id,
        documentTitle: doc.title,
        chunkIndex: chunkIndex++,
        section: sec.section || 'Body',
        page: sec.page,
        rowRange: sec.rowRange,
        sourceUrl: doc.sourceUrl,
        text: chunkText,
        tokenCount: estimateTokenCount(chunkText),
        embedding: computeNormalizedEmbedding(`${sec.section} ${chunkText}`),
        createdAt: now,
      });
    };

    for (const sentence of sentences) {
      const s = sentence.trim();
      if (!s) continue;
      const sTokens = estimateTokenCount(s);

      if (currentTokens + sTokens > targetTokens && currentSentences.length > 0) {
        flush();
        // Retain trailing overlap sentences up to overlapTokens
        const retained: string[] = [];
        let retainedTokens = 0;
        for (let i = currentSentences.length - 1; i >= 0; i--) {
          const st = estimateTokenCount(currentSentences[i]);
          if (retainedTokens + st > overlapTokens) break;
          retained.unshift(currentSentences[i]);
          retainedTokens += st;
        }
        currentSentences = retained;
        currentTokens = retainedTokens;
      }

      currentSentences.push(s);
      currentTokens += sTokens;
    }

    flush();
  }

  return chunks;
}

// Scoped retrieval cache keyed by userId:workspaceId:sourceVersion:mode:query
const searchCache = new Map<string, { ts: number; result: RetrievalResult }>();
const CACHE_TTL_MS = Math.max(1, backendConfig.cacheTtlSeconds) * 1000;

export function invalidateWorkspaceCache(workspaceId: string): void {
  for (const key of searchCache.keys()) {
    if (key.includes(`:${workspaceId}:`)) {
      searchCache.delete(key);
    }
  }
}

export interface RetrievalOptions {
  userId: string;
  workspaceId: string;
  query: string;
  documentIds?: string[];
  topK?: number;
  method?: 'bm25' | 'dense' | 'hybrid' | 'reranked' | 'graph';
  bypassCache?: boolean;
}

export interface ScoredChunk {
  chunk: ChunkRecord;
  bm25Score: number;
  denseScore: number;
  rrfScore: number;
  rerankScore: number;
  finalScore: number;
}

export interface RetrievalResult {
  scored: ScoredChunk[];
  citations: CitationRecord[];
  retrievalMs: number;
  cacheHit: boolean;
  totalCandidates: number;
}

function computeBm25Scores(queryTokens: string[], docs: ChunkRecord[]): number[] {
  const N = docs.length;
  if (N === 0 || queryTokens.length === 0) return docs.map(() => 0);

  const k1 = 1.5;
  const b = 0.75;
  const tokenizedDocs = docs.map((d) => tokenize(`${d.section} ${d.text}`));
  const avgDl = tokenizedDocs.reduce((acc, t) => acc + t.length, 0) / N || 1;

  const df = new Map<string, number>();
  for (const tokens of tokenizedDocs) {
    const uniq = new Set(tokens);
    for (const term of uniq) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }

  return tokenizedDocs.map((tokens) => {
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    const dl = tokens.length;
    let score = 0;
    for (const qt of queryTokens) {
      const freq = tf.get(qt) || 0;
      if (freq === 0) continue;
      const docFreq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const num = freq * (k1 + 1);
      const den = freq + k1 * (1 - b + (b * dl) / avgDl);
      score += idf * (num / den);
    }
    return score;
  });
}

function computeRerankScore(query: string, queryTokens: string[], chunk: ChunkRecord): number {
  const hay = `${chunk.documentTitle} ${chunk.section} ${chunk.text}`.toLowerCase();
  const qLower = query.toLowerCase();
  let score = 0;

  // Term coverage ratio
  let hits = 0;
  for (const qt of new Set(queryTokens)) {
    if (hay.includes(qt)) hits += 1;
  }
  const coverage = queryTokens.length > 0 ? hits / new Set(queryTokens).size : 0;
  score += coverage * 0.55;

  // Exact bigram phrase bonus
  for (let i = 0; i + 1 < queryTokens.length; i++) {
    const bigram = `${queryTokens[i]} ${queryTokens[i + 1]}`;
    if (hay.includes(bigram)) score += 0.12;
  }

  // Numeric/accuracy/dataset intent alignment
  if (/(accuracy|f1|score|result|higher|latency|ms|percent|%)/i.test(qLower)) {
    if (/\d+(\.\d+)?%|\b0\.\d+\b|\b\d+\s*ms\b/i.test(chunk.text)) score += 0.25;
  }
  if (/(dataset|population|cohort|mimic|pubmed|evaluate|sample)/i.test(qLower)) {
    if (/(dataset|population|mimic|pubmed|cohort|patients|trials|corpus)/i.test(hay)) score += 0.2;
  }
  if (/(limit|generaliz|fail|drop|weakness)/i.test(qLower)) {
    if (/(limit|untested|caution|overhead|drops|generalization)/i.test(hay)) score += 0.2;
  }

  return Math.min(1, score);
}

export function retrieveChunks(opts: RetrievalOptions): RetrievalResult {
  const start = performance.now();
  const db = getDb();
  const ws = db.workspaces.find((w) => w.id === opts.workspaceId);
  const sourceVersion = ws?.sourceVersion ?? 0;
  const method = opts.method || 'reranked';
  const topK = Math.min(Math.max(opts.topK ?? 6, 1), 12);
  const docFilterKey = (opts.documentIds || []).slice().sort().join(',');
  const cacheKey = `${opts.userId}:${opts.workspaceId}:${sourceVersion}:${method}:${topK}:${docFilterKey}:${opts.query.trim().toLowerCase()}`;

  if (!opts.bypassCache) {
    const cached = searchCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return {
        ...cached.result,
        cacheHit: true,
        retrievalMs: Math.max(1, Math.round(performance.now() - start)),
      };
    }
  }

  // Only authorized ready documents in the user's workspace
  const readyDocIds = new Set(
    db.documents
      .filter(
        (d) =>
          d.workspaceId === opts.workspaceId &&
          d.status === 'ready' &&
          (!opts.documentIds || opts.documentIds.length === 0 || opts.documentIds.includes(d.id))
      )
      .map((d) => d.id)
  );

  const candidates = db.chunks.filter(
    (c) => c.workspaceId === opts.workspaceId && readyDocIds.has(c.documentId)
  );

  if (candidates.length === 0) {
    return {
      scored: [],
      citations: [],
      retrievalMs: Math.max(1, Math.round(performance.now() - start)),
      cacheHit: false,
      totalCandidates: 0,
    };
  }

  const queryTokens = tokenize(opts.query);
  const queryVec = computeNormalizedEmbedding(opts.query);
  const bm25Scores = computeBm25Scores(queryTokens, candidates);
  const denseScores = candidates.map((c) => cosineSimilarity(queryVec, c.embedding));

  // Graph boost for chunks backed by graph edges matching query terms
  const graphChunkBoost = new Set<string>();
  if (method === 'graph') {
    const rels = db.relations.filter((r) => r.workspaceId === opts.workspaceId);
    const ents = db.entities.filter((e) => e.workspaceId === opts.workspaceId);
    const entMap = new Map(ents.map((e) => [e.id, e]));
    for (const rel of rels) {
      const sName = entMap.get(rel.sourceId)?.name.toLowerCase() || '';
      const tName = entMap.get(rel.targetId)?.name.toLowerCase() || '';
      if (queryTokens.some((qt) => sName.includes(qt) || tName.includes(qt) || rel.label.toLowerCase().includes(qt))) {
        graphChunkBoost.add(rel.chunkId);
      }
    }
  }

  // Reciprocal Rank Fusion (k = 60)
  const bm25Rank = candidates
    .map((_, i) => i)
    .sort((a, b) => bm25Scores[b] - bm25Scores[a]);
  const denseRank = candidates
    .map((_, i) => i)
    .sort((a, b) => denseScores[b] - denseScores[a]);

  const bm25Pos = new Map<number, number>();
  const densePos = new Map<number, number>();
  bm25Rank.forEach((idx, rank) => bm25Pos.set(idx, rank + 1));
  denseRank.forEach((idx, rank) => densePos.set(idx, rank + 1));

  const rrfK = 60;
  let scored: ScoredChunk[] = candidates.map((chunk, i) => {
    const bScore = bm25Scores[i];
    const dScore = denseScores[i];
    const rrf = 1 / (rrfK + (bm25Pos.get(i) || candidates.length)) + 1 / (rrfK + (densePos.get(i) || candidates.length));
    const rerank = computeRerankScore(opts.query, queryTokens, chunk);
    const graphBonus = method === 'graph' && graphChunkBoost.has(chunk.id) ? 0.18 : 0;

    let finalScore = rrf;
    if (method === 'bm25') finalScore = bScore;
    else if (method === 'dense') finalScore = dScore;
    else if (method === 'hybrid') finalScore = rrf;
    else if (method === 'reranked') finalScore = rrf * 18 + rerank * 0.65;
    else if (method === 'graph') finalScore = rrf * 18 + rerank * 0.6 + graphBonus;

    return {
      chunk,
      bm25Score: Number(bScore.toFixed(4)),
      denseScore: Number(dScore.toFixed(4)),
      rrfScore: Number(rrf.toFixed(5)),
      rerankScore: Number(rerank.toFixed(4)),
      finalScore: Number(finalScore.toFixed(4)),
    };
  });

  // Sort and take top 20 candidates for final rerank trim to topK
  scored.sort((a, b) => b.finalScore - a.finalScore);
  const topCandidates = scored.slice(0, 20);
  if (method === 'reranked' || method === 'graph') {
    topCandidates.sort((a, b) => b.finalScore - a.finalScore);
  }
  const selected = topCandidates.slice(0, topK);

  const citations: CitationRecord[] = selected.map((item, idx) => ({
    index: idx + 1,
    chunkId: item.chunk.id,
    documentId: item.chunk.documentId,
    documentTitle: item.chunk.documentTitle,
    section: item.chunk.section,
    page: item.chunk.page,
    sourceUrl: item.chunk.sourceUrl,
    excerpt: item.chunk.text,
    score: item.finalScore,
  }));

  const result: RetrievalResult = {
    scored: selected,
    citations,
    retrievalMs: Math.max(1, Math.round(performance.now() - start)),
    cacheHit: false,
    totalCandidates: candidates.length,
  };

  searchCache.set(cacheKey, { ts: Date.now(), result });
  return result;
}

/**
 * Strip any hallucinated citation numbers outside [1..maxIndex] and report counts.
 */
export function verifyCitationsInText(
  text: string,
  maxIndex: number
): { cleaned: string; verifiedCount: number; rejectedCount: number; usedIndices: number[] } {
  let verifiedCount = 0;
  let rejectedCount = 0;
  const usedSet = new Set<number>();

  const cleaned = text.replace(/\[(\d+)\]/g, (match, numStr) => {
    const n = Number(numStr);
    if (Number.isInteger(n) && n >= 1 && n <= maxIndex) {
      verifiedCount += 1;
      usedSet.add(n);
      return match;
    }
    rejectedCount += 1;
    return '';
  });

  return {
    cleaned: cleaned.replace(/\s+([.,;:])/g, '$1'),
    verifiedCount,
    rejectedCount,
    usedIndices: Array.from(usedSet).sort((a, b) => a - b),
  };
}
