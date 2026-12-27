import { addOperator, listOperators, removeOperator } from '../src/deploy.ts';

const usage = `Usage: operators list
       operators add <issuer> <subject>
       operators remove <issuer> <subject>
MIGRATION_DATABASE_URL must connect as the owner of the schema.`;

const url = process.env.MIGRATION_DATABASE_URL;
const [command, issuer, subject, ...rest] = process.argv.slice(2);

if (url && command === 'list' && issuer === undefined) {
  console.table(await listOperators(url));
} else if (
  url &&
  (command === 'add' || command === 'remove') &&
  issuer &&
  subject &&
  rest.length === 0
) {
  const change = command === 'add' ? addOperator : removeOperator;
  console.log(await change(url, { issuer, subject }));
} else {
  console.error(usage);
  process.exitCode = 2;
}
