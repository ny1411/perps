import 'dotenv/config';
import { prisma } from '../index';

const [userId, value] = process.argv.slice(2);
if (!userId || !['true', 'false'].includes(value ?? '')) {
  console.error('Usage: bun run scripts/set-admin.ts <user-id> <true|false>');
  process.exit(1);
}
try {
  const user = await prisma.user.update({
    where: { id: userId }, data: { isAdmin: value === 'true' },
    select: { id: true, isAdmin: true },
  });
  console.log(JSON.stringify(user));
} catch {
  console.error('Unable to update admin access. Check the user ID and database connection.');
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
