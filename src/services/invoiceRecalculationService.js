import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma.js';

export const startOfMonth = (year, month) => new Date(Date.UTC(year, month - 1, 1));
export const endOfMonth = (year, month) => new Date(Date.UTC(year, month, 0));

export function invoiceTotal(contract, usages) {
  let total = new Prisma.Decimal(contract.monthlyRentRate);
  for (const usage of usages) {
    if (usage.monthlyContractId != null && usage.monthlyContractId !== contract.id) continue;
    total = total.plus(usage.utilityUnit.times(usage.utilityType.ratePerUnit));
  }
  return total.toDecimalPlaces(2);
}

/**
 * คำนวณ grandTotal ของ Invoice ที่เกี่ยวข้องกับห้อง/เดือน/ปี ใหม่
 * โดยรวมค่าเช่า (monthlyRentRate) + ค่าไฟ/น้ำทั้งหมดของเดือนนั้น
 */
export const recalculateInvoicesForRoomMonth = async (tx, roomId, month, year, { contractId, rateChange = false } = {}) => {
  const invoices = await tx.invoice.findMany({
    where: {
      monthlyContract: { roomId },
      monthlyContractId: contractId ?? undefined,
      invoiceDate: { gte: startOfMonth(year, month), lt: startOfMonth(year, month + 1) }
    },
    include: { monthlyContract: true, payments: { select: { id: true }, take: 1 } }
  });
  if (!invoices.length) return;

  const usages = await tx.utilityUsage.findMany({
    where: { roomId, month, year },
    include: { utilityType: true }
  });
  for (const invoice of invoices) {
    const contract = invoice.monthlyContract;
    if (invoice.paymentStatus === 'PAID' || invoice.payments.length || contract.contractStatus === 'CLOSED') {
      if (rateChange) continue;
      throw Object.assign(new Error(`แก้ไขไม่ได้ เดือน ${month}/${year} รับชำระแล้วหรือปิดสัญญาแล้ว`), { status: 409 });
    }
    if (contract.startDate > endOfMonth(year, month) ||
        (contract.endDate && contract.endDate < startOfMonth(year, month))) continue;
    const total = invoiceTotal(contract, usages);
    await tx.invoice.update({ where: { id: invoice.id }, data: { grandTotal: total.toFixed(2) } });
  }
};

/**
 * คำนวณ grandTotal ใหม่สำหรับทุกช่วงเดือน/ปี ที่ใช้ utility type นี้
 * (ใช้ตอนแก้ไข ratePerUnit ของค่าไฟ/น้ำ)
 */
export const recalculateInvoicesForUtilityType = async (tx, uTypeId) => {
  if (!uTypeId) return;

  const client = tx || prisma;

  const usages = await client.utilityUsage.findMany({
    where: { uTypeId },
    select: { roomId: true, month: true, year: true }
  });

  const uniquePeriods = new Map();
  for (const usage of usages) {
    const key = `${usage.roomId}-${usage.year}-${usage.month}`;
    if (!uniquePeriods.has(key)) {
      uniquePeriods.set(key, {
        roomId: usage.roomId,
        month: usage.month,
        year: usage.year
      });
    }
  }

  await Promise.all(
    Array.from(uniquePeriods.values()).map(({ roomId, month, year }) =>
      recalculateInvoicesForRoomMonth(client, roomId, month, year, { rateChange: true })
    )
  );
};

export default {
  recalculateInvoicesForRoomMonth,
  recalculateInvoicesForUtilityType
};
