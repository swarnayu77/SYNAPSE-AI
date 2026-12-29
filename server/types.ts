export type DocumentStatus =
  | 'uploaded'
  | 'extracting'
  | 'chunking'
  | 'embedding'
  | 'indexing'
  | 'ready'
  | 'failed';

export type SourceType = 'pdf' | 'docx' | 'txt' | 'csv' | 'web' | 'github' | 'fixture';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  passwordSalt: string;
  workspaceId: string;
  isGuest?: boolean;
  createdAt: string;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  ownerId: string;
  sourceVersion: number;
  settings: WorkspaceSettings;
  createdAt: string;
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

export interface DocumentRecord {
  id: string;
  workspaceId: string;
  title: string;
  filename: string;
  sourceType: SourceType;
  sourceUrl?: string;
  contentHash: string;
  sizeBytes: number;
  pageCount: number;
  tokenCount: number;
  chunkCount: number;
  status: DocumentStatus;
  needsOcr: boolean;
  isFixture?: boolean;
  errorMessage?: string;
  rawText?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChunkRecord {
  id: string;
  workspaceId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  section: string;
  page?: number;
  rowRange?: string;
  sourceUrl?: string;
  text: string;
  tokenCount: number;
  embedding: number[]; // Normalized 384-dim lexical-semantic vector
  createdAt: string;
}

export interface CitationRecord {
  index: number; // 1-based [1], [2]...
  chunkId: string;
  documentId: string;
  documentTitle: string;
  section: string;
  page?: number;
  sourceUrl?: string;
  excerpt: string;
  score: number;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: 'chat' | 'search' | 'research';
  citations: CitationRecord[];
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

export interface ConversationRecord {
  id: string;
  workspaceId: string;
  userId: string;
  title: string;
  mode: 'chat' | 'search' | 'research';
  selectedDocumentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface GraphEntityRecord {
  id: string;
  workspaceId: string;
  name: string;
  type: 'Method' | 'Dataset' | 'Metric' | 'Concept' | 'Paper' | 'Population' | 'Limitation';
  description: string;
  documentIds: string[];
  chunkIds: string[];
}

export interface GraphRelationRecord {
  id: string;
  workspaceId: string;
  sourceId: string;
  targetId: string;
  label: string;
  chunkId: string;
  documentId: string;
  evidenceQuote: string;
  confidence: number;
}

export interface MemoryRecord {
  id: string;
  workspaceId: string;
  userId: string;
  key: string;
  content: string;
  sourceDocumentId?: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchStepRecord {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  elapsedMs: number;
  evidenceCount: number;
  summary: string;
}

export interface ResearchSessionRecord {
  id: string;
  workspaceId: string;
  userId: string;
  query: string;
  plan: string[];
  selectedDocumentIds: string[];
  webSearchApproved: boolean;
  status: 'planning' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
  steps: ResearchStepRecord[];
  evidenceChunkIds: string[];
  reportId?: string;
  elapsedMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReportRecord {
  id: string;
  workspaceId: string;
  userId: string;
  title: string;
  query: string;
  summary: string;
  methods: string;
  findings: string;
  competingEvidence: string;
  limitations: string;
  recommendations: string;
  references: CitationRecord[];
  markdown: string;
  createdAt: string;
}

export interface TelemetryEventRecord {
  id: string;
  workspaceId: string;
  userId: string;
  kind: 'search' | 'chat' | 'research' | 'compare' | 'graph' | 'ingest';
  retrievalMs: number;
  ttftMs: number;
  generationMs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  cacheHit: boolean;
  createdAt: string;
}

export interface EvalResultRecord {
  id: string;
  workspaceId: string;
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

export interface DatabaseSchema {
  users: UserRecord[];
  workspaces: WorkspaceRecord[];
  documents: DocumentRecord[];
  chunks: ChunkRecord[];
  conversations: ConversationRecord[];
  messages: MessageRecord[];
  entities: GraphEntityRecord[];
  relations: GraphRelationRecord[];
  memories: MemoryRecord[];
  researchSessions: ResearchSessionRecord[];
  reports: ReportRecord[];
  telemetry: TelemetryEventRecord[];
  evalRuns: EvalResultRecord[];
}
