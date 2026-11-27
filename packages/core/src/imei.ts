/**
 * فحص IMEI: 15 رقماً وخانة تحقق صحيحة (Luhn). يرفض المسح الخاطئ (مثل الرقم التسلسلي للعلبة)
 * وأخطاء الكتابة اليدوية (القسم 11.5 من المرجع).
 * مطابق لـ app.imei_is_valid() في supabase/migrations/20261127000014_setup_mode.sql.
 */
export function isValidImei(value: string): boolean {
  if (!/^\d{15}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = Number(value[i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** يستخرج أرقام IMEI الصالحة من نص مقروء (باركود أو لصق). */
export function extractImei(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (isValidImei(digits)) return digits;
  // بعض العلب تضع بادئة قبل الرقم (مثل "IMEI 35…"): نبحث عن 15 رقماً متتالية بالضبط، صالحة
  const matches = raw.match(/(?<!\d)\d{15}(?!\d)/g) ?? [];
  return matches.find(isValidImei) ?? null;
}
