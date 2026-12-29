export interface FixturePaper {
  filename: string;
  title: string;
  sourceUrl: string;
  sections: Array<{
    page: number;
    section: string;
    text: string;
  }>;
}

export const SAMPLE_FIXTURE_PAPERS: FixturePaper[] = [
  {
    filename: 'chen-2025-sparse-clinical-attention.txt',
    title: 'Adaptive Sparse Attention for Long-Context Clinical Notes (Chen et al., 2025)',
    sourceUrl: 'https://arxiv.example.org/abs/2501.04192',
    sections: [
      {
        page: 1,
        section: 'Abstract',
        text: 'We evaluate Adaptive Sparse Attention (ASA-Net) on 12,400 longitudinal inpatient notes drawn from the MIMIC-IV v2.2 clinical subset. Across multi-label ICD-10 diagnosis prediction and clinical QA, ASA-Net achieves 91.4% accuracy (macro-F1 0.89) while reducing GPU memory footprint by 38% compared to full quadratic self-attention. All experiments run on sequences up to 32,768 tokens using a 140M-parameter encoder fine-tuned for 5 epochs.',
      },
      {
        page: 2,
        section: '2. Dataset and Population',
        text: 'Our evaluation uses exclusively de-identified ICU discharge summaries from Beth Israel Deaconess Medical Center (MIMIC-IV v2.2, adult patients aged 18–89, median stay 4.2 days). We exclude pediatric encounters and outpatient primary care notes. Labels were adjudicated by two board-certified intensivists with Cohen kappa 0.86.',
      },
      {
        page: 3,
        section: '3. Methodology',
        text: 'ASA-Net combines local sliding windows (w = 512 tokens) with learned top-k global routing blocks (k = 64). During retrieval-augmented evaluation, chunks are segmented at 500 tokens with 75-token overlap and ranked by dense bi-encoder similarity without a cross-encoder reranker. Training uses AdamW with learning rate 3e-5 and batch size 16.',
      },
      {
        page: 4,
        section: '4. Results',
        text: 'On MIMIC-IV v2.2 clinical QA, ASA-Net reaches 91.4% exact-match accuracy and 0.89 macro-F1, outperforming dense sliding-window baselines (84.9% accuracy, 0.81 macro-F1) by 6.5 percentage points. End-to-end latency averages 142 ms per query on an NVIDIA A100 GPU. Memory reduction scales linearly beyond 8K tokens.',
      },
      {
        page: 5,
        section: '5. Limitations',
        text: 'Because our corpus originates from a single tertiary hospital ICU, generalization to general biomedical literature, outpatient settings, or non-English clinical records remains untested. Furthermore, top-k sparse routing occasionally drops distant numeric lab values referenced only once in early admission notes.',
      },
    ],
  },
  {
    filename: 'patel-2026-dense-retrieval-biomedqa.txt',
    title: 'Dense Sliding-Window Retrieval vs. Sparse Attention in Biomedical QA (Patel & Nair, 2026)',
    sourceUrl: 'https://arxiv.example.org/abs/2602.08814',
    sections: [
      {
        page: 1,
        section: 'Abstract',
        text: 'We benchmark Dense Sliding-Window Retrieval with Cross-Encoder Reranking (DSW-Rerank) against sparse attention variants on PubMedQA-Extended, comprising 18,500 peer-reviewed biomedical abstracts and full-text methods sections. DSW-Rerank attains 86.2% accuracy (macro-F1 0.84) and outperforms our reproduction of sparse routing (82.7% accuracy) by 3.5 percentage points when answering yes/no/maybe causal questions.',
      },
      {
        page: 2,
        section: '2. Dataset and Population',
        text: 'Unlike inpatient EHR studies, PubMedQA-Extended samples randomized controlled trials and cohort studies across oncology, cardiology, and pharmacology published between 2018 and 2025. The evaluation set contains no ICU discharge summaries or patient-level vital sign trajectories. Ground-truth labels follow the original PubMedQA consensus protocol.',
      },
      {
        page: 3,
        section: '3. Methodology',
        text: 'DSW-Rerank pairs BM25 lexical scoring with BAAI/bge-small-en-v1.5 dense embeddings fused via Reciprocal Rank Fusion (k = 60). The top 20 candidates are reranked using BAAI/bge-reranker-base before passing 6 excerpts to the generator. We match sequence length at 32,768 tokens and evaluate both accuracy and macro-F1 on identical hardware (NVIDIA RTX 3050 Laptop GPU and A100 server).',
      },
      {
        page: 4,
        section: '4. Results',
        text: 'On PubMedQA-Extended, DSW-Rerank achieves 86.2% accuracy (0.84 macro-F1) with 380 ms median CPU reranking latency (94 ms on A100). Sparse routing (re-implemented without domain-specific ICU pretraining) records 82.7% accuracy (0.79 macro-F1) and exhibits a 19% drop in recall when evidence spans multiple distant tables. Both pipelines confirm that 500-token chunks with 75-token overlap improve recall over non-overlapping blocks.',
      },
      {
        page: 5,
        section: '5. Limitations',
        text: 'Cross-encoder reranking introduces noticeable latency overhead on consumer CPU hardware without batching. Our benchmark does not evaluate single-hospital electronic health records such as MIMIC-IV, so direct numerical comparison against ICU-only accuracy figures should be treated cautiously due to dataset, population, and task formulation differences.',
      },
    ],
  },
];

export interface EvalFixtureQuery {
  query: string;
  relevantKeywords: string[];
}

export const EVAL_FIXTURE_QUERIES: EvalFixtureQuery[] = [
  {
    query: 'Which paper reports higher accuracy on its primary benchmark?',
    relevantKeywords: ['91.4%', '86.2%', 'accuracy', 'macro-f1'],
  },
  {
    query: 'What dataset and patient population did each study evaluate on?',
    relevantKeywords: ['mimic-iv', 'pubmedqa-extended', 'icu', 'randomized controlled trials'],
  },
  {
    query: 'What chunk size and overlap improved retrieval recall?',
    relevantKeywords: ['500', '75-token overlap', 'overlap'],
  },
  {
    query: 'What limitations affect generalization and distant numeric values?',
    relevantKeywords: ['single tertiary hospital', 'drops distant numeric', 'cpu hardware'],
  },
  {
    query: 'How does latency compare on GPU vs CPU reranking?',
    relevantKeywords: ['142 ms', '380 ms', '94 ms', 'latency'],
  },
];
