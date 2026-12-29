export interface UserProfile {
  id: string;
  email: string;
  name: string;
  workspaceId: string;
  isGuest?: boolean;
}

export interface WorkspaceSettings {
  theme: 'light' | 'dark';
  dailyQueryLimit: number;
  dailyTokenCeiling: number;
  monthlyBudgetInr: number;
  inputPricePerM: number;
  outputPricePerM: number;
  usdToInr: number;
  memoryOptIn: boolean;
  discloseExternalSend: boolean;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  settings: WorkspaceSettings;
  sourceVersion?: number;
}

export interface DocumentItem {
  id: string;
  workspaceId: string;
  title: string;
  filename: string;
  sourceType: 'pdf' | 'docx' | 'txt' | 'csv' | 'web' | 'github' | 'fixture';
  sourceUrl?: string;
  contentHash: string;
  sizeBytes: number;
  pageCount: number;
  tokenCount: number;
  chunkCount: number;
  status: 'uploaded' | 'extracting' | 'chunking' | 'embedding' | 'indexing' | 'ready' | 'failed';
  needsOcr: boolean;
  isFixture?: boolean;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChunkItem {
  id: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  section: string;
  page?: number;
  rowRange?: string;
  sourceUrl?: string;
  text: string;
  tokenCount: number;
}

export interface CitationItem {
  index: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  section: string;
  page?: number;
  sourceUrl?: string;
  excerpt: string;
  score: number;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: 'chat' | 'search' | 'research';
  citations: CitationItem[];
  verifiedCitationsCount?: number;
  rejectedCitationsCount?: number;
  retrievalMs?: number;
  ttftMs?: number;
  generationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheHit?: boolean;
  insufficientEvidence?: boolean;
  createdAt: string;
}

export interface ConversationItem {
  id: string;
  title: string;
  mode: 'chat' | 'search' | 'research';
  selectedDocumentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ComparisonClaim {
  topic: string;
  verdict: 'contradiction' | 'different_scope' | 'agreement' | 'insufficient_evidence';
  explanation: string;
  checks: {
    units: string;
    dates: string;
    populations: string;
    definitions: string;
    methods: string;
  };
  paperA?: {
    documentId: string;
    documentTitle: string;
    chunkId: string;
    section: string;
    page?: number;
    excerpt: string;
    claim: string;
  };
  paperB?: {
    documentId: string;
    documentTitle: string;
    chunkId: string;
    section: string;
    page?: number;
    excerpt: string;
    claim: string;
  };
}

export interface GraphEntity {
  id: string;
  name: string;
  type: 'Method' | 'Dataset' | 'Metric' | 'Concept' | 'Paper' | 'Population' | 'Limitation';
  description: string;
  documentIds: string[];
  chunkIds: string[];
}

export interface GraphRelation {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  chunkId: string;
  documentId: string;
  evidenceQuote: string;
  confidence: number;
  chunk?: {
    id: string;
    documentId: string;
    documentTitle: string;
    section: string;
    page?: number;
    text: string;
  } | null;
}

export interface MemoryItem {
  id: string;
  key: string;
  content: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  elapsedMs: number;
  evidenceCount: number;
  summary: string;
}

export interface ResearchSession {
  id: string;
  query: string;
  plan: string[];
  selectedDocumentIds: string[];
  webSearchApproved: boolean;
  status: 'planning' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
  steps: ResearchStep[];
  evidenceChunkIds: string[];
  reportId?: string;
  elapsedMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReportItem {
  id: string;
  title: string;
  query: string;
  summary: string;
  methods: string;
  findings: string;
  competingEvidence: string;
  limitations: string;
  recommendations: string;
  references: CitationItem[];
  markdown: string;
  createdAt: string;
}

export interface EvalRun {
  id: string;
  runAt: string;
  config: string;
  methods: Array<{
    name: string;
    precisionAt5: number;
    recallAt5: number;
    mrr: number;
    ndcgAt5: number;
    avgLatencyMs: number;
    estimatedCostUsd: number;
  }>;
}

export interface AnalyticsResponse {
  summary: {
    documentCount: number;
    failedDocumentCount: number;
    chunkCount: number;
    indexedTokens: number;
    graphNodes: number;
    graphEdges: number;
    retrievalP50Ms: number | null;
    retrievalP95Ms: number | null;
    avgTtftMs: number | null;
    avgGenerationMs: number | null;
    cacheHits: number;
    totalRequests: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    estimatedCostUsd: number;
    estimatedCostInr: number;
    monthlyBudgetInr: number;
  };
  recentEvents: Array<{
    id: string;
    kind: string;
    retrievalMs: number;
    ttftMs: number;
    generationMs: number;
    tokens: number;
    cacheHit: boolean;
    createdAt: string;
  }>;
  evalRuns: EvalRun[];
}
