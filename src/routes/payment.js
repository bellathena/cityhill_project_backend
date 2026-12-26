import express from 'express';
import { billingId } from '../services/invoiceService.js';
import paymentController from '../controllers/paymentController.js';
import asyncHandler from '../middleware/asyncHandler.js';

const router = express.Router();

const validatePaymentId = (req, res, next) => {
  req.paymentId = billingId(req.params.id);
  next();
};

/**
 * Payment Routes
 */

router.get('/', asyncHandler(paymentController.getAllPayments));
router.get('/:id', validatePaymentId, asyncHandler(paymentController.getPaymentById));
router.post('/', asyncHandler(paymentController.createPayment));
router.put('/:id', validatePaymentId, asyncHandler(paymentController.updatePayment));
router.delete('/:id', validatePaymentId, asyncHandler(paymentController.deletePayment));

export default router;
