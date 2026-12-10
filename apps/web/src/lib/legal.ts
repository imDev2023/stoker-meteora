/**
 * The site's legal words in one place (#156): the welcome on a first visit, the launch and trade disclaimers, the
 * footer's risk sentence and the risk and terms pages read the same strings, so the excluded regions (confirmed by the
 * owner) and the risk sentence are changed once. The welcome's own lines are the open half of the pitch, one plain
 * risk sentence and the regions as a notice; the shape was learned from a competitor's welcome, never its words.
 */

/**
 * The regions the site is not offered in, as a phrase after "in": one list for the whole site and every visitor,
 * whatever chains they are shown. Switzerland is on it because the issuer restricts Stock Tokens there, and ADR 0028
 * gives it to the list "for the whole site" (owner, 2026-12-10; until then only a visitor shown an EVM chain read it).
 * Nothing is withheld in any of them: the notice names them (ADR 0014).
 */
export const EXCLUDED_REGIONS = "the United States, the United Kingdom, Canada, Switzerland or sanctioned countries";

/** The same list in the one-row footer's short form, after "Not for". */
export const EXCLUDED_REGIONS_SHORT = "the US, UK, Canada, Switzerland or sanctioned countries";

/**
 * When the three legal pages (terms, privacy, risk) last changed, as each says under its title: one date for the three,
 * moved whenever the text of any of them is.
 */
export const LEGAL_UPDATED = "10 December 2026";

/** The footer's one bold sentence, and the risk page's first. */
export const RISK_SENTENCE = "Coins launched here are speculative and can lose all their value.";

/**
 * The browser's record that the visitor accepted the disclaimer: set by the welcome's Continue (or its Escape or a
 * press outside it, since the gate blocks nothing), and by the launch and trade disclaimers, which stand in when the
 * record is gone. The UI suite sets it before every page load, so no baseline carries the welcome.
 */
export const DISCLAIMER_KEY = "launchpad.disclaimer.v1";

export const WELCOME = {
  title: "Welcome to Stoker",
  lines: [
    "Anyone can launch a coin here, paired with the asset they choose, and anyone can trade it from the first second.",
    "Coins are their creators', not ours. A price can fall to zero, and nothing on this site is advice.",
    `Not for people in ${EXCLUDED_REGIONS}.`,
  ],
  button: "Continue",
} as const;
