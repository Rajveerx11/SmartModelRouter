import { evaluateTeam } from "@rajveerx11/smart-model-router/team";
import gpt from "../examples/gpt.json" with {type:"json"};
import claude from "../examples/claude.json" with {type:"json"};
import policy from "../examples/team-policy.json" with {type:"json"};

const cases = [
  ["marketing", "launch", "Draft a launch email."],
  ["marketing", "press", "Draft a launch email."],
  ["marketing", "launch", "Diagnose why a queue deadlocks under load."],
  ["engineering", "launch", "Diagnose why a queue deadlocks under load."],
  ["engineering", "internal", "Find the latest AI news."],
];
console.log("Team pilot · simulated catalogs · no prompts sent");
for (const [team,project,text] of cases) {
  console.log("\n" + team + " / " + project + " · " + text);
  for (const req of [gpt,claude]) {
    const {result,audit} = evaluateTeam({...req, task:{...req.task,text}},policy,
      {organization:policy.organization,team,project});
    const action = result.decision === "recommend" ? result.model : result.code;
    console.log(" ",req.harness,action,result.reviewRequired ? "(review required)" : "",
      [...audit.applied,...audit.blocked].join(", "));
  }
}
