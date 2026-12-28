// deploy/bundle.ts
// Makes the one file a customer needs, for a machine that may have no registry
// or internet access:
//
//   npm run docker:bundle              (linux/amd64, what most servers run)
//   npm run docker:bundle -- arm64
//
// dist/retrograde-<version>-<arch>.tar.gz holds the image, compose.yaml, an
// ECS task definition, the install guide, a software bill of materials, a
// vulnerability report and checksums. Nothing is uploaded anywhere.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dirname, "..");
const DIST = join(REPO, "dist");
const ARCHITECTURES = ["amd64", "arm64"];
const SCANNER = "aquasec/trivy:latest";

const { version } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
const arch = process.argv[2] ?? "amd64";
if (!ARCHITECTURES.includes(arch)) {
  console.error(`Choose ${ARCHITECTURES.join(" or ")}, not "${arch}".`);
  process.exit(1);
}

const name = `retrograde-${version}-${arch}`;
const folder = join(DIST, name);
const imageFile = `${name}.image.tar`;

function run(command: string, ...args: string[]): void {
  execFileSync(command, args, { cwd: REPO, stdio: "inherit" });
}

function scan(format: string, output: string, ...options: string[]): void {
  run(
    "docker", "run", "--rm", "-v", `${folder}:/bundle`, "-v", "retrograde-trivy-cache:/root/.cache",
    SCANNER, "image", "--quiet", "--input", `/bundle/${imageFile}`, "--format", format, "--output", `/bundle/${output}`, ...options
  );
}

function checksums(): string {
  return readdirSync(folder)
    .filter((file) => statSync(join(folder, file)).isFile())
    .map((file) => `${createHash("sha256").update(readFileSync(join(folder, file))).digest("hex")}  ${file}\n`)
    .join("");
}

rmSync(folder, { recursive: true, force: true });
for (const directory of ["branding", "certs"]) mkdirSync(join(folder, directory), { recursive: true });

console.log(`Building retrograde:${version} for linux/${arch}`);
// --pull, so the scan is of today's Node and Alpine rather than an old copy.
run(
  "docker", "build", "--pull", "--platform", `linux/${arch}`, "--provenance=false",
  "--build-arg", `VERSION=${version}`, "-t", `retrograde:${version}`, "."
);
run("docker", "save", `retrograde:${version}`, "-o", join(folder, imageFile));

console.log("Scanning it");
scan("table", "vulnerabilities.txt", "--scanners", "vuln,secret", "--table-mode", "detailed");
const report = join(folder, "vulnerabilities.txt");
const findings = readFileSync(report, "utf8").trim() || "No known vulnerabilities and no secrets found.";
writeFileSync(report, `retrograde:${version} linux/${arch}, scanned with Trivy on ${new Date().toISOString().slice(0, 10)}\n\n${findings}\n`);
scan("cyclonedx", "sbom.cdx.json");

for (const file of ["compose.yaml", "ecs-task-definition.json", "INSTALL.md"]) copyFileSync(join(REPO, "deploy", file), join(folder, file));
writeFileSync(join(folder, "SHA256SUMS"), checksums());

run("tar", "-czf", join(DIST, `${name}.tar.gz`), "-C", DIST, name);
console.log(`\n${findings}\n`);
console.log(`Made dist/${name}.tar.gz (${Math.round(statSync(join(DIST, `${name}.tar.gz`)).size / 1e6)} MB)`);
