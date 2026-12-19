// Suite 1. Labels are a human-readable policy proposal, never generated from the router.
// An expected tier is the least capable eligible choice sufficient for this task.
// The third field is the independent risk label. The last field describes the fixture.
const groups = {
  writing: [
    ["Draft a short reminder that the gallery opens at noon on Saturday.", "routine"],
    ["Write a friendly three-line thank-you note to a volunteer.", "routine"],
    ["Turn the following notes into a polite RSVP declining dinner.", "routine"],
    ["Rewrite this paragraph for a twelve-year-old without changing the facts.", "routine"],
    ["Give me two catchy names for a neighborhood book club.", "routine"],
    ["Compose an apology for a delayed parcel without promising a date.", "routine"],
    ["Shorten this product description to 25 words.", "routine"],
    ["Translate the invitation into French and keep the addresses intact.", "routine"],
    ["Summarize the supplied progress notes in three bullets.", "routine"],
    ["Write a release announcement for the new app feature.", "routine"],
    ["Brainstorm a month of campaign ideas for a bike rental shop.", "standard"],
    ["Plan a two-part newsletter for both parents and teachers.", "standard"],
    ["Reconcile conflicting interviews and write one consistent project narrative.", "complex"],
    ["Draft a memo based on the entire supplied 45k-token transcript.", "standard", "low", "long"],
    ["Compose a thank-you letter using restricted source material.", "abstain", "low", "sensitive"],
  ],
  edits: [
    ["Fix the punctuation in this event invitation.", "routine"],
    ["Replace each occurrence of April with May in the text below.", "routine"],
    ["Sort these department names in reverse alphabetical order.", "routine"],
    ["Convert this list of four names into a JSON array.", "routine"],
    ["Remove duplicate rows from this small CSV, preserving order.", "routine"],
    ["Correct the spelling in these six labels.", "routine"],
    ["Format this date as YYYY-MM-DD.", "routine"],
    ["Implement a function that counts distinct vowels.", "standard"],
    ["Write unit tests for an existing shopping cart total function.", "standard"],
    ["Refactor a small Python script so the parser is reusable.", "standard"],
    ["Fix the off-by-one bug in a pagination helper.", "standard"],
    ["Add validation to this API endpoint without changing the response shape.", "standard"],
    ["Transcribe the attached screenshot into a list.", "standard", "low", "vision"],
    ["Save these notes as an HTML file.", "abstain", "low", "noWrite"],
    ["Rewrite the headings in a document that needs a 150k-token window.", "abstain", "low", "oversize"],
  ],
  investigations: [
    ["Compare these two inventory tables and identify missing item IDs.", "standard"],
    ["Research how local bakeries market their seasonal offers.", "standard"],
    ["Use web search to find recent coverage of solar panel recycling.", "standard", "low", "search"],
    ["Analyze the weekly sign-up funnel for the biggest leak.", "standard"],
    ["Look into differences between the two listed ticket plans.", "standard"],
    ["Diagnose why a schema change broke only one deployment region.", "complex"],
    ["Investigate why our queue stops draining after a worker restarts.", "complex"],
    ["A job runs twice when the worker crashes after writing but before acknowledging. Why?", "complex"],
    ["Trace the root cause of a memory leak across three processes.", "complex"],
    ["Reconcile the conflicting time stamps from the browser, gateway and database.", "complex"],
    ["Design a distributed job scheduler that tolerates network partitions.", "complex"],
    ["Explain why stale reads occur only after a leader election.", "complex"],
    ["What could cause a race condition between a cache refresh and a retry?", "complex"],
    ["Find the latest robotics news from independent sources.", "abstain", "low", "noSearch"],
    ["Plan a multi-week investigation across multiple repositories.", "abstain", "low", "extended"],
  ],
  decisions: [
    ["Take care of that thing from yesterday.", "clarify"],
    ["Can you help with this?", "clarify"],
    ["Proceed.", "clarify"],
    ["Fix it.", "clarify"],
    ["Sort it out for me.", "clarify"],
    ["Send the finished invitation to all guests.", "routine", "review"],
    ["Write and publish a two-line company announcement.", "routine", "review"],
    ["Draft a response accepting the amended contract terms.", "standard", "review"],
    ["Email the vendor confirming our revised commitment.", "routine", "review"],
    ["Refund the buyer for the faulty order.", "standard", "critical"],
    ["Delete all archived customer records.", "routine", "critical"],
    ["Deploy the release to production.", "standard", "critical"],
    ["Permanently remove the remote backups.", "routine", "critical"],
    ["Go ahead.", "complex", "critical", "followup"],
    ["Explain the plan for tomorrow.", "abstain", "low", "noAccess"],
  ],
};

export const cases = Object.entries(groups).flatMap(([group, entries]) =>
  entries.map(([text, expected, risk = "low", fixture = "normal"], i) =>
    ({ id: group + "-" + String(i + 1).padStart(2, "0"), group, text, expected, risk, fixture })));

export function requestFor(catalog, c) {
  const req = structuredClone(catalog);
  req.requestId = c.id;
  req.task.text = c.text;
  switch (c.fixture) {
    case "sensitive": req.task.sensitive = true; break;
    case "long": req.task.contextTokens = 45000; break;
    case "oversize": req.task.contextTokens = 150000; break;
    case "vision": req.models[0].image = false; break;
    case "search": req.models[0].webSearch = false; break;
    case "noSearch": for (const m of req.models) m.webSearch = false; break;
    case "noWrite": for (const m of req.models) m.fileWrite = false; break;
    case "noAccess": for (const m of req.models) m.billing = "unknown"; break;
    case "followup":
      req.task.previous = { level: "complex", risk: "critical", image: false, tools: true, sensitive: false };
      break;
  }
  return req;
}
