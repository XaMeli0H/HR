import { closeDb, db } from './index';
import { migrate } from './migrate';

await migrate(db);
console.log('Migrations applied');
closeDb(db);
