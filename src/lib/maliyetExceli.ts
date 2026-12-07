// Ürünlerin maliyet dosyası (Excel). Firmanın elle tuttuğu maliyet dosyasıyla aynı
// düzende: her ürün ayrı sayfada (MODEL / ADET / KUMAŞ, kalem tablosu, altta
// maliyet → fire → kâr → teklif fiyatı → KDV), en sonda "birim fiyat listesi".
// Tutarlar Excel formülüdür; kullanım, fiyat veya kâr % değiştirilince sayfa yeniden hesaplar.
// Değerler sistemin maliyet motoruyla aynıdır (hesaplaUrun); formüllerin sonuçları da yazılır.

import ExcelJS from "exceljs";
import { hesaplaUrun, kalemTutari, kurusaYuvarla } from "./maliyet";
import { ihaleKurlari, kalemGirdisi, maliyetGirdisi, yuvarlanmisFiyat } from "./maliyetGirdisi";
import { tarihYaz } from "./format";
import type { Ihale, UrunKalemli } from "./tipler";

const SEMBOL = { TRY: "₺", USD: "$", EUR: "€" } as const;
const PARA = `#,##0.00 "₺"`;
const doviz = (pb: "USD" | "EUR") => `#,##0.00## "${SEMBOL[pb]}"`;
const MIKTAR = "0.000";
const YUZDE = `0.##`;
const SARI: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
const YAZI = "Calibri";
const KALIN: Partial<ExcelJS.Font> = { name: YAZI, size: 11, bold: true };
const KIRMIZI: Partial<ExcelJS.Font> = { name: YAZI, size: 11, color: { argb: "FFDC2626" } };
const SOLUK: Partial<ExcelJS.Font> = { name: YAZI, italic: true, size: 9, color: { argb: "FF64748B" } };
const INCE: Partial<ExcelJS.Borders> = {
  top: { style: "thin" },
  left: { style: "thin" },
  bottom: { style: "thin" },
  right: { style: "thin" },
};

/** Excel sayfa adı: en çok 31 karakter, []:*?/\ olmadan, kitapta tek */
export function sayfaAdi(ad: string, kullanilan: Set<string>): string {
  const temiz = ad.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").replace(/^'+|'+$/g, "").trim() || "Ürün";
  let aday = temiz.slice(0, 31);
  for (let i = 2; kullanilan.has(aday.toLocaleLowerCase("tr")); i++) {
    const ek = ` (${i})`;
    aday = temiz.slice(0, 31 - ek.length) + ek;
  }
  kullanilan.add(aday.toLocaleLowerCase("tr"));
  return aday;
}

const yuvarla = (n: number) => Math.round(n * 1e6) / 1e6;

/** Formül hücresi; sonucu da yazılır ki Excel açmadan önizlemelerde rakam görünsün */
function formul(hucre: ExcelJS.Cell, f: string, sonuc: number | null) {
  hucre.value = { formula: f, result: sonuc == null ? undefined : yuvarla(sonuc) } as ExcelJS.CellFormulaValue;
}

type UrunSayfasiOzeti = { sayfa: string; ad: string; adet: number; teklifHucresi: string; teklif: number | null };

