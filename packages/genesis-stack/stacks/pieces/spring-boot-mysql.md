# Stack piece: spring-boot-mysql

## Description

Spring Boot MySQL or MariaDB datasource, JDBC driver, Flyway, JPA, and database
environment conventions.

## Requires

- `spring-boot`
- `mysql`

## Conflicts

- `spring-boot-postgresql`

## Environment defaults

- Default `DB_HOST`: `127.0.0.1`
- Default `DB_PORT`: `3306`
- Default `DB_NAME`: `spring`
- Default `DB_USERNAME`: `root`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "mysql",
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
  ]
}
```

## Guidance

- Compose the JDBC URL from the individual names in `application.properties`:
  `spring.datasource.url=jdbc:mysql://${DB_HOST}:${DB_PORT}/${DB_NAME}`,
  `spring.datasource.username=${DB_USERNAME}` and
  `spring.datasource.password=${DB_PASSWORD:}`. A `mysql://` connection URL is
  not a JDBC URL; do not feed one to `spring.datasource.url`.
- Match the driver to the server: check `SELECT VERSION()`. MySQL uses the
  `com.mysql:mysql-connector-j` runtime driver. A MariaDB server needs
  `org.mariadb.jdbc:mariadb-java-client` with a `jdbc:mariadb://` URL;
  `mysql-connector-j` can fail against current MariaDB while Hibernate reads
  connection metadata ("Unable to determine Dialect"). Flyway 10 and later
  also need `org.flywaydb:flyway-mysql`, which covers both servers.
- Create databases with `utf8mb4`. Point the `test` profile at the disposable
  test database name the environment supplies, never at `DB_NAME`.

## Adoption

- Confirm the server (MySQL or MariaDB), the datasource properties, the
  environment names they read, the driver and Flyway or Liquibase modules, and
  every profile's overrides from source before declaring readiness or
  connecting to the database.
