# Stack piece: spring-boot-postgresql

## Description

Spring Boot PostgreSQL datasource, JDBC driver, Flyway, JPA, and database
environment conventions.

## Requires

- `spring-boot`
- `postgresql`

## Conflicts

- `spring-boot-mysql`

## Environment defaults

- Default `DB_HOST`: `127.0.0.1`
- Default `DB_PORT`: `5432`
- Default `DB_NAME`: `spring`
- Default `DB_USERNAME`: `postgres`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "postgresql",
  "environmentAlternatives": [
    {
      "bindings": {
        "database": "DB_NAME",
        "host": "DB_HOST",
        "password": "DB_PASSWORD",
        "port": "DB_PORT",
        "username": "DB_USERNAME"
      },
      "allowEmpty": ["password"],
      "preferred": true
    }
  ],
  "optionalBindings": {
    "testDatabase": "TEST_DB_NAME"
  }
}
```

## Guidance

- Compose the JDBC URL from the individual names in `application.properties`:
  `spring.datasource.url=jdbc:postgresql://${DB_HOST}:${DB_PORT}/${DB_NAME}`,
  `spring.datasource.username=${DB_USERNAME}` and
  `spring.datasource.password=${DB_PASSWORD:}`. A `postgres://` connection URL
  is not a JDBC URL; do not feed one to `spring.datasource.url`.
- Use the `org.postgresql:postgresql` runtime driver. Flyway 10 and later also
  need `org.flywaydb:flyway-database-postgresql` next to the Flyway starter.
- When `TEST_DB_NAME` is supplied, the `test` profile's
  `src/test/resources/application-test.properties` sets
  `spring.datasource.url` to the same JDBC URL with `${TEST_DB_NAME}` in place
  of `${DB_NAME}`. Flyway migrates that existing database; the database role
  may lack permission to create databases. Never point tests at `DB_NAME`.
- Sanity checks with Spring Boot and PostgreSQL: the spring-boot and
  postgresql pieces' checks apply.

## Adoption

- Confirm the datasource properties, the environment names they read, the
  driver and Flyway or Liquibase modules, and every profile's overrides from
  source before declaring readiness or connecting to the database.
