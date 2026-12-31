import { advanceGenerations } from '../src/deploy.ts';

const url = process.env.MIGRATION_DATABASE_URL;
const [target, ...rest] = process.argv.slice(2);

if (url && target !== undefined && rest.length === 0) {
  const screens = await advanceGenerations(
    url,
    target === '--all' ? undefined : target,
  );
  console.log(
    JSON.stringify({
      time: Date.now(),
      audit: {
        action: 'generations.advanced',
        targetType: 'screen',
        targetId: target === '--all' ? null : target,
        details: { screens },
      },
      msg: 'audit',
    }),
  );
} else {
  console.error(`Usage: advance-generations --all | <screen ID>
Raises generation counters after a restore, while compilation is paused.
MIGRATION_DATABASE_URL must connect as the owner of the schema.`);
  process.exitCode = 2;
}
