// معرّف هذا الجهاز: يُنشأ مرة واحدة ويُحفظ محلياً، ويُرسل مع كل طلب في ترويسة x-device-id.
// قاعدة البيانات تقبل الطلبات فقط من الجهاز النشط لكل مستخدم (القسم 2.1 و11.4).

const DEVICE_KEY = "device_id";
let memoryDeviceId: string | null = null;

export function getDeviceId(): string {
  if (memoryDeviceId) return memoryDeviceId;
  try {
    const saved = window.localStorage.getItem(DEVICE_KEY);
    if (saved && /^[A-Za-z0-9-]{16,64}$/.test(saved)) {
      memoryDeviceId = saved;
      return saved;
    }
  } catch {
    // التخزين غير متاح
  }
  const fresh = crypto.randomUUID();
  memoryDeviceId = fresh;
  try {
    window.localStorage.setItem(DEVICE_KEY, fresh);
  } catch {
    // يبقى في الذاكرة لهذه الجلسة فقط
  }
  return fresh;
}

// رمز المحل يُتذكَّر على الجهاز، فلا يُكتب في كل مرة (القسم 11.4).
const SHOP_CODE_KEY = "shop_code";

export function getRememberedShopCode(): string | null {
  try {
    return window.localStorage.getItem(SHOP_CODE_KEY);
  } catch {
    return null;
  }
}

export function rememberShopCode(code: string | null) {
  try {
    if (code) window.localStorage.setItem(SHOP_CODE_KEY, code);
    else window.localStorage.removeItem(SHOP_CODE_KEY);
  } catch {
    // لا شيء
  }
}

// رسالة تُعرض في شاشة الدخول بعد إعادة التوجيه (مثل: نُقلت الجلسة إلى جهاز آخر).
const NOTICE_KEY = "login_notice";

export function setLoginNotice(key: string) {
  try {
    window.sessionStorage.setItem(NOTICE_KEY, key);
  } catch {
    // لا شيء
  }
}

export function takeLoginNotice(): string | null {
  try {
    const v = window.sessionStorage.getItem(NOTICE_KEY);
    window.sessionStorage.removeItem(NOTICE_KEY);
    return v;
  } catch {
    return null;
  }
}
