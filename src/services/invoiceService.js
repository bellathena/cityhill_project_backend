import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma.js';
import { startOfMonth, endOfMonth, invoiceTotal } from './invoiceRecalculationService.js';

export const invoiceInclude = {
  monthlyContract: { include: { customer: true, room: true } },
  payments: true
};

export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

export function billingId(value) {
  if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d{0,9}$/.test(String(value)) || Number(value) > 2147483647) {
    fail('รหัสรายการไม่ถูกต้อง');
  }
  return Number(value);
}

export function amount(value) {
  if (!['string', 'number'].includes(typeof value) || !/^\d{1,8}(\.\d{1,2})?$/.test(String(value))) {
    fail('กรอกจำนวนเงินไม่ติดลบ ทศนิยมไม่เกิน 2 ตำแหน่ง');
  }
  return new Prisma.Decimal(value);
}

function date(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d(?:T.*)?$/.test(value)
      || !Number.isFinite(Date.parse(value)) || !new Date(value).toISOString().startsWith(value.slice(0, 10))) {
    fail('วันที่ไม่ถูกต้อง');
  }
  return new Date(value.slice(0, 10));
}

// Also guard deletes that cascade through a room, customer or contract.
export async function assertNoPayments(tx, where) {
  const protectedBill = await tx.invoice.findFirst({
    where: { ...where, OR: [{ paymentStatus: 'PAID' }, { payments: { some: {} } }] },
    select: { id: true }
  });
  if (protectedBill) fail(`ลบไม่ได้ ใบแจ้งหนี้ #${protectedBill.id} มีประวัติรับชำระแล้ว`, 409);
}

async function checkPeriod(tx, monthlyContractId, invoiceDate, exceptId) {
  const contract = await tx.monthlyContract.findUniqueOrThrow({ where: { id: monthlyContractId } });
  const year = invoiceDate.getUTCFullYear();
  const month = invoiceDate.getUTCMonth() + 1;
  const gte = startOfMonth(year, month);
  const lte = endOfMonth(year, month);
  if (!['ACTIVE', 'NOTICE'].includes(contract.contractStatus) || contract.startDate > lte ||
      (contract.endDate && contract.endDate < gte)) fail('สัญญาไม่อยู่ในงวดที่ออกบิล', 409);
  const existing = await tx.invoice.findFirst({
    where: { monthlyContractId, invoiceDate: { gte, lte }, id: exceptId ? { not: exceptId } : undefined },
    select: { id: true }
  });
  if (existing) fail('สัญญานี้มีบิลในงวดนี้แล้ว', 409);
  const usages = await tx.utilityUsage.findMany({
    where: { roomId: contract.roomId, year, month }, include: { utilityType: true }
  });
  return invoiceTotal(contract, usages);
}

const invoiceService = {
  getAllInvoices: () => prisma.invoice.findMany({ include: invoiceInclude }),

  getInvoiceById: id => prisma.invoice.findUnique({ where: { id }, include: invoiceInclude }),

  createInvoice: data => prisma.$transaction(async tx => {
    const monthlyContractId = data.monthlyContractId == null ? null : billingId(data.monthlyContractId);
    const invoiceDate = date(data.invoiceDate);
    const dueDate = date(data.dueDate);
    const grandTotal = amount(data.grandTotal);
    if (data.period !== undefined && data.period !== invoiceDate.toISOString().slice(0, 7)) fail('วันที่ออกบิลต้องอยู่ในงวดที่เลือก');
    if (dueDate < invoiceDate) fail('วันครบกำหนดต้องไม่ก่อนวันออกบิล');
    if (data.paymentStatus && !['PENDING', 'OVERDUE'].includes(data.paymentStatus)) fail('กรุณารับเงินผ่านรายการชำระเงิน');
    if (monthlyContractId) {
      const total = await checkPeriod(tx, monthlyContractId, invoiceDate);
      if (!total.equals(grandTotal)) fail('ยอดค่าเช่าหรือค่าสาธารณูปโภคเปลี่ยน กรุณาตรวจสอบยอดใหม่', 409);
    }
    return tx.invoice.create({
      data: { monthlyContractId, invoiceDate, dueDate, grandTotal, paymentStatus: data.paymentStatus || 'PENDING' },
      include: invoiceInclude
    });
  }, { isolationLevel: 'Serializable' }),

  updateInvoice: (id, data) => prisma.$transaction(async tx => {
    const row = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { _count: { select: { payments: true } } } });
    const update = {};
    if (data.invoiceDate !== undefined) update.invoiceDate = date(data.invoiceDate);
    if (data.dueDate !== undefined) update.dueDate = date(data.dueDate);
    if (data.monthlyContractId !== undefined) update.monthlyContractId = data.monthlyContractId === null ? null : billingId(data.monthlyContractId);
    if (data.grandTotal !== undefined) update.grandTotal = amount(data.grandTotal);
    if (data.paymentStatus !== undefined) {
      if (data.paymentStatus !== row.paymentStatus && !['PENDING', 'OVERDUE'].includes(data.paymentStatus)) {
        fail('ต้องรับชำระครบก่อนปิดบิล', 409);
      }
      update.paymentStatus = data.paymentStatus;
    }
    if (!Object.keys(update).length) fail('ไม่มีข้อมูลที่ต้องแก้ไข');
    if (row.paymentStatus === 'PAID' || row._count.payments) {
      if (Object.keys(update).length === 1 && update.paymentStatus === row.paymentStatus) return tx.invoice.findUniqueOrThrow({ where: { id }, include: invoiceInclude });
      fail('แก้ไขบิลที่รับชำระแล้วไม่ได้', 409);
    }
    const next = { ...row, ...update };
    if (next.invoiceDate.toISOString().slice(0, 7) !== row.invoiceDate.toISOString().slice(0, 7)) fail('เปลี่ยนวันที่ข้ามงวดไม่ได้');
    if (next.dueDate < next.invoiceDate) fail('วันครบกำหนดต้องไม่ก่อนวันออกบิล');
    if (next.monthlyContractId && (next.monthlyContractId !== row.monthlyContractId || update.grandTotal)) {
      const total = await checkPeriod(tx, next.monthlyContractId, next.invoiceDate, id);
      if (!total.equals(next.grandTotal)) fail('ยอดไม่ตรงกับค่าเช่าและค่าสาธารณูปโภค', 409);
    }
    return tx.invoice.update({ where: { id }, data: update, include: invoiceInclude });
  }, { isolationLevel: 'Serializable' }),

  deleteInvoice: id => prisma.$transaction(async tx => {
    await assertNoPayments(tx, { id });
    return tx.invoice.delete({ where: { id } });
  }, { isolationLevel: 'Serializable' })
};

export default invoiceService;
