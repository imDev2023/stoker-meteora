// How often a Cron Trigger fires, worked out from its own expression, so a page that says "every hour" says it from
// the schedule the Worker really has (`CRONS` in ./index.ts, which the lint holds to wrangler.jsonc) and never from a
// second constant that could drift from it (stoker-meteora #18).

// The seconds between two firings of a five-field cron expression of the shapes this Worker uses: every minute
// ("* * * * *"), every N minutes (a minute field of "*" over N), or once an hour at a fixed minute ("15 * * * *").
// Anything else is refused, so a new shape is read here before a page states it.
export function cronEverySeconds(expression: string): number {
  const [minute, ...rest] = expression.trim().split(/\s+/);
  const unknown = () => new Error(`cron expression "${expression}" is not one whose period is known`);
  if (minute === undefined || rest.length !== 4 || rest.some((field) => field !== "*")) throw unknown();
  if (minute === "*") return 60;
  const step = /^\*\/(\d+)$/.exec(minute);
  if (step) return Number(step[1]) * 60;
  if (/^\d+$/.test(minute)) return 3600;
  throw unknown();
}
