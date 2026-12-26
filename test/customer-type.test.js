import { test } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
test('customer type defaults to general and survives unrelated updates', { skip: !url || !new URL(url).pathname.startsWith('/cityhill_teacher_test_') }, async () => {
  process.env.DATABASE_URL = url;
  const { default: customers } = await import('../src/services/customerService.js');
  const { default: db } = await import('../src/utils/prisma.js');
  const data = { fullName: 'Test', phone: '000', citizenId: String(Date.now()) };
  const created = await customers.createCustomer(data);
  try {
    assert.equal(created.customerType, 'GENERAL');
    await customers.updateCustomer(created.id, { customerType: 'TEACHER' });
    assert.equal((await customers.updateCustomer(created.id, { phone: '001' })).customerType, 'TEACHER');
    await assert.rejects(customers.updateCustomer(created.id, { customerType: 'INVALID' }), { status: 400 });
    assert.equal((await customers.updateCustomer(created.id, { customerType: 'GENERAL' })).customerType, 'GENERAL');
    await assert.rejects(customers.createCustomer({ ...data, customerType: null }), { status: 400 });
  } finally {
    await customers.deleteCustomer(created.id);
    await db.$disconnect();
  }
});
