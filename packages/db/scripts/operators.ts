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
  const targetId = await change(url, { issuer, subject });
  // Keep this line with the API's log. The restore procedure needs it.
  console.log(
    JSON.stringify({
      time: Date.now(),
      audit: {
        action: command === 'add' ? 'operator.added' : 'operator.removed',
        targetType: 'operator',
        targetId,
      },
      msg: 'audit',
    }),
  );
} else {
  console.error(usage);
  process.exitCode = 2;
}
