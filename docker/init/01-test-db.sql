-- The integration suite truncates tables, so it must never point at the dev database.
-- Two databases in one server: `app` for development, `app_test` for `npm test`.
create database app_test owner app;