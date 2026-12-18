import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma.js';
import { recalculateInvoicesForRoomMonth, startOfMonth, endOfMonth } from './invoiceRecalculationService.js';

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function decimal(value) {
  if (!['number', 'string'].includes(typeof value) || !/^\d{1,10}(\.\d{1,2})?$/.test(String(value))) {
    fail('กรอกเลขไม่ติดลบ ทศนิยมไม่เกิน 2 ตำแหน่ง');
  }
  return new Prisma.Decimal(value);
}

function units(current, previous) {
  const result = current.minus(previous);
  if (result.isNegative()) fail('เลขปัจจุบันต้องไม่น้อยกว่าเลขครั้งก่อน');
  if (result.gte(100000000)) fail('จำนวนหน่วยเกินขนาดที่บันทึกได้');
  return result;
}

function adjacent(tx, { roomId, uTypeId, month, year, monthlyContractId }, offset) {
  const date = startOfMonth(year, month + offset);
  return tx.utilityUsage.findFirst({
    where: {
      roomId, uTypeId, monthlyContractId, currentReading: { not: null },
      month: date.getUTCMonth() + 1, year: date.getUTCFullYear()
    }
  });
}

function recalculate(tx, row) {
  return recalculateInvoicesForRoomMonth(tx, row.roomId, row.month, row.year, { contractId: row.monthlyContractId });
}

function describeChange(row, after, rate) {
  const before = row.utilityUnit;
  return `${row.month}/${row.year} จาก ${before} เป็น ${after} หน่วย (${before.times(rate).toFixed(2)} → ${after.times(rate).toFixed(2)} บาท)`;
}

