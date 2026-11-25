import { JobQueueMessage } from '../types';

export async function handleJobQueueBatch(
  batch: MessageBatch<JobQueueMessage>,
  env: Env
): Promise<void> {
  for (const msg of batch.messages) {
    try {
      const { experimentId } = msg.body;

      await env.DB.prepare(
        `UPDATE experiments
         SET status = 'queued', updated_at = datetime('now')
         WHERE id = ? AND status = 'pending'`
      )
        .bind(experimentId)
        .run();

      msg.ack();
    } catch (err) {
      console.error(`Failed processing queue message ${msg.id}:`, err);
      msg.retry();
    }
  }
}