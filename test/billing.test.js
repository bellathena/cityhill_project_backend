import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';

const url = process.env.TEST_DATABASE_URL;
if (url && /^\/cityhill_billing_test_\w+$/.test(new URL(url).pathname)) process.env.DATABASE_URL = url;

test('invoice totals round once and exclude another tenant', async () => {
  const { invoiceTotal } = await import('../src/services/invoiceRecalculationService.js');
  const usage = monthlyContractId => ({ monthlyContractId, utilityUnit: new Prisma.Decimal('0.5'),
    utilityType: { ratePerUnit: new Prisma.Decimal('0.01') } });
  assert.equal(invoiceTotal({ id: 2, monthlyRentRate: 100 }, [usage(1), usage(2), usage(null)]).toFixed(2), '100.01');
});

test('invoice periods, payment balance and deletion locks', {
  skip: !url || !/^\/cityhill_billing_test_\w+$/.test(new URL(url).pathname),
}, async () => {
  const { default: db } = await import('../src/utils/prisma.js');
  const { default: invoices } = await import('../src/services/invoiceService.js');
  const { default: payments } = await import('../src/services/paymentService.js');
  const { default: contracts } = await import('../src/services/monthlyContractService.js');
  const { default: customers } = await import('../src/services/customerService.js');
  const { default: rooms } = await import('../src/services/roomService.js');
  const roomId = Math.floor(Math.random() * 100000000) + 100000;
  const tag = String(roomId);
  const type = await db.roomType.create({ data: { typeName: tag, baseMonthlyRate: 4000, baseDailyRate: 500 } });
  const tenant = await db.customer.create({ data: { fullName: tag, phone: tag, citizenId: tag } });
  let created = false;
  try {
    await db.room.create({ data: { roomNumber: roomId, floor: 1, typeId: type.id } });
    created = true;
    const contract = await db.monthlyContract.create({ data: {
      customerId: tenant.id, roomId, startDate: new Date('2026-12-25'), endDate: new Date('2027-01-01'),
      depositAmount: 0, advancePayment: 0, monthlyRentRate: 4000, contractStatus: 'NOTICE',
    } });
    const bill = { monthlyContractId: contract.id, invoiceDate: '2026-12-01', period: '2026-12', dueDate: '2027-01-05', grandTotal: 4000 };
    const create = patch => invoices.createInvoice({ ...bill, ...patch });
    await assert.rejects(create({ invoiceDate: '2026-11-01', period: '2026-11' }), { status: 409 });
    await assert.rejects(create({ period: '2026-11' }), { status: 400 });
    await assert.rejects(create({ grandTotal: 3999 }), { status: 409 });
    await assert.rejects(create({ invoiceDate: '2026-12-32' }), { status: 400 });
    const { id } = await create({});
    await assert.rejects(create({ invoiceDate: '2026-12-31' }), { status: 409 });
    await assert.rejects(invoices.updateInvoice(id, { invoiceDate: '2027-01-01' }), { status: 400 });
    const jan = await create({ invoiceDate: '2027-01-01', period: '2027-01' });
    await invoices.deleteInvoice(jan.id);
    const pay = (amountPaid, expectedBalance) => payments.createPayment({ invoiceId: id, paymentMethod: 'CASH', amountPaid, expectedBalance });
    for (const input of ['0', -1, 1.001, '1x', '', null]) await assert.rejects(pay(input), { status: 400 });
    const first = await pay('1000.05', 4000);
    assert.equal(first.invoice.paymentStatus, 'PENDING');
    await assert.rejects(pay(500, 4000), { status: 409 });
    await assert.rejects(pay(3000), { status: 409 });
    await assert.rejects(invoices.updateInvoice(id, { paymentStatus: 'PAID' }), { status: 409 });
    await assert.rejects(invoices.deleteInvoice(id), { status: 409 });
    await assert.rejects(contracts.deleteMonthlyContract(contract.id), { status: 409 });
    await assert.rejects(customers.deleteCustomer(tenant.id), { status: 409 });
    await assert.rejects(rooms.deleteRoom(roomId), { status: 409 });
    await assert.rejects(payments.deletePayment(first.id), { status: 409 });
    const result = await pay(2999.95, '2999.95');
    assert.equal(result.invoice.paymentStatus, 'PAID');
    assert.equal(result.invoice.payments.length, 2);
    await assert.rejects(pay(1), { status: 409 });
    await assert.rejects(invoices.deleteInvoice(id), { status: 409 });
    assert.equal((await payments.updatePayment(first.id, { amountPaid: 1000 })).invoice.paymentStatus, 'PENDING');
    assert.equal((await pay('0.05')).invoice.paymentStatus, 'PAID');
  } finally {
    if (created) await db.room.delete({ where: { roomNumber: roomId } });
    await db.customer.delete({ where: { id: tenant.id } });
    await db.roomType.delete({ where: { id: type.id } });
    await db.$disconnect();
  }
});

test('zero payments close only an unpaid zero invoice and cannot be repeated', async t => {
  const { default: db } = await import('../src/utils/prisma.js');
  const { default: payments } = await import('../src/services/paymentService.js');
  const bill = { id: 12, grandTotal: new Prisma.Decimal(100), paymentStatus: 'PENDING', payments: [] };
  const tx = {
    invoice: {
      findUniqueOrThrow: async () => bill,
      update: async ({ data }) => Object.assign(bill, data),
    },
    payment: { create: async ({ data }) => {
      const payment = { ...data, id: 1 };
      bill.payments.push(payment);
      return payment;
    } },
  };
  t.mock.method(db, '$transaction', async run => run(tx));
  const pay = amountPaid => payments.createPayment({ invoiceId: 12, paymentMethod: 'CASH', amountPaid, expectedBalance: bill.grandTotal.toString() });
  await assert.rejects(pay(0), { status: 400 });
  bill.grandTotal = new Prisma.Decimal(0);
  await assert.rejects(pay('0.01'), { status: 409 });
  const result = await pay('0.00');
  assert.ok(result.amountPaid.isZero());
  assert.equal(result.invoice.paymentStatus, 'PAID');
  await assert.rejects(pay(0), { status: 409 });
  assert.equal(bill.payments.length, 1);
});