async function saveUsage(tx, id, data) {
  const old = id == null ? null : await tx.utilityUsage.findUniqueOrThrow({ where: { id } });
  if (old) {
    const fields = old.currentReading == null ? ['utilityUnit'] : ['previousReading', 'currentReading'];
    if (!data.expected) fail('กรุณาโหลดหน้าจอเวอร์ชันล่าสุดก่อนแก้ไข', 428);
    if (fields.some(field => !old[field].equals(decimal(data.expected[field])))) {
      throw Object.assign(new Error('ข้อมูลถูกแก้ไขแล้ว กรุณาตรวจสอบค่าล่าสุด'), { status: 409, currentUsage: old });
    }
  }
  const key = {};
  for (const field of ['roomId', 'uTypeId', 'month', 'year']) {
    const value = Number(data[field] ?? old?.[field]);
    if (!Number.isSafeInteger(value) || value < 1) fail('ข้อมูลห้อง ประเภท หรือรอบบิลไม่ถูกต้อง');
    key[field] = value;
  }
  const { roomId, uTypeId, year, month } = key;
  if (month > 12 || year < 1000 || year > 9999) fail('รอบบิลไม่ถูกต้อง');
  const moved = old && Object.keys(key).some(field => key[field] !== old[field]);
  const type = await tx.utilities.findUniqueOrThrow({ where: { id: uTypeId } });
  const recordDate = data.recordDate === undefined ? (old && !moved ? old.recordDate : startOfMonth(year, month)) : new Date(data.recordDate);
  if (recordDate.getUTCMonth() + 1 !== month || recordDate.getUTCFullYear() !== year) fail('วันที่ไม่ตรงกับรอบบิล');

  // Existing rows retain their original input method when settings change.
  const meter = old ? old.currentReading != null : type.useMeter;
  const values = { ...key, recordDate };
  const changes = [];
  let adjustedNext;
  if (meter) {
    const monthlyContractId = Number(data.monthlyContractId ?? old?.monthlyContractId);
    if (!Number.isSafeInteger(monthlyContractId) || monthlyContractId < 1 || moved ||
        (old && old.monthlyContractId !== monthlyContractId)) fail('สัญญาหรือรอบบิลไม่ถูกต้อง');
    const contract = await tx.monthlyContract.findFirst({
      where: { id: monthlyContractId, roomId, contractStatus: { in: ['ACTIVE', 'NOTICE'] },
        startDate: { lte: endOfMonth(year, month) },
        OR: [{ endDate: null }, { endDate: { gte: startOfMonth(year, month) } }] }
    });
    if (!contract) fail('ไม่พบสัญญาของห้องในรอบบิลนี้');
    values.monthlyContractId = monthlyContractId;
    const prior = await adjacent(tx, values, -1);
    const previous = prior?.currentReading ?? decimal(data.previousReading ?? old?.previousReading?.toString());
    if (prior && data.previousReading !== undefined && !previous.equals(decimal(data.previousReading))) {
      fail('เลขครั้งก่อนเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
    }
    const current = decimal(data.currentReading);
    values.previousReading = previous;
    values.currentReading = current;
    values.utilityUnit = units(current, previous);
    if (old && (!current.equals(old.currentReading) || !previous.equals(old.previousReading))) {
      changes.push(describeChange(old, values.utilityUnit, type.ratePerUnit));
    }
    const next = await adjacent(tx, values, 1);
    if (next && !next.previousReading.equals(current)) {
      if (current.gt(next.currentReading)) fail('เลขปัจจุบันสูงกว่าเลขสิ้นเดือนถัดไป');
      const nextUnits = units(next.currentReading, current);
      changes.push(describeChange(next, nextUnits, type.ratePerUnit));
      adjustedNext = await tx.utilityUsage.update({ where: { id: next.id }, data: { previousReading: current, utilityUnit: nextUnits } });
      await recalculate(tx, next);
    }
  } else {
    if (data.currentReading != null || data.previousReading != null || (moved && type.useMeter)) {
      fail('รายการนี้ใช้การกรอกหน่วยโดยตรง');
    }
    values.utilityUnit = units(decimal(data.utilityUnit ?? old?.utilityUnit?.toString()), 0);
  }
  const args = { data: values, include: { room: true, utilityType: true } };
  const saved = old ? await tx.utilityUsage.update({ where: { id }, ...args }) : await tx.utilityUsage.create(args);
  if (moved) await recalculate(tx, old);
  await recalculate(tx, saved);

  // Roll back the preview. Recompute it under the same locks on confirmation.
  if (changes.length) {
    const confirmation = [`ห้อง ${roomId} · ${type.uType} · ${month}/${year} เลข ${values.previousReading} → ${values.currentReading}`, ...changes].join('\n');
    if (data.confirmation !== confirmation) throw Object.assign(new Error('กรุณายืนยันการแก้ไข'), { confirmation });
  }
  return adjustedNext ? { ...saved, adjustedNext } : saved;
}

const transactionOptions = { isolationLevel: 'Serializable' };

const utilityUsageService = {
  getAllUsages: async () => {
    return await prisma.utilityUsage.findMany({
      include: {
        room: true,
        utilityType: true
      }
    });
  },

  getUsageById: async (id) => {
    return await prisma.utilityUsage.findUnique({
      where: { id },
      include: {
        room: true,
        utilityType: true
      }
    });
  },

  getUsagesByRoom: async (roomId) => {
    return await prisma.utilityUsage.findMany({
      where: { roomId: parseInt(roomId) },
      include: {
        room: true,
        utilityType: true
      },
      orderBy: { recordDate: 'desc' }
    });
  },

  createUsage: (data) => prisma.$transaction(tx => saveUsage(tx, null, data), transactionOptions),
  updateUsage: (id, data) => prisma.$transaction(tx => saveUsage(tx, id, data), transactionOptions),

  deleteUsage: (id) => prisma.$transaction(async (tx) => {
    const row = await tx.utilityUsage.findUniqueOrThrow({ where: { id } });
    if (row.currentReading != null && await adjacent(tx, row, 1)) {
      fail('ลบไม่ได้ เดือนถัดไปใช้เลขนี้เป็นเลขตั้งต้น', 409);
    }
    await tx.utilityUsage.delete({ where: { id } });
    await recalculate(tx, row);
    return row;
  }, transactionOptions)
};

export default utilityUsageService;