function urunSayfasi(kitap: ExcelJS.Workbook, ad: string, ihale: Ihale, u: UrunKalemli, bugun: Date): UrunSayfasiOzeti {
  const kurlar = ihaleKurlari(ihale);
  const teklifPb = ihale.teklif_para_birimi ?? "TRY";
  const h = hesaplaUrun(maliyetGirdisi(u, kurlar, teklifPb));
  const s = kitap.addWorksheet(ad, {
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  s.columns = [{ width: 32 }, { width: 11 }, { width: 14 }, { width: 11 }, { width: 26 }, { width: 16 }, { width: 24 }];

  s.getCell("A1").value = `${ihale.ad}${ihale.musteri ? ` · ${ihale.musteri}` : ""} · ${tarihYaz(bugun)} · Gizli, sadece iç kullanım`;
  s.getCell("A1").font = SOLUK;

  const kumaslar = u.urun_kalemleri
    .filter((k) => /kuma[sş]|astar|ribana|polar|elyaf/i.test(k.ad))
    .map((k) => k.ad)
    .join(" + ");
  const bilgi: [string, ExcelJS.CellValue, string?][] = [
    ["MODEL", u.ad],
    ["ADET", u.adet, `#,##0 "adet"`],
    ["KUMAŞ", kumaslar],
  ];
  bilgi.forEach(([etiket, deger, bicim], i) => {
    const r = 2 + i;
    s.getCell(`A${r}`).value = etiket;
    s.mergeCells(`B${r}:F${r}`);
    const c = s.getCell(`B${r}`);
    c.value = deger;
    c.alignment = { horizontal: "left" };
    if (bicim) c.numFmt = bicim;
  });

  const baslikSatiri = 5;
  ["", "birim", "fiyat", "döviz", "kur", "tutar"].forEach((b, i) => {
    const c = s.getRow(baslikSatiri).getCell(i + 1);
    c.value = b || null;
    c.font = KALIN;
    c.alignment = { horizontal: "center" };
  });

  // --- kalemler: birim = 1 adet için kullanım, tutar = birim × fiyat ---
  const ilk = baslikSatiri + 1;
  u.urun_kalemleri.forEach((k, i) => {
    const r = ilk + i;
    const girdi = kalemGirdisi(k, kurlar);
    s.getCell(`A${r}`).value = k.birim ? `${k.ad} (${k.birim})` : k.ad;
    const kullanim = s.getCell(`B${r}`);
    kullanim.value = k.kullanim;
    kullanim.numFmt = MIKTAR;
    const fiyat = s.getCell(`C${r}`);
    if (k.para_birimi === "USD" || k.para_birimi === "EUR") {
      s.getCell(`D${r}`).value = k.birim_fiyat;
      s.getCell(`D${r}`).numFmt = doviz(k.para_birimi);
      s.getCell(`E${r}`).value = girdi.kur ?? null;
      s.getCell(`E${r}`).numFmt = PARA;
      formul(fiyat, `D${r}*E${r}`, k.birim_fiyat != null && girdi.kur != null ? k.birim_fiyat * girdi.kur : null);
    } else {
      fiyat.value = k.birim_fiyat;
    }
    fiyat.numFmt = PARA;
    formul(s.getCell(`F${r}`), `B${r}*C${r}`, kalemTutari(girdi));
    s.getCell(`F${r}`).numFmt = PARA;
    if (k.kullanim == null || k.birim_fiyat == null || girdi.kur == null) {
      s.getCell(`G${r}`).value = girdi.kur == null ? "kur girilmedi" : "kullanım veya fiyat eksik";
      s.getCell(`G${r}`).font = KIRMIZI;
    }
  });
  const son = Math.max(ilk, ilk + u.urun_kalemleri.length - 1);

  // --- maliyet zinciri: ham → fire dahil → teklif (kâr) → KDV dahil ---
  let r = son + 1;
  const satir = (etiket: string, deger: (c: ExcelJS.Cell) => void, bicim = PARA, vurgu = false) => {
    const no = r++;
    const e = s.getCell(`E${no}`);
    const f = s.getCell(`F${no}`);
    e.value = etiket;
    e.font = KALIN;
    deger(f);
    f.numFmt = bicim;
    f.font = KALIN;
    if (vurgu) {
      e.fill = SARI;
      f.fill = SARI;
    }
    return no;
  };
  const uyari = (no: number, metin: string) => {
    s.getCell(`G${no}`).value = metin;
    s.getCell(`G${no}`).font = KIRMIZI;
  };

  const maliyet = satir(
    "Maliyet",
    (c) => formul(c, u.urun_kalemleri.length ? `SUM(F${ilk}:F${son})` : "0", h.birim.ham),
    PARA,
    true,
  );
  const fireYuzde = satir("Fire %", (c) => (c.value = u.fire_orani), YUZDE);
  if (u.fire_orani == null) uyari(fireYuzde, "fire oranı girilmedi");
  const fire = satir("Fire", (c) => formul(c, `F${maliyet}*F${fireYuzde}/100`, h.birim.fireTutari ?? 0));
  const fireDahil = satir("Fire dahil maliyet", (c) => formul(c, `F${maliyet}+F${fire}`, h.birim.fireDahil ?? h.birim.ham));

  const karYuzde = r;
  const kar = r + 1;
  const toplam = r + 2;
  if (h.yuvarlandi) {
    // Yuvarlanmış fiyat teklif fiyatıdır; kâr ve gerçek marj ondan çıkar
    satir(
      "Kâr % (yuvarlanmış fiyat)",
      (c) => formul(c, `IF(F${fireDahil}>0,(F${toplam}/F${fireDahil}-1)*100,0)`, h.gercekMarj ?? 0),
      YUZDE,
    );
    satir("Kâr", (c) => formul(c, `F${toplam}-F${fireDahil}`, h.birim.karTutari));
    satir("TOPLAM (KDV hariç)", (c) => (c.value = h.birim.teklif), PARA, true);
    uyari(toplam, "teklif fiyatı yuvarlandı");
  } else {
    satir("Kâr %", (c) => (c.value = u.kar_marji), YUZDE);
    if (u.kar_marji == null) uyari(karYuzde, "kâr marjı girilmedi");
    satir("Kâr", (c) => formul(c, `F${fireDahil}*F${karYuzde}/100`, h.birim.karTutari ?? 0));
    satir(
      "TOPLAM (KDV hariç)",
      (c) => formul(c, `ROUND(F${fireDahil}+F${kar},2)`, h.birim.teklif ?? h.birim.fireDahil ?? h.birim.ham),
      PARA,
      true,
    );
  }
  const kdvYuzde = satir("KDV %", (c) => (c.value = u.kdv_orani), YUZDE);
  const kdv = satir("KDV", (c) => formul(c, `F${toplam}*F${kdvYuzde}/100`, h.birim.kdvTutari ?? 0));
  satir("KDV dahil fiyat", (c) => formul(c, `F${toplam}+F${kdv}`, h.birim.kdvDahil));
  r++;
  satir(`Toplam (${u.adet.toLocaleString("tr-TR")} adet)`, (c) =>
    formul(c, `F${toplam}*B3`, h.toplam.teklif),
  );
  if (teklifPb !== "TRY") {
    const kur = kurlar[teklifPb];
    const dovizFiyat =
      yuvarlanmisFiyat(u, teklifPb) ?? (h.birim.teklif != null && kur ? kurusaYuvarla(h.birim.teklif / kur) : null);
    satir(
      `Teklif fiyatı (${teklifPb}, kur ${kur == null ? "girilmedi" : kur.toLocaleString("tr-TR")})`,
      (c) => (c.value = dovizFiyat),
      doviz(teklifPb),
    );
  }
  const tabloSonu = r - 1;

  for (let i = 2; i <= tabloSonu; i++) {
    for (let j = 1; j <= 6; j++) {
      if (i > son && j < 5) continue;
      if (i === tabloSonu - (teklifPb !== "TRY" ? 2 : 1) && j >= 5) continue; // boş ara satır
      s.getRow(i).getCell(j).border = INCE;
    }
  }

  // NOT: ürünün açıklaması
  if (u.aciklama?.trim()) {
    const bas = tabloSonu + 2;
    s.mergeCells(`A${bas}:D${bas + 6}`);
    const not = s.getCell(`A${bas}`);
    not.value = `NOT: ${u.aciklama.trim()}`;
    not.alignment = { wrapText: true, vertical: "top" };
    not.border = { top: { style: "medium" }, left: { style: "medium" }, bottom: { style: "medium" }, right: { style: "medium" } };
  }

  return { sayfa: ad, ad: u.ad, adet: u.adet, teklifHucresi: `F${toplam}`, teklif: h.birim.teklif };
}

/** Son sayfa: ürün, adet, teklif fiyatı (ürün sayfasındaki TOPLAM'a bağlı), toplam */
function fiyatListesi(kitap: ExcelJS.Workbook, ad: string, ihale: Ihale, ozetler: UrunSayfasiOzeti[]) {
  const s = kitap.addWorksheet(ad, {
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  s.columns = [{ width: 34 }, { width: 10 }, { width: 24 }, { width: 20 }];
  const baslik = s.getRow(3);
  [(ihale.musteri || ihale.ad).toLocaleUpperCase("tr"), "Adet", "Fiyat Teklifi (KDV hariç)", "Toplam"].forEach((b, i) => {
    const c = baslik.getCell(i + 1);
    c.value = b;
    c.font = KALIN;
    c.border = INCE;
  });
  baslik.getCell(1).fill = SARI;
  ozetler.forEach((o, i) => {
    const r = 4 + i;
    const satir = s.getRow(r);
    satir.getCell(1).value = o.ad.toLocaleUpperCase("tr");
    satir.getCell(2).value = o.adet;
    satir.getCell(2).numFmt = "#,##0";
    formul(satir.getCell(3), `'${o.sayfa.replace(/'/g, "''")}'!${o.teklifHucresi}`, o.teklif);
    satir.getCell(3).numFmt = PARA;
    formul(satir.getCell(4), `B${r}*C${r}`, o.teklif == null ? null : o.teklif * o.adet);
    satir.getCell(4).numFmt = PARA;
    for (let j = 1; j <= 4; j++) satir.getCell(j).border = INCE;
  });
  const t = 4 + ozetler.length;
  const toplam = s.getRow(t);
  toplam.getCell(1).value = "TOPLAM";
  formul(toplam.getCell(2), `SUM(B4:B${t - 1})`, ozetler.reduce((a, o) => a + o.adet, 0));
  toplam.getCell(2).numFmt = "#,##0";
  formul(toplam.getCell(4), `SUM(D4:D${t - 1})`, ozetler.reduce((a, o) => a + (o.teklif ?? 0) * o.adet, 0));
  toplam.getCell(4).numFmt = PARA;
  for (let j = 1; j <= 4; j++) {
    toplam.getCell(j).font = KALIN;
    toplam.getCell(j).border = INCE;
  }
  s.getCell(`A${t + 2}`).value = "Fiyatlar KDV hariçtir; KDV ayrıca eklenir.";
  s.getCell(`A${t + 2}`).font = SOLUK;
}

export function maliyetExceliOlustur(ihale: Ihale, urunler: UrunKalemli[], bugun: Date = new Date()): ExcelJS.Workbook {
  const kitap = new ExcelJS.Workbook();
  kitap.creator = "CATION İhale Maliyet Sistemi";
  kitap.calcProperties.fullCalcOnLoad = true;
  const kullanilan = new Set<string>(["birim fiyat listesi"]);
  const ozetler = urunler.map((u) => urunSayfasi(kitap, sayfaAdi(u.ad, kullanilan), ihale, u, bugun));
  fiyatListesi(kitap, "birim fiyat listesi", ihale, ozetler);
  return kitap;
}

export async function maliyetExceliDosyasi(kitap: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await kitap.xlsx.writeBuffer());
}
