import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const label = 'production-monitor';
const delivered = 'production-monitor-notified';

export async function recordIncident(env, gh, send = fetch) {
  const { SMOKE_RESULT: result, ALERT_WEBHOOK_URL: webhook } = env;
  if (!['success', 'failure'].includes(result)) {throw new Error('Missing smoke result.');}
  const failed = result === 'failure';
  const runUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  const [issue] = JSON.parse(gh('issue', 'list', '--label', label, '--state', 'open', '--json', 'number,labels', '--limit', '1'));
  if (!issue && !failed) {return;}
  let number = issue?.number;
  if (!issue) {
    gh('label', 'create', label, '--color', 'B91C1C', '--force');
    const url = gh('issue', 'create', '--label', label, '--title', 'Production monitoring failed',
      '--body', 'The 15-minute web/API smoke check failed. Investigate the run: ' + runUrl);
    number = Number(new URL(url.trim()).pathname.split('/').pop());
  }
  if (!Number.isSafeInteger(number) || number < 1) {throw new Error('Invalid incident number.');}
  const id = String(number);
  const notified = issue?.labels.some(item => item.name === delivered) ?? false;
  if (failed && issue) {gh('issue', 'comment', id, '--body', 'Production monitoring failed again: ' + runUrl);}

  // Issue creation alone does not prove delivery. Leave failed recoveries open for the next run.
  if (!failed && notified && !webhook) {
    throw new Error('Missing monitor webhook for recovery. Restore the Actions secret before retrying.');
  }
  if (webhook && failed !== notified) {
    if (failed) {gh('label', 'create', delivered, '--color', '006B75', '--force');}
    try {
      if (new URL(webhook).protocol !== 'https:') {throw new Error();}
      const response = await send(webhook, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ service: 'StrawberryApp', status: failed ? 'failure' : 'recovered', runUrl }),
      });
      if (!response.ok) {throw new Error();}
    } catch {
      throw new Error('Monitor webhook delivery failed.');
    }
    if (failed) {gh('issue', 'edit', id, '--add-label', delivered);}
  }
  if (!failed) {gh('issue', 'close', id, '--reason', 'completed', '--comment', 'Production monitoring recovered: ' + runUrl);}
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await recordIncident(process.env, (...args) => execFileSync('gh', [...args, '--repo', process.env.GITHUB_REPOSITORY], { encoding: 'utf8' }));
}
