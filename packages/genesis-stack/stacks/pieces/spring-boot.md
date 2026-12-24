# Stack piece: spring-boot

## Description

Spring Boot web application, Spring MVC, Spring Security, Actuator, profiles,
Maven or Gradle wrapper, and schema-migration conventions. Identified by a
`pom.xml` or `build.gradle(.kts)` using the Spring Boot parent or plugin and an
`@SpringBootApplication` class. Authoritative framework documentation:
https://docs.spring.io/spring-boot/

## Requires

- `java`

## Guidance

- Use the Spring Boot version selected by the build and follow its matching
  official documentation. Boot 4 splits auto-configuration into per-technology
  starters (`spring-boot-starter-webmvc`, `spring-boot-starter-flyway`, ...):
  a bare `flyway-core` dependency no longer runs migrations, so add the
  matching starter instead of hand-written configuration. Preserve Spring's
  dependency injection, configuration properties, Spring Data repositories,
  Spring Security and Actuator instead of adding parallel plumbing.
- Building and running need a full JDK (`javac`), not only a Java runtime.
  Keep the Maven wrapper (`mvnw`, `.mvn/wrapper`) committed and executable;
  the proposed operations call `./mvnw`.
- Bind the listen address and port from the environment in
  `application.properties`: `server.address=${HOST:127.0.0.1}` and
  `server.port=${PORT:8080}`. Spring reads `SERVER_PORT`, not `PORT`, by
  itself. The proposed development run also passes both as
  `--server.address`/`--server.port` application arguments.
