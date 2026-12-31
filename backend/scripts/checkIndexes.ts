/**
 * Read-only by default: lists RFQs that already have more than one live purchase order (the old unique index never
 * built, so this was possible). With `--apply` it creates any missing indexes. It never edits or deletes records.
 */
import mongoose from 'mongoose';
import { connectDatabase } from '../src/config/database';
import { PurchaseOrder } from '../src/models/PurchaseOrder';

async function main() {
  mongoose.set('autoIndex', false);
  await connectDatabase();
  const duplicates = await PurchaseOrder.aggregate([
    { $match: { status: { $ne: 'cancelled' } } },
    { $group: { _id: '$rfq', orders: { $push: { number: '$number', status: '$status' } }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
  ]);
  if (duplicates.length) {
    console.log('RFQs with more than one live purchase order. Cancel the extras in the app, then run again:');
    for (const d of duplicates) console.log(`  RFQ ${d._id}: ${d.orders.map((o: any) => `${o.number} (${o.status})`).join(', ')}`);
    process.exitCode = 1;
  } else if (process.argv.includes('--apply')) {
    await PurchaseOrder.createIndexes();
    console.log('Purchase order indexes are in place.');
  } else console.log('No duplicates. Run with --apply to create the index.');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
