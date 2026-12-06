import { randomUUID } from 'node:crypto';

type Result = { status: 'pending' } | { status: 'complete'; error?: string };
interface Job {
  result: Result;
  finishedAt?: number;
}

const jobs = new Map<string, Job>();
const active = new Map<string, { id: string; pending: Promise<void> }>();
const retainMs = 15 * 60_000;

export function getManualJob(id: string) {
  const job = jobs.get(id);
  if (job?.finishedAt && Date.now() - job.finishedAt > retainMs) {
    jobs.delete(id);
    return;
  }
  return job?.result;
}

export function enqueueManualJob(key: string, action: () => Promise<string | undefined>) {
  const existing = active.get(key);
  if (existing) return existing.id;
  if (active.size >= 16) return;
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.finishedAt && (now - job.finishedAt > retainMs || jobs.size >= 128)) jobs.delete(id);
  }
  const id = randomUUID();
  const job: Job = { result: { status: 'pending' } };
  jobs.set(id, job);
  const pending = Promise.resolve().then(action).then(
    error => { job.result = { status: 'complete', error }; },
    () => { job.result = { status: 'complete', error: 'Could not generate the screen image' }; },
  ).finally(() => {
    job.finishedAt = Date.now();
    active.delete(key);
  });
  active.set(key, { id, pending });
  return id;
}

export async function waitForManualJobs() {
  await Promise.allSettled(Array.from(active.values(), job => job.pending));
}