- Behind a development or production reverse proxy on the same machine that
  rewrites `Host` and sends `X-Forwarded-Host`, `X-Forwarded-Proto` and
  `X-Forwarded-Port`, set `server.forward-headers-strategy=native`,
  `server.tomcat.remoteip.host-header=X-Forwarded-Host` and
  `server.tomcat.remoteip.port-header=X-Forwarded-Port`, and
  `server.tomcat.remoteip.internal-proxies=127\\.0\\.0\\.1|0:0:0:0:0:0:0:1`
  (or the deployment's real proxy address), because Tomcat's default list also
  trusts every private network address. Embedded Tomcat then trusts those
  headers only from the proxies listed there, so
  login redirects, `ServletUriComponentsBuilder` URLs and the `Secure` session
  cookie use the browser-facing origin. Without it, Spring Security redirects
  to the loopback address. Use `framework` only for a non-Tomcat server, and
  only while the server is reachable solely through that proxy.
- Also set `server.tomcat.use-relative-redirects=true`. A proxy may send a
  same-origin form post with the forwarded host and port removed and `Origin`
  rewritten to the loopback address, so Tomcat would turn the redirect after
  login or after any POST into `https://127.0.0.1/...`; a relative `Location`
  lets the browser resolve it against its own origin.
- Spring Security's CSRF protection is token based (`_csrf`) and works behind
  such a proxy. A proxy may present same-origin requests with an `Origin`
  rewritten to the loopback address; keep CORS configuration for genuine
  cross-origin clients rather than comparing `Origin` with the request host.
- Spring Security answers `X-Frame-Options: DENY`, so a development tool that
  shows the application inside a frame stays blank. When that is needed,
  disable frame options only through a property set in the `dev` profile
  (for example `app.allow-framing=true`, read by the security configuration
  before `http.headers(h -> h.frameOptions(f -> f.disable()))`); production
  keeps `DENY`.
- Add `spring-boot-starter-actuator`, expose
  `management.endpoints.web.exposure.include=health`, and let Spring Security
  `permitAll` `/actuator/health`; the proposed readiness checks use it. Its
  status includes the datasource, so readiness also proves the database
  connection. An application that must not expose Actuator replaces both
  readiness lines with another unauthenticated route.
- Select profiles with `SPRING_PROFILES_ACTIVE` set separately in each
  environment (for example `development` locally); never make a development
  profile the project-wide default, because defaults also reach deployment.
  Keep profile-specific values in `application-<profile>.properties`.
- Read credentials from the environment through property placeholders; never
  commit passwords or tokens in `application*.properties`. Spring Boot has no
  framework secret key of its own; application secrets, such as a token
  signing key, are generated with `openssl rand -base64 32` and supplied
  through the environment.
- Flyway or Liquibase owns the schema and runs at application startup, so the
  proposed deployment has no separate migration step. Add new migrations;
  never edit an applied one (its checksum is validated). Use
  `spring.jpa.hibernate.ddl-auto=validate` and never `create`, `create-drop`
  or `update` against supplied data; set `spring.jpa.open-in-view=false`.
  Seeds are idempotent: repeatable migrations or a startup runner that checks
  before inserting.
- Keep tests off development data: a `test` profile
  (`src/test/resources/application-test.properties`, activated with
  `@ActiveProfiles("test")` or Surefire's `spring.profiles.active`) points the
  datasource at a disposable test database supplied by the environment
  (`TEST_DB_NAME` with the database integrations below). Do not
  add `src/test/resources/application.properties`, which replaces the main file
  on the test classpath. Testcontainers needs a container runtime the
  environment may not provide.
- Deployment serves the executable jar. Set `<finalName>app</finalName>` in the
  Maven `<build>` so the proposed Serve step finds `target/app.jar`; the jar
  reads `HOST` and `PORT` through the properties above.
- When the app has login, use Spring Security users with `ADMIN` and `USER`
  roles and a delegating `PasswordEncoder`. Seed one administrator and one
  ordinary user for development from a `dev`-profile runner or seed migration
  that reads the password from the environment and creates each user only
  when absent. Never use `{noop}` passwords or seeded credentials outside
  development.
- A Gradle project replaces the proposals with the wrapper equivalents:
  `./gradlew` `bootRun` `--args=--server.address={host} --server.port={port}`,
  `./gradlew` `test`, and `./gradlew` `bootJar` with
  `bootJar { archiveFileName = 'app.jar' }` serving `build/libs/app.jar`; the
  host-owned `## Connected development` default it inherits from `java`
  becomes `gradle`.
- Sanity checks with Spring Boot. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Spring's
  and the persistence layer's own tools, as their official documentation
  describes them: count a list's statements at a few rows and at a realistic
  number, run test classes in parallel without sharing rows, and prepare test
  databases without replaying every migration per test class. On the one
  supplied `TEST_DB_NAME`, which the database user may not be allowed to
  copy, each parallel test runs in a transaction it rolls back
  (`@Transactional` on the test) or each fork uses a schema of its own; a
  database per fork, copied from one migrated template, needs a user that may
  create databases. Narrow in the
  repository query (a derived `findBy`, `existsBy` or `countBy` method,
  `@Query`, a `Specification`), never with a stream `filter` over `findAll()`.
- Test time limits with Spring Boot. Apply the "Tests: time limits" section
  of `.agents/skills/genesis-project/references/sanity-checks.md` with the
  java piece's JUnit and build settings, keeping JUnit's default
  `SAME_THREAD` mode, which Spring's test transactions need. Setup is paid
  once: the test context is cached and reused by every test class with the
  same configuration, so classes share one, and each `@DirtiesContext`,
  distinct set of `@MockitoBean`s or profile starts another context. A browser
  test runs the app with
  `@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)`, builds its
  records through repositories or `@Sql`, never through the screens, and
  starts signed in from a Playwright state saved once, as the java piece says;
  only the sign-in screen's own test fills its form.
- Running on more than one server with Spring Boot. Apply the "Running on more
  than one server" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with Spring's
  modules. Files go to S3 through the AWS SDK's S3 client (or Spring Cloud
  AWS's `S3Template`), with bucket, region and keys from the environment.
  Sessions use Spring Session's JDBC or Redis store
  (`spring-boot-starter-session-jdbc` or `-session-data-redis` on Boot 4), and
  Redis comes from `spring.data.redis.url`. Every copy runs `@Scheduled`
  methods, so guard each with a database lock (ShedLock's `@SchedulerLock`) or
  use Quartz's JDBC job store with `org.quartz.jobStore.isClustered=true`.
  WebSocket messaging uses a STOMP broker relay, since the simple broker lives
  in one process. Flyway and Liquibase lock the database while migrating, so
  copies starting together apply each migration once.
- Environments with Spring Boot. Apply the "Environments" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` through
  profiles: `SPRING_PROFILES_ACTIVE` is the environment's name
  (`development`, `staging` or `production`), its values live in
  `application-staging.properties` and the like, and a startup check refuses
  to start unless exactly one of those, or `test`, is active, since with none
  Spring quietly runs its `default` profile. Test classes take `test` from
  `@ActiveProfiles("test")`. Staging's mail sender is a
  `@Profile("staging")` bean that sends only to the test address unless the
  host sets `STAGING_REACHES_REAL_PEOPLE=true`, its word that real people use
  that staging copy.

## Adoption

- Inspect `pom.xml` or `build.gradle(.kts)`, the wrapper, the Spring Boot and
  Java versions, `application.properties`/`application.yml` and every profile
  file, the security configuration, the embedded server, the packaging (`jar`
  or `war`) and the migration tool before changing project contracts. Preserve
  the build tool and Boot major version.
- Replace any proposed setup, run, readiness, verification or deployment line
  that does not match the application before claiming readiness, including
  the jar name, the health route and the address/port properties.
- When the app uses PostgreSQL or MySQL, select the matching Spring Boot
  database integration so its datasource environment names become explicit.

## Workspace setup

- Prepare `Compile application` from `**/pom.xml` `**/src/main/**` `mvnw` `.mvn` with `java` when `pom.xml` exists: `./mvnw` `-B` `-DskipTests` `compile`

## Outputs

### Target `app`: Run Spring Boot app

- Default.
- Mode: `interactive`
- Runtimes: `java`
- Run `Develop`: `./mvnw` `-B` `spring-boot:run` `-Dspring-boot.run.arguments=--server.address={host} --server.port={port}`

#### Presentation

- Kind: `web`
- Preferred port: `8080`
- URL path: `/`
- Ready when: `GET` `/actuator/health` returns `200`

## Verification

- Verify `application`: `./mvnw` `-B` `test`

## Deployment

- Runtimes: `java`
- Ready when: `GET` `/actuator/health` returns `200`
- Build `Package`: `./mvnw` `-B` `-DskipTests` `package`
- Serve `Start`: `java` `-jar` `target/app.jar`

## Deslop

- Preserve Spring's constructor injection, configuration properties,
  component boundaries, Spring Data repositories, transaction boundaries and
  security configuration.
- Keep `@Transactional` at service boundaries and validation at controller or
  configuration-properties boundaries. Remove service, mapper or DTO layers only
  when they duplicate framework behavior without protecting a real seam.
- Preserve migration history and entity mappings; cleanup is not permission to
  edit applied migrations or loosen `ddl-auto`.
