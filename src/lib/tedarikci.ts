// Tedarikçi fiyat listesi yardımcıları. Sistem tedarikçiye kendi başına mesaj atmaz;
// burada sadece kullanıcının kopyalayıp göndereceği metin hazırlanır.

import { sadelestir } from "./kalemExcel";
import { fiyatYaz, kurusaYuvarlaGoster, sayiOku } from "./format";
import type { Kurlar } from "./maliyetGirdisi";

/** Bu kadar günden eski fiyatlar "güncel değil" sayılır */
export const ESKI_FIYAT_GUN = 14;

export const TEDARIKCI_KATEGORILERI = [
  "Kumaş",
  "Aksesuar",
  "Fason",
  "Baskı-Nakış",
  "Hazır ürün",
  "Ambalaj",
  "Nakliye",
  "Diğer",
] as const;

export type KdvDurumu = "haric" | "dahil" | "belirsiz";

export const KDV_DURUMLARI: { kod: KdvDurumu; ad: string }[] = [
  { kod: "haric", ad: "KDV hariç" },
  { kod: "dahil", ad: "KDV dahil" },
  { kod: "belirsiz", ad: "Belirtilmedi" },
];

/** Kalem adlarını eşleştirmek için: büyük/küçük harf, Türkçe harf ve boşluk farkı önemsiz */
export function kalemAnahtari(ad: string): string {
  return sadelestir(ad);
}

// toLocaleDateString her çağrıda yeni bir biçimlendirici kurar ve çok yavaştır; maliyet tablosu her tuşta
// yüzlerce fiyatın tarihine bakar. Biçimlendirici bir kez kurulur, aynı anın günü bir kez hesaplanır.
const istanbulGunu = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" });
const gunOnbellegi = new Map<number, number>();

/** Anın Türkiye saatine göre günü (UTC gece yarısı ms olarak) */
function turkiyeGunu(d: Date): number {
  const ms = d.getTime();
  let gun = gunOnbellegi.get(ms);
  if (gun === undefined) {
    const [y, a, g] = istanbulGunu.format(d).split("-").map(Number);
    gun = Date.UTC(y, a - 1, g);
    if (gunOnbellegi.size > 5000) gunOnbellegi.clear();
    gunOnbellegi.set(ms, gun);
  }
  return gun;
}

/** Bugünden geriye kaç gün önce (Türkiye saatiyle) */
export function gunFarki(tarih: string | Date, bugun: Date = new Date()): number {
  const t = typeof tarih === "string" ? new Date(tarih.length === 10 ? tarih + "T12:00:00+03:00" : tarih) : tarih;
  return Math.round((turkiyeGunu(bugun) - turkiyeGunu(t)) / 86_400_000);
}

export function eskiMi(fiyatTarihi: string, bugun: Date = new Date()): boolean {
  return gunFarki(fiyatTarihi, bugun) > ESKI_FIYAT_GUN;
}

// ---------------------------------------------------------------------------
// Tedarikçi cevabındaki fiyatı okuma
// ---------------------------------------------------------------------------

export type FiyatOkuma =
  | { hata: string }
  | {
      hata?: undefined;
      /** Kaydedilecek KDV hariç fiyat */
      fiyat: number;
      /** Kullanıcıya gösterilecek açıklamalar (aralık, KDV ayrımı) */
      notlar: string[];
      /** Sarı uyarı: KDV durumu belirsiz */
      kdvBelirsiz: boolean;
    };

/**
 * "165", "165,50", "160-165" gibi yazımları okur.
 * Aralık gelirse ortalama alınır; KDV dahil gelirse KDV ayrılır.
 */
export function tedarikciFiyatiOku(metin: string, kdvDurumu: KdvDurumu, kdvOrani: number): FiyatOkuma {
  const temiz = metin.trim();
  if (!temiz) return { hata: "Fiyatı yazın." };

  const notlar: string[] = [];
  let ham: number;
  const aralik = temiz.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (aralik) {
    const a = sayiOku(aralik[1]);
    const b = sayiOku(aralik[2]);
    if (a == null || b == null || Number.isNaN(a) || Number.isNaN(b)) return { hata: "Fiyat okunamadı." };
    ham = (a + b) / 2;
    notlar.push(`Fiyat aralık olarak geldi (${aralik[1].trim()} – ${aralik[2].trim()}); ortalaması alındı.`);
  } else {
    const n = sayiOku(temiz);
    if (n == null || Number.isNaN(n)) return { hata: "Fiyat okunamadı." };
    ham = n;
  }
  if (ham < 0) return { hata: "Fiyat negatif olamaz." };

  let fiyat = ham;
  if (kdvDurumu === "dahil") {
    fiyat = ham / (1 + kdvOrani / 100);
    notlar.push(
      `KDV dahil geldi; %${kdvOrani} KDV ayrıldı (${kurusaYuvarlaGoster(ham)} ÷ ${kurusaYuvarlaGoster(1 + kdvOrani / 100)}).`,
    );
  }
  return { fiyat: Math.round(fiyat * 10_000) / 10_000, notlar, kdvBelirsiz: kdvDurumu === "belirsiz" };
}

