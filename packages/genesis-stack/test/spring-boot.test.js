import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const piecesRoot = path.resolve(fileURLToPath(new URL("../stacks/pieces/", import.meta.url)));
const PROSE_SECTIONS = ["Description", "Guidance", "Adoption", "Deslop"];

async function piece(id) {
  return readFile(path.join(piecesRoot, `${id}.md`), "utf8");
}

function section(source, name) {
  const match = source.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu"));
  assert.ok(match, `missing ## ${name}`);
  return match[1].trim();
}

function lines(source, name) {
  return section(source, name).split("\n").filter(Boolean);
}

function resource(source) {
  return JSON.parse(section(source, "Resources").replace(/^```json genesis-resource\n|\n```$/gu, ""));
}

function assertHostNeutralProse(source) {
  for (const name of PROSE_SECTIONS) {
    if (!source.includes(`## ${name}\n`)) continue;
    assert.doesNotMatch(section(source, name), /vibe64|preview|managed|vibe64-helper/iu, name);
  }
  assert.doesNotMatch(source, /^## (?:Skill|Connected development|Environment files)$/mu);
}

test("spring-boot proposes the proven Maven wrapper operations", async () => {
  const source = await piece("spring-boot");
  assert.deepEqual(lines(source, "Requires"), ["- `java`"]);
  assert.doesNotMatch(source, /^## Conflicts$/mu);
  assert.match(section(source, "Description"), /https:\/\/docs\.spring\.io\/spring-boot\//u);
  assert.deepEqual(lines(source, "Workspace setup"), [
    "- Prepare `Compile application` from `**/pom.xml` `**/src/main/**` `mvnw` `.mvn` with `java` when `pom.xml` exists: `./mvnw` `-B` `-DskipTests` `compile`"
  ]);
  assert.deepEqual(lines(source, "Outputs"), [
    "### Target `app`: Run Spring Boot app",
    "- Default.",
    "- Mode: `interactive`",
    "- Runtimes: `java`",
    "- Run `Develop`: `./mvnw` `-B` `spring-boot:run` `-Dspring-boot.run.arguments=--server.address={host} --server.port={port}`",
    "#### Presentation",
    "- Kind: `web`",
    "- Preferred port: `8080`",
    "- URL path: `/`",
    "- Ready when: `GET` `/actuator/health` returns `200`"
  ]);
  assert.deepEqual(lines(source, "Verification"), ["- Verify `application`: `./mvnw` `-B` `test`"]);
  assert.deepEqual(lines(source, "Deployment"), [
    "- Runtimes: `java`",
    "- Ready when: `GET` `/actuator/health` returns `200`",
    "- Build `Package`: `./mvnw` `-B` `-DskipTests` `package`",
    "- Serve `Start`: `java` `-jar` `target/app.jar`"
  ]);
  assert.doesNotMatch(source, /^## Resource estimates$/mu);
  assertHostNeutralProse(source);

  const guidance = section(source, "Guidance");
  for (const token of [
    "server.forward-headers-strategy=native",
    "server.tomcat.remoteip.host-header=X-Forwarded-Host",
    "server.tomcat.remoteip.port-header=X-Forwarded-Port",
    "server.tomcat.use-relative-redirects=true",
    "server.address=${HOST:127.0.0.1}",
    "server.port=${PORT:8080}",
    "<finalName>app</finalName>",
    "/actuator/health",
    "SPRING_PROFILES_ACTIVE",
    "ddl-auto=validate",
    "open-in-view=false",
    "X-Frame-Options: DENY",
    "spring-boot-starter-flyway",
    "application-test.properties",
    "{noop}",
    "./gradlew"
  ]) {
    assert.ok(guidance.includes(token), token);
  }
});

for (const [id, kind, port, username, other, driver] of [
  ["spring-boot-postgresql", "postgresql", "5432", "postgres", "spring-boot-mysql", "flyway-database-postgresql"],
  ["spring-boot-mysql", "mysql", "3306", "root", "spring-boot-postgresql", "mariadb-java-client"]
]) {
  test(`${id} declares the datasource names its JDBC URL composes`, async () => {
    const source = await piece(id);
    assert.deepEqual(lines(source, "Requires"), ["- `spring-boot`", `- \`${kind}\``]);
    assert.deepEqual(lines(source, "Conflicts"), [`- \`${other}\``]);
    assert.deepEqual(lines(source, "Environment defaults"), [
      "- Default `DB_HOST`: `127.0.0.1`",
      `- Default \`DB_PORT\`: \`${port}\``,
      "- Default `DB_NAME`: `spring`",
      `- Default \`DB_USERNAME\`: \`${username}\``
    ]);
    assert.deepEqual(resource(source), {
      id: "database",
      kind,
      environmentAlternatives: [{
        bindings: {
          database: "DB_NAME",
          host: "DB_HOST",
          password: "DB_PASSWORD",
          port: "DB_PORT",
          username: "DB_USERNAME"
        },
        allowEmpty: ["password"],
        preferred: true
      }],
      optionalBindings: { testDatabase: "TEST_DB_NAME" }
    });
    assert.ok(section(source, "Guidance").includes("${TEST_DB_NAME}"));
    assert.match(section(source, "Guidance"), /jdbc:/u);
    assert.ok(section(source, "Guidance").includes(driver), driver);
    assert.doesNotMatch(source, /^## (?:Workspace setup|Outputs|Deployment|Verification)$/mu);
    assertHostNeutralProse(source);
  });
}

// spring-boot owns the framework traps: a language piece that names its own strategy contradicts it, and `framework`
// honours forwarded headers from any client.
test("only the spring-boot piece names a forward-headers strategy", async () => {
  for (const name of (await readdir(piecesRoot)).filter((file) => file.endsWith(".md") && file !== "spring-boot.md")) {
    assert.doesNotMatch(await readFile(path.join(piecesRoot, name), "utf8"), /forward-headers-strategy/u, name);
  }
  assert.match((await piece("kotlin")).replace(/\s+/gu, " "), /For Spring Boot select `spring-boot`; its piece owns the framework traps\./u);
});

// Tomcat's default internal proxies include every private network range, wider than the loopback proxy java's rule trusts.
test("spring-boot trusts forwarded headers only from the proxies it lists", async () => {
  const guidance = section(await piece("spring-boot"), "Guidance").replace(/\s+/gu, " ");
  assert.ok(guidance.includes("`server.tomcat.remoteip.internal-proxies=127\\\\.0\\\\.0\\\\.1|0:0:0:0:0:0:0:1`"));
  assert.match(guidance, /trusts those headers only from the proxies listed there/u);
  assert.doesNotMatch(guidance, /loopback and private internal proxies/u);
});

// The test databases the Spring database pieces supply are one name the user may not copy.
test("spring-boot says how parallel test classes share the one supplied test database", async () => {
  const guidance = section(await piece("spring-boot"), "Guidance").replace(/\s+/gu, " ");
  assert.doesNotMatch(guidance, /in parallel with a database each/u);
  assert.match(guidance, /On the one supplied `TEST_DB_NAME`, which the database user may not be allowed to copy, each parallel test runs in a transaction it rolls back/u);
});

// A Gradle app replaces java's Maven proposals, its connected-package default included.
test("spring-boot's Gradle replacement names the inherited Connected development default", async () => {
  const guidance = section(await piece("spring-boot"), "Guidance").replace(/\s+/gu, " ");
  assert.match(guidance, /A Gradle project replaces the proposals[\s\S]*?`build\/libs\/app\.jar`; the host-owned `## Connected development` default it inherits from `java` becomes `gradle`/u);
});
