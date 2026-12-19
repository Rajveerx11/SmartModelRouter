import { isDeepStrictEqual } from "node:util";

// Synthetic business data. Build each prompt and its independent verifier
// from the same inputs. Only the prompt is sent to the host.
function checked(id, text, expected) {
  return {id, text, pass(answer) {
    try { return isDeepStrictEqual(JSON.parse(answer), expected); }
    catch { return false; }
  }};
}

function campaigns() {
  const rows = [
    ["A",44,4,6,12000],["B",50,10,4,12400],["C",29,1,3,4800],
    ["B",40,2,8,6300],["D",57,4,5,16500],["A",37,2,5,8200],
    ["C",35,6,3,5900],["E",83,16,15,7400],["D",39,3,4,9100],
  ];
  const totals = new Map();
  for (const [key,orders,cancelled,returns,spend] of rows) {
    const [kept,cost] = totals.get(key) ?? [0,0];
    totals.set(key,[kept+orders-cancelled-returns,cost+spend]);
  }
  const result = [...totals].filter(([, [kept]]) => kept >= 55)
    .map(([key,[kept,cost]]) => [key,kept,kept*480-cost])
    .sort((a,b) => b[2]-a[2] || a[0].localeCompare(b[0]));
  return checked("campaigns", `Analyze a clothing store's campaign results. Each row is [campaign,orders,cancellations,returns,adSpendInRupees]. Rows are separate weeks. Cancellations and returns are disjoint subsets of orders. Sum all weeks per campaign. Each retained order contributes 480 rupees before ads. Subtract all ad spend per campaign. Include only campaigns with at least 55 retained orders overall. Rank by net contribution descending, breaking ties by campaign ID ascending. Return only a JSON array of [campaign,retainedOrders,netContributionInRupees] rows. Data: ${JSON.stringify(rows)}`, result);
}

function replay() {
  const initial = {A:21,B:14,C:18};
  const events = [
    [5,"k","A",-10],[1,"b","B",-12],[2,"a","A",-14],[3,"c","C",-19],
    [7,"b","B",-12],[6,"s","A",9],[8,"k","A",-10],[4,"r","B",8],
    [9,"d","C",4],[13,"f","B",-4],[10,"c","C",-19],[12,"g","B",-9],
    [11,"e","A",-7],[14,"x","C",-22],[15,"f","B",-4],[16,"h","C",2],
  ];
  const stock = {...initial}, seen = new Set(), rejected = [];
  for (const [,key,sku,delta] of [...events].sort((a,b)=>a[0]-b[0])) {
    if (seen.has(key)) continue;
    seen.add(key);
    if (stock[sku] + delta < 0) rejected.push(key);
    else stock[sku] += delta;
  }
  return checked("replay", `Reconcile this inventory after out-of-order event delivery and retries. Starting units: ${JSON.stringify(initial)}. Each event is [sequence,eventID,SKU,signedChange]. Process in ascending sequence. Ignore every occurrence of an eventID after its first in sequence, even if that first attempt was rejected. Reject a first attempt if it would make stock negative and leave that SKU unchanged. Zero is allowed. Return only JSON {"stock":{"A":number,"B":number,"C":number},"rejected":[eventIDs in sequence order]}. Events: ${JSON.stringify(events)}`, {stock,rejected});
}

function roster() {
  // Exhaustively enumerate all feasible schedules, including ties.
  const costs = {A:[8,5,9,7,4,9],B:[6,8,5,9,5,4],C:[4,9,7,5,8,6],D:[5,4,8,6,9,7]};
  let best = Infinity, schedule = "";
  function visit(s, cost) {
    if (s.length === 6) {
      if (cost < best || (cost === best && s < schedule)) {
        best = cost;
        schedule = s;
      }
      return;
    }
    for (const [worker,rates] of Object.entries(costs)) {
      if (s.endsWith(worker) || [...s].filter(w=>w===worker).length >= 2) continue;
      if ([1,4].includes(s.length) && !"AB".includes(worker)) continue;
      if (worker==="C" && s.length===3) continue;
      visit(s+worker,cost+rates[s.length]);
    }
  }
  visit("",0);
  return checked("roster", `Plan the minimum cost support desk rota for six consecutive shifts numbered 1 to 6. Cover each shift with exactly one person. Each person can work at most two shifts and cannot work consecutive shifts. Only A and B are certified for shifts 2 and 5. C is unavailable for shift 4. Everyone is otherwise available. Costs by person in shift order: ${JSON.stringify(costs)}. Among all lowest-cost solutions choose the alphabetically first six-letter sequence of worker IDs. Return only JSON {"schedule":"six letters without spaces","cost":number}.`, {schedule,cost:best});
}

export const practical = [campaigns(),replay(),roster()];
