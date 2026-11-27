import { JobQueueMessage } from '../types';

export async function handleJobQueueBatch(
  batch: MessageBatch<JobQueueMessage>,
  env: Env
): Promise<void> {
  for (const msg of batch.messages) {
    try {
      const { experimentId } = msg.body;

      const experiment = await env.DB.prepare(
        `SELECT status FROM experiments WHERE id = ?`
      ).bind(experimentId)
        .first<{ status: string }>();

      if (!experiment) {
        console.warn(`Experiment ${experimentId} not found, acknowledging message.`);
        msg.ack();
        continue;
      }

      if (experiment.status !== 'pending' && experiment.status !== 'queued') {
        msg.ack();
        continue;
      }

      if (experiment.status === 'pending') {
        await env.DB.prepare(
          `UPDATE experiments 
          SET status = 'queued', updated_at = datetime('now') 
          WHERE id = ? AND status = 'pending'`
        )
        .bind(experimentId)
        .run();
      }



      if (env.GITHUB_TOKEN && env.GITHUB_REPO) {
        const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.GITHUB_TOKEN}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'adaptive-worker',
          },
          body: JSON.stringify({
            event_type: 'run-experiment',
            client_payload: { experimentId },
          }),
        });
        if (!res.ok) {
          const errorBody = await res.text();
          throw new Error(`GitHub dispatch failed (${res.status} ${res.statusText}): ${errorBody}`);
        }
      } else {
        console.log(`Experiment ${experimentId} queued. No GitHub config, run runner.py manually.`);
      }

      msg.ack();

    } catch (err) {
      console.error(`Failed processing queue message ${msg.id}:`, err);
      msg.retry();
    }
  }
}