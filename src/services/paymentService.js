import { PaymentMethod } from '@prisma/client';
import prisma from '../utils/prisma.js';
import { amount, billingId, fail, invoiceInclude } from './invoiceService.js';

function paymentFields(data) {
  const fields = {};
  if (data.paymentMethod !== undefined) {
    if (!Object.values(PaymentMethod).includes(data.paymentMethod)) fail('วิธีชำระเงินไม่ถูกต้อง');
    fields.paymentMethod = data.paymentMethod;
  }
  if (data.paymentDate !== undefined) {
    if (typeof data.paymentDate !== 'string' || !Number.isFinite(Date.parse(data.paymentDate))) fail('วันที่รับเงินไม่ถูกต้อง');
    fields.paymentDate = new Date(data.paymentDate);
  }
  if (data.slipImage !== undefined) {
    if (data.slipImage !== null && typeof data.slipImage !== 'string') fail('ข้อมูลสลิปไม่ถูกต้อง');
    fields.slipImage = data.slipImage;
  }
  if (data.amountPaid !== undefined) {
    fields.amountPaid = amount(data.amountPaid);
  }
  return fields;
}

async function savePayment(tx, data, id) {
  const fields = paymentFields(data);
  const current = id ? await tx.payment.findUniqueOrThrow({ where: { id } }) : null;
  const invoiceId = billingId(data.invoiceId === undefined ? current?.invoiceId : data.invoiceId);
  if (current && invoiceId !== current.invoiceId) fail('ย้ายประวัติรับเงินไปบิลอื่นไม่ได้', 409);
  if (!Object.keys(fields).length) fail('ไม่มีข้อมูลที่ต้องบันทึก');
  if (!current && (!fields.amountPaid || !fields.paymentMethod)) fail('กรุณาระบุยอดและวิธีชำระเงิน');
  const bill = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
  if (!current && bill.paymentStatus === 'PAID') fail('บิลนี้ชำระครบแล้ว', 409);
  const balance = bill.payments.reduce((sum, p) => p.id === id ? sum : sum.minus(p.amountPaid), bill.grandTotal);
  if (data.expectedBalance !== undefined && !balance.equals(amount(data.expectedBalance))) {
    fail('ยอดค้างเปลี่ยนแล้ว กรุณาตรวจสอบประวัติก่อนรับเงินอีกครั้ง', 409);
  }
  const received = fields.amountPaid ?? current.amountPaid;
  if (received.isZero() && (!bill.grandTotal.isZero() || bill.payments.some(p => p.id !== id))) {
    fail('รับชำระ 0 บาทได้เฉพาะบิลยอด 0 บาทที่ไม่มีรายการรับเงินอื่น');
  }
  const remaining = balance.minus(received);
  if (remaining.lt(0)) fail('ยอดรับเกินยอดคงเหลือ', 409);
  const payment = current
    ? await tx.payment.update({ where: { id }, data: fields })
    : await tx.payment.create({ data: { ...fields, invoiceId } });
  const paymentStatus = remaining.isZero() ? 'PAID' : bill.paymentStatus === 'OVERDUE' ? 'OVERDUE' : 'PENDING';
  const invoice = await tx.invoice.update({ where: { id: invoiceId }, data: { paymentStatus }, include: invoiceInclude });
  return { ...payment, invoice };
}

const paymentService = {
  getAllPayments: () => prisma.payment.findMany({ include: { invoice: true } }),
  getPaymentById: id => prisma.payment.findUnique({ where: { id }, include: { invoice: true } }),
  createPayment: data => prisma.$transaction(tx => savePayment(tx, data), { isolationLevel: 'Serializable' }),
  updatePayment: (id, data) => prisma.$transaction(tx => savePayment(tx, data, id), { isolationLevel: 'Serializable' }),
  deletePayment: async () => fail('ไม่สามารถลบประวัติรับชำระเงินได้', 409)
};

export default paymentService;
