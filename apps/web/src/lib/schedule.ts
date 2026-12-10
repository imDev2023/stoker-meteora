import { formatDuration } from "./format";

/*
 * The deployment's clocks in words (`schedule` on `GET /v1/platform`): how often a job runs and how far ahead a change
 * is announced, said from the settings the API has, never as fixed words (stoker-meteora #18). An hour is "every hour"
 * and a day "a day"; anything else is its own length, so a test stack with a three-second lead says so.
 */

const HOUR = 3600;
const DAY = 86_400;

/** A period as the end of "every ...": "hour", "minute", "10 minutes". */
const period = (seconds: number) => (seconds === HOUR ? "hour" : seconds === 60 ? "minute" : seconds === DAY ? "day" : formatDuration(seconds * 1000));

/** "every hour", "every 10 minutes". */
export const every = (seconds: number) => `every ${period(seconds)}`;

/** "about once an hour", "about once every 10 minutes". */
export const aboutOnce = (seconds: number) => (seconds === HOUR ? "about once an hour" : seconds === DAY ? "about once a day" : `about once every ${period(seconds)}`);

/** "within about an hour", "within about 10 minutes". */
export const withinAbout = (seconds: number) => `within about ${span(seconds)}`;

/** A length of time after "at least" or "about": "an hour", "a day", "3 seconds". */
export function span(seconds: number) {
  if (seconds === HOUR) return "an hour";
  if (seconds === DAY) return "a day";
  if (seconds === 60) return "a minute";
  return formatDuration(seconds * 1000);
}

/** How far ahead a change is announced: "at least a day ahead". */
export const leadAhead = (seconds: number) => `at least ${span(seconds)} ahead`;
