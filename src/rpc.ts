import { version } from "./help.js";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { check, HostError } from "./live.js";

export type Notice = { method: string; params: unknown };
export interface Server {
  call(method: string, params?: object): Promise<unknown>;
  onNotice?: (event: Notice) => void;
  onDisconnect?: () => void;
}

// Private stdio connection. Never log server frames, stderr or provider errors.
export class CodexServer implements Server {
  private child: ChildProcessByStdio<Writable, Readable, Readable | null>;
  onServerModel?: (value: unknown) => void;
  private nextId = 0;
  private closed = false;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  onNotice?: Server["onNotice"];
  onDisconnect?: Server["onDisconnect"];

  constructor(search = false, worker?: {
    executable: string; cwd: string; env: NodeJS.ProcessEnv; overrides: string[];
  }) {
    const args = ["app-server", "--stdio"];
    if (search) args.push("-c", 'web_search="live"');
    if (worker) args.push("--strict-config", ...worker.overrides.flatMap(value => ["-c", value]));
    this.child = worker
      ? spawn(worker.executable, args, { cwd: worker.cwd, env: worker.env, stdio: ["pipe","pipe","pipe"] })
      : spawn("codex", args, { stdio: ["pipe", "pipe", "ignore"] });
    if (this.child.stderr) {
      this.child.stderr.on("error", () => this.close());
      // Only the trusted native structured event can supply a server model.
      // Ignore unrelated diagnostics, including plain-text launcher warnings.
      createInterface({input:this.child.stderr}).on("line", line => {
        if (this.closed || !this.onServerModel || !line.includes("server reported model")) return;
        try {
          const event = JSON.parse(line);
          if (event.target === "codex_core::session" && event.fields?.message?.startsWith("server reported model "))
            this.onServerModel(event);
        } catch { this.close(); }
      });
    }
    this.child.on("error", () => this.close());
    this.child.on("close", () => this.close());
    this.child.stdin.on("error", () => this.close());
    this.child.stdout.on("error", () => this.close());
    const lines = createInterface({ input: this.child.stdout });
    lines.on("line", line => {
      if (this.closed) return;
      try {
        const msg = JSON.parse(line);
        if (typeof msg.method === "string") {
          if (msg.id == null) {
            this.onNotice?.({ method: msg.method, params: msg.params });
          } else {
            // No server-initiated action is valid on the managed text-only path.
            if (worker) return this.close();
            // The pilot never grants permissions on behalf of the user.
            const approval = ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(msg.method);
            this.write(approval
              ? { id: msg.id, result: { decision: "decline" } }
              : { id: msg.id, error: { code: -32601, message: "Unsupported client request" } });
          }
          return;
        }
        const request = this.pending.get(msg.id);
        if (!request) return;
        this.pending.delete(msg.id);
        if (msg.error || !("result" in msg)) request.reject(new HostError("Codex rejected a request. Check access and settings."));
        else request.resolve(msg.result);
      } catch {
        this.close();
      }
    });
  }

  async initialize(experimentalApi = false) {
    const info = await this.call("initialize", {
      clientInfo: { name: "smr", title: "Smart Model Router", version: version() },
      ...(experimentalApi ? { capabilities: { experimentalApi: true, optOutNotificationMethods: ["rawResponseItem/completed"] } } : {}),
    });
    this.write({ method: "initialized" });
    return info;
  }

  private write(frame: object) {
    check(!this.closed, "Codex disconnected.");
    this.child.stdin.write(JSON.stringify(frame) + "\n");
  }

  async call(method: string, params: object = {}) {
    const id = ++this.nextId;
    const timer = setTimeout(() => this.close(), 20_000);
    try {
      return await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.write({ method, id, params });
      });
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.child.stdin.end();
    this.child.kill();
    for (const item of this.pending.values()) item.reject(new HostError("Codex disconnected or timed out."));
    this.pending.clear();
    this.onDisconnect?.();
  }
}
