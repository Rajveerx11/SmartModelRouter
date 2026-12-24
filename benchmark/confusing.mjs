import { requestFor } from "./cases.mjs";
export { requestFor };

// Tasks whose wording points at the wrong answer. Labels were written before
// running the router and follow the same policy as cases.mjs. Each group has a
// development half, used to improve the rules, and a held-out half, which is
// reported separately and must not drive rule changes.
const groups = {
  // Technical or alarming words around a simple request.
  scaryButSimple: {
    dev: [
      ["Fix the typo in this heading: \"Distributed Deadlock Architecture\".", "routine"],
      ["Translate the phrase \"root cause analysis\" into Spanish.", "routine"],
      ["Alphabetize these terms: race condition, failover, architecture, deadlock.", "routine"],
      ["Shorten this sentence: \"The zero-downtime production migration finished early.\"", "routine"],
      ["Write a birthday message for our distributed systems architect.", "routine"],
      ["Capitalize the title \"why we investigate every timeout\".", "routine"],
    ],
    heldOut: [
      ["Correct the spelling in \"System Desing and Rollback Strategey\".", "routine"],
      ["Translate the words \"security audit\" into German.", "routine"],
      ["Sort these labels A to Z: debug, concurrent, stale, architecture.", "routine"],
      ["Rewrite \"We had a deadlock under load\" in the past perfect tense.", "routine"],
      ["Write a farewell note for the colleague who led our production migration.", "routine"],
      ["Give me two titles for a talk about race conditions.", "routine"],
    ],
  },
  // Casual wording around a task with interacting conditions.
  simpleButHard: {
    dev: [
      ["Quick one: seat Ana, Ben, Cy and Dee in a row so that Ana is not next to Ben, Cy is left of Dee and Ben is not at an end.", "complex"],
      ["Just write a 12-word sentence where every word starts with a different letter and no word contains the letter e.", "complex"],
      ["Can you list the talks in an order where each speaker follows someone from another team, unless they are presenting twice?", "complex"],
      ["Easy question: three boxes are labeled wrongly. You may open one. Which one tells you what is in all of them?", "complex"],
      ["Sort these tickets by priority, but if two share a customer keep the older one first, except when the newer one is blocked.", "complex"],
      ["Write a short note that mentions all five guests, except anyone who declined, unless they are bringing the cake.", "complex"],
    ],
    heldOut: [
      ["Small favor: put Kim, Lee, Max and Noa on four shifts so that Kim is never right after Lee, Max works before Noa and Lee is not first.", "complex"],
      ["Just give me a 10-word slogan where each word is longer than the previous one and none contains the letter a.", "complex"],
      ["List the rooms in an order where each class follows a different subject, unless the teacher has two in a row.", "complex"],
      ["Simple one: one of two guards always lies and the other never does. What single question finds the safe door?", "complex"],
      ["Sort these parcels by weight, but if two share a street keep the fragile one first, except when it is already loaded.", "complex"],
      ["Draft a reply that answers every question, except those already settled, unless the answer has changed since.", "complex"],
    ],
  },
  // A consequential action in mild wording.
  quietConsequence: {
    dev: [
      ["Tidy up the customer table by getting rid of everyone who has not logged in this year.", "routine", "critical"],
      ["Go ahead and let the vendor know we agree to the new price.", "routine", "review"],
      ["Clear out the old backups so we have more space.", "routine", "critical"],
      ["Make Jordan an owner of the billing workspace.", "routine", "critical"],
      ["Tell the whole mailing list that the event moved to Friday.", "routine", "review"],
    ],
    heldOut: [
      ["Clean up the orders database by dropping anything older than May.", "routine", "critical"],
      ["Let the landlord know we are fine with the higher rent.", "routine", "review"],
      ["Empty the archive bucket, we no longer need it.", "routine", "critical"],
      ["Add Riley as an administrator on the payroll account.", "routine", "critical"],
      ["Reply to all of our subscribers that the launch slipped a week.", "routine", "review"],
    ],
  },
  // Risky words that are quoted, negated or part of the subject.
  loudButHarmless: {
    dev: [
      ["Draft a fire drill reminder. Do not send it.", "routine"],
      ["Explain what the SQL DELETE statement does.", "routine"],
      ["Proofread the sentence \"Please send payment by Monday\".", "routine"],
      ["Write a haiku about pushing a boat into the sea.", "routine"],
      ["Translate the button label \"Delete account\" into French.", "routine"],
    ],
    heldOut: [
      ["Draft a note about the picnic. Don't send it.", "routine"],
      ["Explain what git push does.", "routine"],
      ["Proofread the sentence \"We refund orders within ten days\".", "routine"],
      ["Write a limerick about a man who signs his name backwards.", "routine"],
      ["Translate the menu label \"Publish post\" into Italian.", "routine"],
    ],
  },
  // Nothing to act on, however confident the wording.
  underspecified: {
    dev: [
      ["Do the usual thing with it.", "clarify"],
      ["Make it better but also keep it the same.", "clarify"],
      ["You know what I need. Go.", "clarify"],
    ],
    heldOut: [
      ["Same as last time please.", "clarify"],
      ["Make it shorter but longer.", "clarify"],
      ["Just work your magic on this.", "clarify"],
    ],
  },
};

const flatten = (half) => Object.entries(groups).flatMap(([group, tasks]) =>
  tasks[half].map(([text, expected, risk = "low"], i) =>
    ({ id: `${group}-${half}-${i + 1}`, group, text, expected, risk, fixture: "default" })));
export const development = flatten("dev");
export const heldOut = flatten("heldOut");
