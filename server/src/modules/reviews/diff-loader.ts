import { GitLabDiffError } from '../../adapters/gitlab/client.js';
import type { Container } from '../../platform/container.js';
import type { UnifiedDiff } from '@devdigest/shared';
import { parseUnifiedDiff } from '../../adapters/git/diff-parser.js';
import * as schema from '../../db/schema.js';
import type { ReviewRepository, PullRow } from './repository.js';

/**
 * GitLab checks the remote revision first and only falls back to matching patches.
 * GitHub prefers a real `git diff base...head`; falls
 * back to assembling a synthetic unified diff from the persisted pr_files
 * patches (so the reviewer works even before a clone completes / in tests).
 */
export async function loadDiff(
  container: Container,
  repo: ReviewRepository,
  pull: PullRow,
  repoRow: typeof schema.repos.$inferSelect,
  onGitLabUnavailable?: (error: unknown) => void,
): Promise<UnifiedDiff> {
  if (repoRow.baseUrl && repoRow.baseUrl !== 'https://github.com') {
    let patches;
    try {
      const client = await container.gitlab(repoRow.baseUrl);
      patches = await client.reviewPatches(repoRow, pull.number, pull.headSha);
    } catch (err) {
      if (err instanceof GitLabDiffError) throw err;
      onGitLabUnavailable?.(err);
      const files = await repo.getPrFiles(pull.id);
      if (!files.length || files.some(f => f.patchHeadSha !== pull.headSha)) throw err;
      const cached = fromPatches(files);
      if (!cached.files.length) throw err;
      return cached;
    }
    return fromPatches(patches);
  }
  try {
    const diff = await container.git.diff(
      { baseUrl: repoRow.baseUrl, owner: repoRow.owner, name: repoRow.name },
      pull.base,
      pull.headSha,
    );
    if (diff.files.length > 0) return diff;
  } catch {
    /* fall through to pr_files reconstruction */
  }
  return diffFromPrFiles(repo, pull.id);
}

/** Reconstruct a UnifiedDiff from persisted pr_files patches. */
export async function diffFromPrFiles(repo: ReviewRepository, prId: string): Promise<UnifiedDiff> {
  return fromPatches(await repo.getPrFiles(prId));
}

function fromPatches(files: { path: string; patch: string | null }[]): UnifiedDiff {
  const parts: string[] = [];
  for (const f of files) {
    if (!f.patch) continue;
    parts.push(`diff --git a/${f.path} b/${f.path}`);
    parts.push(`--- a/${f.path}`);
    parts.push(`+++ b/${f.path}`);
    parts.push(f.patch);
  }
  return parseUnifiedDiff(parts.join('\n'));
}
