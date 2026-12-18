/**
 * Global error handling middleware
 */
const errorHandler = (err, req, res, next) => {
  if (err.currentUsage) return res.status(409).json({ error: err.message, currentUsage: err.currentUsage });
  if (err.confirmation) return res.status(409).json({ confirmation: err.confirmation });
  if (err.code === 'P2034') return res.status(409).json({ error: 'ข้อมูลเปลี่ยนระหว่างบันทึก กรุณาโหลดใหม่' });
  console.error('Error:', err);

  // Prisma validation error
  if (err.code === 'P2025') {
    return res.status(404).json({ error: 'Resource not found' });
  }

  // Prisma unique constraint error
  if (err.code === 'P2002') {
    const field = err.meta?.target?.[0] || 'field';
    return res.status(400).json({ error: `${field} already exists` });
  }

  // Prisma validation error
  if (err.code === 'P2003') {
    return res.status(400).json({ error: 'Invalid reference' });
  }

  // Validation error
  if (err.name === 'ValidationError') {
    return res.status(400).json({ error: err.message });
  }

  // Default error response
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error'
  });
};

export default errorHandler;
