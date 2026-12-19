import { recommend } from "../dist/router.js";
import gpt from "../examples/gpt.json" with {type:"json"};

// This demonstration never reads the user's history or sends a request.
const ratings = [];
const route = text => recommend({...gpt,task:{...gpt.task,text}},ratings);
const task = "Draft a note to reschedule a meeting.";
console.log("Offline example · simulated ratings · nothing saved");
for (let n = 0; n <= 3; n++) {
  const result = route(task);
  console.log(n + " failures · " + result.model);
  if (n === 3) console.log(result.reason);
  else ratings.push({bucket:result.feedbackBucket,model:result.model,outcome:"fail"});
}
console.log("Unrelated task · " + route("Translate the invitation to Hindi.").model);
console.log("Original model remains selectable · " + route(task).alternatives.join(", "));
