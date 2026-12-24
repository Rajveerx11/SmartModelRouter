// Local demo credentials only. The service and clients use Node's HTTPS stack.
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createExecutionService } from "../dist/execution.js";
import { createPolicyService } from "../dist/managed.js";
import sample from "../examples/team-policy.json" with {type:"json"};

export async function fixture(executionHost,settings={}) {
  const root = mkdtempSync(join(tmpdir(),"smr-managed-"));
  const path = name => join(root,name);
  const save = (name, data) => writeFileSync(path(name),JSON.stringify(data),{mode:0o600});
  const openssl = (...args) => execFileSync("openssl",args,{cwd:root,stdio:"ignore",timeout:10000});
  const keys = name => ({caFile:"ca.pem",certFile:name+".pem",keyFile:name+".key"});
  let server;
  async function close() {
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
    }
    rmSync(root,{recursive:true,force:true});
  }
  try {
    const request = ["req","-new","-newkey","ec","-pkeyopt","ec_paramgen_curve:prime256v1","-noenc"];
    openssl(...request,"-x509","-days","1","-subj","/CN=SMR demo CA","-addext",
      "basicConstraints=critical,CA:TRUE","-keyout","ca.key","-out","ca.pem");
    const fingerprints = {};
    for (const name of ["server","marketing","engineering","outsider"]) {
      openssl(...request,"-subj","/CN="+name,"-keyout",name+".key","-out",name+".csr");
      writeFileSync(path("extensions"),name==="server"
        ? "extendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\n" : "extendedKeyUsage=clientAuth\n");
      openssl("x509","-req","-days","1","-in",name+".csr","-CA","ca.pem","-CAkey","ca.key",
        "-CAcreateserial","-extfile","extensions","-out",name+".pem");
      fingerprints[name] = new X509Certificate(readFileSync(path(name+".pem"))).fingerprint256;
    }
    const members = ["marketing","engineering"].map(team=>({
      fingerprint256:fingerprints[team],team,projects:team==="marketing"?["launch","press"]:["launch"],
    }));
    const roster = {organization:sample.organization,members};
    save("members.json",roster);
    save("policy.json",sample);
    save("server.json",{...keys("server"),port:0,policyFile:"policy.json",membersFile:"members.json",...settings});
    const service = executionHost ? createExecutionService(path("server.json"),executionHost)
      : createPolicyService(path("server.json"));
    server = service.server;
    server.listen(service.port,service.host);
    await once(server,"listening");
    const endpoint = "https://127.0.0.1:"+server.address().port;
    function client(name,changes={}) {
      save("client.json",{...keys(name),endpoint,organization:sample.organization,project:"launch",...changes});
      return path("client.json");
    }
    return {server,client,audit:service.audit,roster,save,path,close,sample:structuredClone(sample)};
  } catch (error) {
    await close();
    throw error;
  }
}