// ---------------------------------------------------------------------------
// WhatsApp mesaj şablonu
// ---------------------------------------------------------------------------

export type MesajKalemi = { kalem_adi: string; aciklama: string; birim: string };

export function fiyatTalebiMesaji(girdi: {
  firmaAdi: string;
  yetkili: string;
  kalemler: MesajKalemi[];
}): string {
  const selam = girdi.yetkili.trim() ? `Merhaba ${girdi.yetkili.trim()},` : "Merhaba,";
  const firma = girdi.firmaAdi.trim() || "firmamız";
  const satirlar = girdi.kalemler.map((k) => {
    const aciklama = k.aciklama.trim() ? ` (${k.aciklama.trim()})` : "";
    return `• ${k.kalem_adi}${aciklama} – birim: ${k.birim}`;
  });
  return [
    selam,
    `${firma} olarak aşağıdaki ürünler için güncel birim fiyatınızı rica ederiz:`,
    "",
    ...satirlar,
    "",
    "Fiyatın KDV hariç mi dahil mi olduğunu, termin süresini, minimum sipariş miktarını ve ödeme vadesini de yazabilir misiniz?",
    "Teşekkürler.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Karşılaştırma ve maliyet tablosuna fiyat seçimi
// ---------------------------------------------------------------------------

export type KarsilastirilanFiyat = {
  id: string;
  fiyat: number;
  para_birimi: string;
  fiyat_tarihi: string;
};

/** Fiyatın TL karşılığı; kur girilmemişse null */
export function tlKarsiligi(f: { fiyat: number; para_birimi: string }, kurlar: Kurlar): number | null {
  if (f.para_birimi === "USD" || f.para_birimi === "EUR") {
    const kur = kurlar[f.para_birimi];
    return kur == null ? null : f.fiyat * kur;
  }
  return f.fiyat;
}

/**
 * Bir kalem için en uygun fiyat: önce güncel (14 günden yeni) fiyatlar, aralarında TL karşılığı en düşük olan.
 * Kuru girilmemiş dövizli fiyatlar karşılaştırılamadığı için sona kalır.
 */
export function enUygunFiyat<T extends KarsilastirilanFiyat>(
  fiyatlar: T[],
  kurlar: Kurlar,
  bugun: Date = new Date(),
): T | null {
  if (fiyatlar.length === 0) return null;
  // Eski mi ve TL karşılığı her fiyat için bir kez hesaplanır (sıralama her karşılaştırmada tekrar sorardı)
  const bilgiler = fiyatlar.map((f) => ({ f, eski: eskiMi(f.fiyat_tarihi, bugun) ? 1 : 0, tl: tlKarsiligi(f, kurlar) }));
  bilgiler.sort((a, b) => {
    if (a.eski !== b.eski) return a.eski - b.eski;
    if (a.tl == null && b.tl == null) return 0;
    if (a.tl == null) return 1;
    if (b.tl == null) return -1;
    return a.tl - b.tl;
  });
  return bilgiler[0].f;
}

/** Liste satırında gösterim: "₺137,50 / m" */
export function birimFiyatMetni(f: { fiyat: number; para_birimi: string; birim: string }): string {
  return `${fiyatYaz(f.fiyat, f.para_birimi)} / ${f.birim}`;
}

// ---------------------------------------------------------------------------
// Kalem aileleri: "Ana fermuar", "Cep fermuarı" ve fiyat listesindeki "Fermuar" aynı aileden
// ---------------------------------------------------------------------------

// Sıra önemli: "Reflektör bant" cırt banttan, "Baskılı etiket" baskıdan önce yakalanır
const KALEM_AILELERI: [aile: string, kelimeler: string[]][] = [
  ["reflektor", ["reflekt"]],
  ["cirt", ["cirt", "velkro"]],
  ["fermuar", ["fermuar"]],
  ["etiket", ["etiket", "label", "yikamatalimat"]],
  ["nakis", ["nakis", "isleme"]],
  ["baski", ["baski", "serigrafi", "dtf", "transfer", "gofre"]],
  ["dugme", ["dugme", "citcit", "kusgozu", "kliket"]],
  ["metal", ["toka", "kanca", "metal"]],
  ["kordon", ["kordon", "buzgu", "stoper"]],
  ["lastik", ["lastik", "ribana", "elastik"]],
  ["biye", ["biye", "serit", "grogren"]],
  ["ambalaj", ["ambalaj", "poset", "koli"]],
  ["nakliye", ["nakliye", "sevkiyat"]],
  // Kumaşlar: "Kapitone astar", "Cep astarı" astar ailesinde; "Polar (yaka/astar)" kumaş ailesinde
  ["elyaf", ["elyaf", "dolgu", "vatka"]],
  ["tela", ["tela"]],
  ["kumas", ["kumas", "polar", "mesh", "cordura"]],
  ["astar", ["astar", "kapitone"]],
];

export function kalemAilesi(ad: string): string | null {
  const s = kalemAnahtari(ad);
  if (!s) return null;
  return KALEM_AILELERI.find(([, kelimeler]) => kelimeler.some((k) => s.includes(k)))?.[0] ?? null;
}

/** Fiyat listesindeki kalem, maliyet tablosundaki kalemle aynı mı ya da aynı aileden mi */
export function kalemleEslesir(fiyatKalemi: string, kalemAdi: string): boolean {
  if (kalemAnahtari(fiyatKalemi) === kalemAnahtari(kalemAdi)) return true;
  const aile = kalemAilesi(kalemAdi);
  return aile != null && aile === kalemAilesi(fiyatKalemi);
}

/**
 * "Boş fiyatları listeden doldur" için: sadece adı birebir aynı ve aynı ürünü anlatan fiyatlar arasından seçer.
 * Aynı adda farklı ürünler varsa (ör. 16 boy ve 28 boy düğme) seçim kullanıcıya bırakılır.
 */
export function otomatikFiyat<T extends KarsilastirilanFiyat & { kalem_adi: string; aciklama: string }>(
  kalemAdi: string,
  fiyatlar: T[],
  kurlar: Kurlar,
  bugun: Date = new Date(),
): T | null {
  const ayni = fiyatlar.filter((f) => kalemAnahtari(f.kalem_adi) === kalemAnahtari(kalemAdi));
  if (new Set(ayni.map((f) => kalemAnahtari(f.aciklama))).size > 1) return null;
  return enUygunFiyat(ayni, kurlar, bugun);
}

// ---------------------------------------------------------------------------
// Fiyat listesi dizini: maliyet tablosu her tuşa basışta yeniden çizilir. Binlerce
// fiyat satırının adını her seferinde sadeleştirmek ekranı kasıyordu; bu dizin
// her satırın anahtarını ve ailesini bir kez hesaplar, kalem başına arama hızlı olur.
// ---------------------------------------------------------------------------

export type FiyatDizini<T extends { id: string; kalem_adi: string }> = {
  /** id → fiyat */
  idIle: Map<string, T>;
  /** sadeleştirilmiş kalem adı → o adı taşıyan fiyatlar (listedeki sırayla) */
  anahtarIle: Map<string, T[]>;
  /** kalem ailesi → o aileden fiyatlar (listedeki sırayla) */
  aileIle: Map<string, T[]>;
  /** listedeki sıra; birleştirilen sonuçlar bu sıraya göre dizilir */
  sira: Map<T, number>;
};

export function fiyatDizini<T extends { id: string; kalem_adi: string }>(fiyatlar: T[]): FiyatDizini<T> {
  const idIle = new Map<string, T>();
  const anahtarIle = new Map<string, T[]>();
  const aileIle = new Map<string, T[]>();
  const sira = new Map<T, number>();
  // Aynı ad tekrar tekrar geçer (ör. yüzlerce "Fermuar"); ailesi bir kez bulunur
  const aileOnbellegi = new Map<string, string | null>();
  fiyatlar.forEach((f, i) => {
    idIle.set(f.id, f);
    sira.set(f, i);
    const anahtar = kalemAnahtari(f.kalem_adi);
    (anahtarIle.get(anahtar) ?? anahtarIle.set(anahtar, []).get(anahtar)!).push(f);
    let aile = aileOnbellegi.get(anahtar);
    if (aile === undefined) {
      aile = kalemAilesi(f.kalem_adi);
      aileOnbellegi.set(anahtar, aile);
    }
    if (aile != null) (aileIle.get(aile) ?? aileIle.set(aile, []).get(aile)!).push(f);
  });
  return { idIle, anahtarIle, aileIle, sira };
}

/** kalemleEslesir ile aynı sonuç: adı aynı ya da aynı aileden fiyatlar, listedeki sırayla */
export function eslesenFiyatlar<T extends { id: string; kalem_adi: string }>(dizin: FiyatDizini<T>, kalemAdi: string): T[] {
  const ayni = dizin.anahtarIle.get(kalemAnahtari(kalemAdi)) ?? [];
  const aile = kalemAilesi(kalemAdi);
  const aileden = aile != null ? dizin.aileIle.get(aile) ?? [] : [];
  if (aileden.length === 0) return ayni;
  if (ayni.length === 0) return aileden;
  return Array.from(new Set([...ayni, ...aileden])).sort((a, b) => dizin.sira.get(a)! - dizin.sira.get(b)!);
}

/** otomatikFiyat ile aynı sonuç, dizinden */
export function dizindenOtomatikFiyat<T extends KarsilastirilanFiyat & { kalem_adi: string; aciklama: string }>(
  dizin: FiyatDizini<T>,
  kalemAdi: string,
  kurlar: Kurlar,
  bugun: Date = new Date(),
): T | null {
  return otomatikFiyat(kalemAdi, dizin.anahtarIle.get(kalemAnahtari(kalemAdi)) ?? [], kurlar, bugun);
}
