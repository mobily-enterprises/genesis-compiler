# Stack piece: laravel

## Description

Laravel application, Artisan, Composer, Vite, HTTP, and framework lifecycle
conventions. Authoritative framework documentation: https://laravel.com/docs/

## Requires

- `php`
- `nodejs`

## Guidance

- Use the Laravel version selected by the application and follow its matching
  official documentation. Preserve Laravel's application container, service
  providers, Eloquent models, validation, authorization, queues, events, and
  Artisan conventions instead of adding parallel framework plumbing.
- Treat `.env.example` as names and safe examples only. Keep actual `.env`
  values and secrets outside Git.
- Use Laravel's built-in `/up` health route unless the application deliberately
  changes it and updates its project Outputs contract.

## Adoption

- Inspect `composer.lock`, `composer.json`, `artisan`, `bootstrap/app.php`,
  `package.json`, and the application's real environment names before changing
  its project contracts. Preserve its Laravel major version and frontend tool.
- Record actual Composer and frontend installation, test, build, development,
  queue, scheduler, migration, and production operations. Do not assume the
  catalog proposal matches an older application.
- When the app uses MySQL or PostgreSQL, select the matching Laravel database
  integration so its conventional environment names become explicit.

## Environment files

- Dotenv `.env`

## Workspace setup

- Prepare `Install PHP dependencies` with `php` when `composer.json` exists: `composer` `install` `--no-interaction`
- Prepare `Install frontend dependencies` with `nodejs` when `package.json` exists: `npm` `install`
- Prepare `Build frontend assets` with `nodejs` when `package.json` exists: `npm` `run` `build`

## Outputs

### Target `app`: Run Laravel app

- Default.
- Mode: `interactive`
- Runtimes: `php`
- Run `Develop`: `php` `artisan` `serve` `--host` `{host}` `--port` `{port}`

#### Presentation

- Kind: `web`
- Preferred port: `8000`
- URL path: `/`
- Ready when: `GET` `/up` returns `200`

## Verification

- Verify `application`: `php` `artisan` `test`

## Deslop

- Preserve Laravel's container, providers, middleware, policies, requests,
  resources, jobs, events, Eloquent relationships, and Artisan ownership.
- Keep validation and authorization at established Laravel boundaries. Remove
  facades, helpers, repositories, or service wrappers only when they duplicate
  framework behavior without protecting a real application seam.
- Preserve migration history and model/database behavior; cleanup is not
  permission for destructive schema changes or mass-assignment drift.
