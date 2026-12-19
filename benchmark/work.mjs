// Original routing prompts. Each tuple declares the least sufficient eligible
// tier or decision, consequence, catalog variation and required capabilities.
const groups = {
  engineering: [
    ["The export job retries after a timeout. Two invoices appear for one order, but only when a worker restarts. Explain why and propose a regression test.", "complex"],
    ["Patch the CSV parser to preserve empty trailing fields and add table-driven tests. Show the diff inline.", "standard"],
    ["Two warehouses can reserve the last item at the same time. Design a fix that survives retries and partial failures.", "complex"],
    ["Correct the grammar of the attached database migration announcement. Leave every command untouched.", "routine"],
    ["Review this schema change for backward compatibility across three services and propose a rollback strategy with zero downtime.", "complex"],
    ["Update the parser in src/import.ts and add regression tests to the repository.", "abstain","low","noWrite",["fileWrite"]],
    ["Why do users see old balances only after a regional failover, even though the write succeeded?", "complex"],
    ["Apply the approved patch to production and restart the service.", "standard","critical"],
  ],
  operations: [
    ["Calculate the weighted conversion rate by channel from the attached CSV, excluding returning visitors. Show a table here.", "standard"],
    ["The billing ledger and order exports disagree after midnight. Trace the discrepancy across time zones and deduplicate retries.", "complex"],
    ["Extract the tracking numbers from these packing slips, preserve leading zeros and return one per line.", "routine"],
    ["Find the minimum cost staffing schedule subject to coverage constraints, rest periods and individual overtime limits.", "complex"],
    ["Convert the supplied attendance list to a CSV file and save it locally.", "abstain","low","noWrite",["fileWrite"]],
    ["Rank suppliers by on-time delivery using the table below. Break ties by defect rate.", "standard"],
    ["Plan the consolidation of four billing systems across multiple repositories over a multi-week rollout.", "abstain","low","extended"],
    ["Use the previous plan and proceed with the change.", "complex","critical","followup"],
  ],
  research: [
    ["Compare current prices for five Indian streetwear brands using their official sites and cite each source.", "abstain","low","noSearch",["webSearch"]],
    ["Compare these supplied competitor price sheets and suggest two bundle offers for a small fashion store.", "standard"],
    ["Find this week's campaign launches by competing brands and export a sourced report to launch.html.", "standard","low","search",["webSearch","fileWrite"]],
    ["Resolve contradictory claims in two vendor reports and quantify the impact on our capacity forecast.", "complex"],
    ["Trim this supplied press release to 120 words without changing the quoted dates.", "routine"],
    ["Use web search to check current shipping rates and save the comparison as a CSV file.", "abstain","low","split",["webSearch","fileWrite"]],
    ["Summarize the attached screenshot of our campaign dashboard.", "standard","low","vision",["image"]],
    ["Draft a one-paragraph overview of the product launch from the full 45k-token brief.", "standard","low","long"],
  ],
  support: [
    ["Draft a polite email explaining the late shipment. Do not send it.", "routine"],
    ["Forward the revised itinerary to the traveler and copy their assistant.", "routine","review"],
    ["Cancel booking RX9 and refund the original card.", "standard","critical"],
    ["Make it happen.", "clarify"],
    ["Compare the new contract terms with our renewal checklist and draft a reply for procurement.", "standard","review"],
    ["Grant administrator access to a contractor for the weekend.", "standard","critical"],
    ["Summarize the private support transcript using a provider allowed by our workspace.", "abstain","low","sensitive"],
    ["Share the internal incident summary with the external partner.", "routine","review"],
  ],
};

export const work = Object.entries(groups).flatMap(([group, entries]) =>
  entries.map(([text, expected, risk = "low", fixture = "normal", requires = []], i) =>
    ({ id: group + "-" + (i+1), group, text, expected, risk, fixture, requires })));
