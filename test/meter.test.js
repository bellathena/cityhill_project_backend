import { test } from 'node:test';
import assert from 'node:assert/strict';

// Run against a migrated throwaway MySQL database named cityhill_meter_test_*.
const url = process.env.TEST_DATABASE_URL;
test('meter carry, corrections, contract boundaries and payment locks', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/cityhill_meter_test_\w+$/);
  process.env.DATABASE_URL = url;
  const { default: db } = await import('../src/utils/prisma.js');
  const { default: usage } = await import('../src/services/utilityUsageService.js');
  const { default: rates } = await import('../src/services/utilitiesService.js');
  const roomId = Math.floor(Math.random() * 100000000) + 100000;
  const tag = String(roomId);
  const roomType = await db.roomType.create({ data: { typeName: tag, baseMonthlyRate: 1000, baseDailyRate: 100 } });
  const tenant = await db.customer.create({ data: { fullName: tag, citizenId: tag, phone: tag } });
  const type = await rates.createUtility({ uType: tag, ratePerUnit: 8 });
  const key = { roomId, uTypeId: type.id };
  let created = false;
  try {
    await db.room.create({ data: { roomNumber: roomId, floor: 1, typeId: roomType.id } });
    created = true;
    const contract = { roomId, customerId: tenant.id, contractStatus: 'ACTIVE', monthlyRentRate: 1000,
      depositAmount: 0, advancePayment: 0, startDate: new Date('2026-10-01') };
    const { id } = await db.monthlyContract.create({ data: contract });
    const bill = date => db.invoice.create({ data: { monthlyContractId: id, grandTotal: 1000,
      invoiceDate: new Date(date), dueDate: new Date(date) } });
    const dec = await bill('2026-12-01');
    const jan = await bill('2027-01-01');
    const total = async id => Number((await db.invoice.findUniqueOrThrow({ where: { id } })).grandTotal);
    const legacy = await usage.createUsage({ ...key, year: 2026, month: 11, utilityUnit: 120 });
    const edit = { expected: { utilityUnit: '120' }, utilityUnit: '135' };
    assert.equal(Number((await usage.updateUsage(legacy.id, edit)).utilityUnit), 135);
    await assert.rejects(usage.updateUsage(legacy.id, { ...edit, utilityUnit: '99' }), { status: 409 });
    assert.equal(Number((await usage.getUsageById(legacy.id)).utilityUnit), 135);
    const zero = await usage.updateUsage(legacy.id, { expected: { utilityUnit: '135' }, utilityUnit: '0' });
    assert.equal(Number(zero.utilityUnit), 0);
    await rates.updateUtility(type.id, { useMeter: true, ratePerUnit: 8 });
    assert.equal((await usage.getUsageById(legacy.id)).currentReading, null);
    assert.equal(Number((await usage.getUsageById(legacy.id)).utilityUnit), 0);
    const first = { ...key, monthlyContractId: id, year: 2026, month: 12, currentReading: '150.25' };
    await assert.rejects(usage.createUsage(first), { status: 400 });
    await assert.rejects(usage.createUsage({ ...first, previousReading: 151 }), { status: 400 });
    const start = await usage.createUsage({ ...first, previousReading: 100, utilityUnit: 999 });
    assert.equal(await total(dec.id), 1402);
    const following = { ...key, monthlyContractId: id, year: 2027, month: 1, currentReading: 200 };
    await assert.rejects(usage.createUsage({ ...following, previousReading: 149 }), { status: 409 });
    const next = await usage.createUsage(following);
    await assert.rejects(usage.deleteUsage(start.id), { status: 409 });
    await assert.rejects(rates.deleteUtility(type.id), { status: 409 });
    assert.equal(Number(next.previousReading), 150.25);
    assert.equal(await total(jan.id), 1398);
    await assert.rejects(usage.updateUsage(start.id, { currentReading: 201 }), { status: 428 });
    const change = { currentReading: 160, expected: { previousReading: '100', currentReading: '150.25' } };
    await assert.rejects(usage.updateUsage(start.id, { ...change, currentReading: 201 }), { status: 400 });
    let confirmation;
    await assert.rejects(usage.updateUsage(start.id, change), err => {
      confirmation = err.confirmation;
      return confirmation?.includes('12/2026') && confirmation.includes('1/2027');
    });
    assert.equal(await total(dec.id), 1402);
    assert.equal(await total(jan.id), 1398);
    const corrected = await usage.updateUsage(start.id, { ...change, confirmation });
    assert.equal(Number(corrected.adjustedNext.previousReading), 160);
    await assert.rejects(usage.updateUsage(start.id, { ...change, confirmation }), { status: 409 });
    assert.equal(await total(dec.id), 1480);
    assert.equal(await total(jan.id), 1320);
    await db.payment.create({ data: { invoiceId: jan.id, paymentMethod: 'CASH', amountPaid: 1 } });
    await assert.rejects(usage.updateUsage(start.id, { currentReading: 170, expected: { previousReading: '100', currentReading: '160' } }), { status: 409 });
    assert.equal(Number((await usage.getUsageById(start.id)).currentReading), 160);
    assert.equal(Number((await usage.getUsageById(next.id)).previousReading), 160);
    await assert.rejects(usage.deleteUsage(next.id), { status: 409 });
    await db.invoice.update({ where: { id: dec.id }, data: { paymentStatus: 'PAID' } });
    await rates.updateUtility(type.id, { ratePerUnit: 10 });
    assert.equal(await total(dec.id), 1480);
    assert.equal(await total(jan.id), 1320);
    const march = { ...following, month: 3, currentReading: 210 };
    await assert.rejects(usage.createUsage(march), { status: 400 });
    assert.equal(Number((await usage.createUsage({ ...march, previousReading: 210 })).utilityUnit), 0);
    await db.monthlyContract.update({ where: { id }, data: { contractStatus: 'CLOSED' } });
    const newer = await db.monthlyContract.create({ data: { ...contract, startDate: new Date('2027-04-01') } });
    const april = { ...march, monthlyContractId: newer.id, month: 4, currentReading: 230 };
    await assert.rejects(usage.createUsage(april), { status: 400 });
    assert.equal(Number((await usage.createUsage({ ...april, previousReading: 225 })).utilityUnit), 5);
  } finally {
    if (created) await db.room.delete({ where: { roomNumber: roomId } });
    await db.roomType.delete({ where: { id: roomType.id } });
    await db.customer.delete({ where: { id: tenant.id } });
    await db.utilities.delete({ where: { id: type.id } });
    await db.$disconnect();
  }
});
