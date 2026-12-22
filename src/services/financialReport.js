function check(valid, message) {
  if (!valid) throw Object.assign(new Error(message), { status: 400 });
}

function calendarDate(value) {
  check(typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value),
    'วันที่ไม่ถูกต้อง');
  return new Date(value);
}

export function reportData(body) {
  const startDate = calendarDate(body?.startDate);
  const endDate = calendarDate(body.endDate);
  const { title = '', locked = false } = body;
  check(typeof title === 'string' && title.length <= 120, 'ชื่อรายงานยาวเกิน 120 ตัวอักษร');
  check(typeof locked === 'boolean', 'สถานะรายงานไม่ถูกต้อง');
  check(startDate <= endDate, 'วันสิ้นสุดต้องไม่ก่อนวันเริ่มต้น');
  check(Array.isArray(body.items) && body.items.length, 'กรุณาเพิ่มรายการ');
  const items = body.items.map((row, i) => {
    const date = calendarDate(row?.date);
    check(date >= startDate && date <= endDate, `วันที่แถวที่ ${i + 1} อยู่นอกช่วงรายงาน`);
    const { description, note, income, expense } = row;
    check(typeof description === 'string' && description.trim() && description.length <= 255
      && typeof note === 'string' && note.length <= 255, `ตรวจสอบข้อความแถวที่ ${i + 1}`);
    check([income, expense].every(n => typeof n === 'string' && /^(?:\d{1,8}(?:\.\d{1,2})?)?$/.test(n))
      && (Number(income) > 0) !== (Number(expense) > 0),
      `แถวที่ ${i + 1} ระบุรายรับหรือรายจ่ายอย่างใดอย่างหนึ่ง สูงสุด 99,999,999.99 บาท`);
    return { date, description: description.trim(), note: note.trim(), income: income || '0', expense: expense || '0' };
  });
  return { title: title.trim(), locked, startDate, endDate, items };
}
