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

        if(env.GITHUB_TOKEN && env.GITHUB_REPO){
            await fetch('https://api.github.com/repos/${env.GITHUB_REPO}/dispaches', {
                method: 'POST',
                headers:{
                    Authorization: 'Bearer ${env.GITHUB_TOKEN}',
                    Accept: ' application/vnd.github+json',
                    'User-Agent': 'adaptive-worker',
                },
                body: JSON.stringify({
                    event_type: 'run-experiment',
                    client_payload: { experimentId },
                }),
            });
        }

      msg.ack();
      
    } catch (err) {
      console.error(`Failed processing queue message ${msg.id}:`, err);
      msg.retry();
    }
  }
}