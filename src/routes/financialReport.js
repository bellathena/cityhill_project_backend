import express from 'express';
import prisma from '../utils/prisma.js';
import { authMiddleware } from '../middleware/auth.js';
import { reportData } from '../services/financialReport.js';

const router = express.Router();
router.use((req, res, next) => {
  const origin = process.env.LOCAL_UI_ORIGIN;
  if (origin && req.socket.remoteAddress === '127.0.0.1' && req.get('origin') === origin) return next();
  return authMiddleware(req, res, next);
});

const reports = prisma.financialReport;
router.get('/', async (req, res) => {
  res.json(await reports.findMany({
    orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
    include: { items: { select: { income: true, expense: true } } },
  }));
});

router.param('id', (req, res, next, value) => {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) return res.sendStatus(400);
  req.reportId = Number(value);
  next();
});

router.get('/:id', async (req, res) => {
  const report = await reports.findUniqueOrThrow({
    where: { id: req.reportId },
    include: { items: { orderBy: [{ date: 'asc' }, { id: 'asc' }] } },
  });
  res.json(report);
});

router.post('/', async (req, res) => {
  const { items, ...period } = reportData(req.body);
  const report = await reports.create({ data: { ...period, items: { create: items } } });
  res.status(201).json(report);
});

router.use('/:id', (req, res, next) => {
  const version = req.body?.version;
  if (!Number.isInteger(version) || version < 1 || version > 2147483647) return res.sendStatus(400);
  req.reportWhere = { id: req.reportId, version, locked: false };
  next();
});

router.put('/:id', async (req, res) => {
  const { items, ...period } = reportData(req.body);
  res.json(await reports.update({
    where: req.reportWhere,
    data: { ...period, version: { increment: 1 }, items: { deleteMany: {}, create: items } },
  }));
});

router.patch('/:id/unlock', async (req, res) => {
  res.json(await reports.update({
    where: { ...req.reportWhere, locked: true },
    data: { locked: false, version: { increment: 1 } },
  }));
});

router.delete('/:id', async (req, res) => {
  await reports.delete({ where: req.reportWhere });
  res.sendStatus(204);
});

router.use((err, req, res, next) => {
  if (err.code === 'P2025') return res.status(409).json({ error: 'รายงานถูกล็อก แก้ไข หรือลบแล้ว กรุณาเปิดใหม่' });
  next(err);
});

export default router;
