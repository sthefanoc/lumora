-- The schema owner of the development database. It is not a superuser, so
-- migrations run with the rights they have in a real deployment.
CREATE ROLE lumora_owner LOGIN CREATEROLE PASSWORD 'lumora-development';
CREATE DATABASE lumora OWNER lumora_owner;
