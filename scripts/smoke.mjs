import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { inspectBuffer, redactText } from "../dist/index.js";

const execFileAsync = promisify(execFile);
const binPath = path.resolve("dist/bin.js");

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-smoke-"));
try {
  const pdfPath = path.join(tmpDir, "fake.docx");
  await fs.writeFile(pdfPath, "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");

  const { stdout } = await execFileAsync(process.execPath, [binPath, "inspect", pdfPath, "--json"]);
  const decision = JSON.parse(stdout);
  if (decision.detectedType !== "pdf" || decision.mismatch !== true || decision.recommendedTool !== "sovereign-pdf-extract") {
    throw new Error(`Unexpected CLI decision: ${stdout}`);
  }

  const pe = new Uint8Array(128);
  pe.set([0x4d, 0x5a, 0x90, 0x00], 0);
  pe[60] = 64;
  pe.set([0x50, 0x45, 0x00, 0x00], 64);
  const exeDecision = inspectBuffer(pe, "invoice.pdf");
  if (exeDecision.route !== "reject" || !exeDecision.reviewFlags.includes("executable_disguised")) {
    throw new Error(`Expected disguised PE rejection, got: ${JSON.stringify(exeDecision)}`);
  }

  const redacted = redactText("password=topsecret /home/alice/file.pdf");
  if (redacted.includes("topsecret") || redacted.includes("alice")) {
    throw new Error(`Redaction failed: ${redacted}`);
  }

  console.log("smoke: ok");
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}
