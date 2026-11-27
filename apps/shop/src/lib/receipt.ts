// الوصل PDF (القسم 2.8): يُرسم كصفحة HTML (فيخرج الخط العربي والاتجاه سليمين)، ثم يُحوَّل إلى PDF
// داخل الجهاز. يُشارَك عبر قائمة المشاركة (واتساب…) أو يُحفظ. لا طباعة مباشرة.
import type { Locale } from "@/i18n/config";

export interface ReceiptData {
  sale: { id: string; receipt_no: number; sold_at: string; total: number; status: string; note: string | null };
  shop: { name: string; phone: string | null; city: string | null };
  staff: { display_name: string; locale: Locale };
  customer: { name: string | null; phone: string | null } | null;
  items: {
    kind: "phone" | "accessory";
    label: string;
    imei: string | null;
    quantity: number;
    unit_price: number;
    line_total: number;
    warranty_until: string | null;
  }[];
  payments: { code: string | null; name: string | null; kind: string; amount: number; reference_no: string | null }[];
  debt_remaining: number;
}

/** رقم الوصل المتسلسل: 0001، 0002… */
export function receiptNumber(n: number): string {
  return String(n).padStart(4, "0");
}

// عرض الوصل الضيق: 80 مم (مثل وصل الصندوق) ← يُقرأ بسهولة على شاشة الهاتف (القسم 11.6).
const PAGE_WIDTH_PT = 226.77;

export async function buildReceiptPdf(node: HTMLElement, fileName: string): Promise<File> {
  const [{ toCanvas }, { PDFDocument }] = await Promise.all([import("html-to-image"), import("pdf-lib")]);
  if (document.fonts?.ready) await document.fonts.ready;

  const canvas = await toCanvas(node, { pixelRatio: 3, backgroundColor: "#ffffff", cacheBust: true });
  const png = await new Promise<ArrayBuffer>((resolve, reject) =>
    canvas.toBlob((b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error("receipt_render_failed"))), "image/png"),
  );

  const pdf = await PDFDocument.create();
  pdf.setTitle(fileName.replace(/\.pdf$/, ""));
  const image = await pdf.embedPng(png);
  const height = (PAGE_WIDTH_PT * canvas.height) / canvas.width;
  const page = pdf.addPage([PAGE_WIDTH_PT, height]);
  page.drawImage(image, { x: 0, y: 0, width: PAGE_WIDTH_PT, height });
  const bytes = await pdf.save();
  return new File([bytes as BlobPart], fileName, { type: "application/pdf" });
}

/** هل يدعم الجهاز مشاركة الملفات (الآيفون: نعم، عبر Safari)؟ */
export function canShareFile(file: File): boolean {
  return typeof navigator !== "undefined" && !!navigator.canShare && navigator.canShare({ files: [file] });
}

export async function shareFile(file: File, title: string): Promise<"shared" | "cancelled"> {
  try {
    await navigator.share({ files: [file], title });
    return "shared";
  } catch (e) {
    if ((e as { name?: string })?.name === "AbortError") return "cancelled";
    throw e;
  }
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
