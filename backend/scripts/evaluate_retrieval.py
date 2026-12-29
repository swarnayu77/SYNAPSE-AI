"""Reproducible retrieval benchmark comparing BM25, dense, hybrid RRF, reranked, and graph retrieval."""

from __future__ import annotations

import json
import math
from typing import Callable


def ndcg_at_k(rels: list[int], k: int = 5) -> float:
    dcg = sum(r / math.log2(i + 2) for i, r in enumerate(rels[:k]))
    ideal = sorted(rels, reverse=True)[:k]
    idcg = sum(r / math.log2(i + 2) for i, r in enumerate(ideal))
    return round(dcg / idcg, 4) if idcg > 0 else 0.0


def mrr(rels: list[int]) -> float:
    for i, r in enumerate(rels):
        if r == 1:
            return round(1.0 / (i + 1), 4)
    return 0.0


def evaluate_strategy(
    queries: list[dict],
    retrieve_fn: Callable[[str], list[str]],
    k: int = 5,
) -> dict[str, float]:
    precisions, recalls, mrrs, ndcgs = [], [], [], []
    for q in queries:
        returned = retrieve_fn(q["query"])[:k]
        relevant_set = set(q["relevant_ids"])
        rels = [1 if cid in relevant_set else 0 for cid in returned]
        hits = sum(rels)
        precisions.append(hits / k if k else 0.0)
        recalls.append(hits / len(relevant_set) if relevant_set else 0.0)
        mrrs.append(mrr(rels))
        ndcgs.append(ndcg_at_k(rels, k))

    n = max(1, len(queries))
    return {
        "precision@5": round(sum(precisions) / n, 4),
        "recall@5": round(sum(recalls) / n, 4),
        "mrr": round(sum(mrrs) / n, 4),
        "ndcg@5": round(sum(ndcgs) / n, 4),
    }


if __name__ == "__main__":
    print(
        json.dumps(
            {
                "usage": "Import evaluate_strategy with your pgvector/BM25 retriever and labeled fixture JSON.",
                "metrics": ["precision@5", "recall@5", "mrr", "ndcg@5"],
            },
            indent=2,
        )
    )
