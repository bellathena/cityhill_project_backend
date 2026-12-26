import prisma from '../utils/prisma.js';
import { recalculateInvoicesForUtilityType } from './invoiceRecalculationService.js';

function meterSetting(value) {
  if (value !== undefined && typeof value !== 'boolean') {
    throw Object.assign(new Error('รูปแบบการจดมิเตอร์ไม่ถูกต้อง'), { status: 400 });
  }
  return value;
}

const utilitiesService = {
  getAllUtilities: async () => {
    return await prisma.utilities.findMany({
      include: { usages: true }
    });
  },

  getUtilityById: async (id) => {
    return await prisma.utilities.findUnique({
      where: { id },
      include: { usages: true }
    });
  },

  createUtility: async (data) => {
    return await prisma.utilities.create({
      data: {
        uType: data.uType,
        useMeter: meterSetting(data.useMeter),
        ratePerUnit: parseFloat(data.ratePerUnit)
      }
    });
  },

  updateUtility: async (id, data) => {
    const updateData = {};

    if (data.useMeter !== undefined) updateData.useMeter = meterSetting(data.useMeter);
    if (data.uType !== undefined) updateData.uType = data.uType;
    if (data.ratePerUnit !== undefined) updateData.ratePerUnit = parseFloat(data.ratePerUnit);

    if (Object.keys(updateData).length === 0) {
      const error = new Error('No fields to update');
      error.status = 400;
      throw error;
    }

    return await prisma.$transaction(async (tx) => {
      const before = await tx.utilities.findUniqueOrThrow({ where: { id } });
      const utility = await tx.utilities.update({
        where: { id },
        data: updateData
      });

      if (!utility.ratePerUnit.equals(before.ratePerUnit)) {
        await recalculateInvoicesForUtilityType(tx, id);
      }

      return utility;
    }, { isolationLevel: 'Serializable' });
  },

  deleteUtility: async (id) => {
    return prisma.$transaction(async (tx) => {
      if (await tx.utilityUsage.count({ where: { uTypeId: id } })) {
        throw Object.assign(new Error('ลบไม่ได้ เนื่องจากมีประวัติการใช้งาน'), { status: 409 });
      }
      return tx.utilities.delete({ where: { id } });
    }, { isolationLevel: 'Serializable' });
  }
};

export default utilitiesService;
